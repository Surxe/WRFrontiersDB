/**
 * The monowheel in the air (MW-2): the perch radius, Throttle Burst, the
 * takeoff and the ledge launch, against block B's takes
 * (findings/quad-monowheel-linux-2026-12-15.md section 4 block B;
 * findings/mw-2-airborne-2026-12-30.md). Nothing is tuned to the takes (D35).
 *
 * Fitted per take, and only what the take does not record: the distance to
 * the edge or the ramp, how long W was held before the clip, and whether the
 * robot had used Bounce Drive (its gravity scale is then 1, not 1.2).
 *
 * Recordings (D31): M7-ledge, M8-drop90, M8-rampburst and M10-burstramp in
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-14-quad/
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import { size, sub, vec, type Vec3 } from '../../src/scripts/movement/math/vec';
import {
  FindFloorResult,
  HitResult,
} from '../../src/scripts/movement/engine/hit';
import { ledgeLaunchVelocity } from '../../src/scripts/movement/rules/monowheel';
import { deltaRotationYaw } from '../../src/scripts/movement/rules/rotation';
import { abilityDetail } from '../../src/scripts/movement/data/ability_detail';
import { parseBurst } from '../../src/scripts/movement/data/burst_ability';
import { parseMovementType } from '../../src/scripts/movement/data/movement_type';
import type { MovementSession } from '../../src/scripts/movement/session';
import { box, ramp } from './support/rules_fixture';
import { DATA } from './support/drive_session';
import { firingRangeStart, hasCollisionExport } from './support/map_world';
import {
  DT,
  errors,
  KMH,
  replay,
  session,
  TAKES,
  worst,
  type Replay,
} from './support/block_a';

const table = (name: string) =>
  JSON.parse(
    fs.readFileSync(path.join(DATA, 'Objects', `${name}.json`), 'utf-8')
  ) as Record<string, Record<string, unknown>>;

const HELIOS = 'BP_Module_Helios_Chassis.0';
const KUMO = 'BP_Module_Kumo_Chassis.0';
const FAR = vec(-90000, 0, 700.5);
const W = { ...NO_INPUT, forward: 1 };
const BURST = { ...W, dash: true };

const run = (s: MovementSession, n: number, input = W): void => {
  for (let i = 0; i < n; i++) s.update(DT, input);
};
const burstOf = (s: MovementSession) => s.robot.burst!;
const speed = (s: MovementSession): number => size(s.realVelocity) * KMH;

describe('the perch radius (SetMovementType 0x1455a2ee5)', () => {
  it('is 100 cm on the monowheel, and 400 for a type that stores none', () => {
    expect(session(HELIOS, 1, [], FAR).movement.params).toMatchObject({
      perchRadiusThreshold: 100,
    });
    expect(session(KUMO, 1, [], FAR).movement.params).toMatchObject({
      perchRadiusThreshold: 400,
    });
    expect(
      parseMovementType(
        table('MovementType'),
        'DA_MovementType_TwoLegs_Agile.6'
      ).perchRadiusThreshold
    ).toBe(400);
  });
});

describe('Throttle Burst (USNitroAbility)', () => {
  it("has Helios's numbers, the last four from the constructor", () => {
    expect(burstOf(session(HELIOS, 1, [], FAR)).data).toMatchObject({
      maxSpeedMultiplier: 2,
      maxAccelerationMultiplier: 10,
      rotationRateYawMultiplier: 3,
      fuelUsagePerSecond: 4,
      minFuelRequired: 2,
      reactivationCooldown: 1,
      enableMonowheelTakeoff: true,
      walkableFloorAngle: 85,
      defaulted: [
        'WalkableFloorAngleOverride',
        'ReactivationCooldown',
        'bEnableMonowheelTakeoff',
        'bOverrideWalkableFloorAngle',
      ],
    });
  });

  it('fails loudly on a missing multiplier, and reads a stored default', () => {
    const detail = abilityDetail(
      table('Ability')['BP_Module_Helios_Chassis.2']
    )!;
    expect(() =>
      parseBurst('x', { ...detail, MaxAccelerationMultiplier: undefined })
    ).toThrow(/MaxAccelerationMultiplier/);
    expect(
      parseBurst('x', { ...detail, bOverrideWalkableFloorAngle: false })
        .walkableFloorAngle
    ).toBeNull();
  });

  it('holds its modifiers, the enabler, the 85 degrees and the regen blocker while held, and nothing after', () => {
    const s = session(HELIOS, 1, [], FAR);
    const m = s.movement;
    const own = m.params.walkableFloorZ;
    const channels = [
      m.maxSpeedChannel,
      m.maxAccelerationChannel,
      m.rotationRateYawChannel,
    ];
    run(s, 2, BURST);
    expect(burstOf(s).isActive).toBe(true);
    expect(channels.map((c) => c.apply(1))).toEqual([2, 10, 3]);
    expect(m.monowheelTakeoffEnablers.active).toBe(true);
    expect(m.params.walkableFloorZ).toBeCloseTo(
      Math.cos((85 * Math.PI) / 180),
      6
    );
    // A tuning change (drive mode's 1 to 6) keeps the override.
    s.setTierOverride(0);
    expect(m.params.walkableFloorZ).toBeLessThan(0.1);
    s.setTierOverride(null);
    expect(s.robot.fuel.regenBlockers.active).toBe(true);
    run(s, 1);
    const clean = () => {
      expect(channels.map((c) => c.size)).toEqual([0, 0, 0]);
      expect(m.monowheelTakeoffEnablers.active).toBe(false);
      expect(m.params.walkableFloorZ).toBe(own);
      expect(s.robot.fuel.regenBlockers.active).toBe(false);
    };
    clean();
    run(s, 70);
    run(s, 2, BURST);
    expect(burstOf(s).isActive).toBe(true);
    s.respawn();
    clean();
  });

  it('90 to 180 km/h in under half a second, 4 fuel a second, no regeneration', () => {
    const s = session(HELIOS, 1, [], FAR);
    run(s, 150);
    let n = 0;
    while (speed(s) < 179.5 && n < 60) {
      run(s, 1, BURST);
      n++;
    }
    // The flat take is at 126 about 0.3 s after Shift; x1 would take 1.6 s.
    expect(n).toBeGreaterThan(20);
    expect(n).toBeLessThan(45);
    const before = s.robot.fuel.value;
    run(s, 60, BURST);
    expect(before - s.robot.fuel.value).toBeCloseTo(4, 2);
    expect(speed(s)).toBeLessThan(181.5);
  });

  it('steers three times as fast (the body turn is at its 540 deg/s cap already)', () => {
    const steered = (dash: boolean): number => {
      const s = session(HELIOS, 1, [], FAR);
      const m = s.movement;
      run(s, 60);
      const v = m.velocity;
      s.update(DT, { ...W, dash });
      // The same speed for both, so the same YawRateDependenceOnSpeed.
      m.velocity = v;
      const from = m.yaw;
      s.update(DT, { ...W, dash, viewYaw: 90 });
      const a = m.acceleration;
      return (Math.atan2(a.y, a.x) * 180) / Math.PI - from;
    };
    const plain = steered(false);
    expect(plain).toBeGreaterThan(3);
    expect(steered(true)).toBeCloseTo(3 * plain, 3);
  });

  it('scales the body turn too, not a forced turn (0x145590ad0)', () => {
    const m = session(HELIOS, 1, [], FAR).movement;
    const own = deltaRotationYaw(m, DT);
    m.startForcedTurn(vec(1, 0, 0));
    const forced = deltaRotationYaw(m, DT);
    m.rotationRateYawChannel.set('test', { type: 'Multiply', value: 3 });
    expect(deltaRotationYaw(m, DT)).toBe(forced);
    m.endForcedTurn();
    expect(deltaRotationYaw(m, DT)).toBeCloseTo(3 * own, 4);
  });

  it('needs 2 fuel to start, ends at 0.1, waits 1 s and needs a new press', () => {
    const s = session(HELIOS, 1, [], FAR);
    const fuel = s.robot.fuel;
    fuel.value = 1.5;
    run(s, 10, BURST);
    expect(burstOf(s).isActive).toBe(false);
    run(s, 1);
    fuel.value = 3;
    run(s, 1);
    run(s, 2, BURST);
    expect(burstOf(s).isActive).toBe(true);
    for (let i = 0; i < 120 && burstOf(s).isActive; i++) run(s, 1, BURST);
    expect(burstOf(s).isActive).toBe(false);
    expect(fuel.value).toBeLessThanOrEqual(0.101);
    fuel.value = 15;
    run(s, 120, BURST);
    expect(burstOf(s).isActive).toBe(false); // still the old press
    run(s, 1);
    run(s, 2, BURST);
    expect(burstOf(s).isActive).toBe(true);
    // Released: a press at once starts it a second later.
    run(s, 1);
    let wait = 0;
    while (!burstOf(s).isActive && wait < 100) {
      run(s, 1, BURST);
      wait++;
    }
    expect(wait).toBeGreaterThanOrEqual(59);
    expect(wait).toBeLessThanOrEqual(62);
  });

  it.each([
    [false, false],
    [true, true],
  ])('a 60-degree slope, burst %s: climbs %s', (dash, climbs) => {
    const l = 3000;
    const top = l * Math.tan(Math.PI / 3);
    const s = session(
      HELIOS,
      1,
      [ramp(0, l, -5000, 5000, 0, top, -10)],
      vec(-4000, 0, 700.5)
    );
    let high = 0;
    for (let i = 0; i < 150; i++) {
      run(s, 1, { ...W, dash });
      if (!s.movement.isFalling()) high = Math.max(high, s.movement.location.z);
    }
    expect(high > 2000).toBe(climbs);
  });

  it('doubles the air speed limit', () => {
    const s = session(HELIOS, 1, [], vec(0, 0, 50000));
    const own = s.movement.getMaxSpeed();
    expect(s.movement.isFalling()).toBe(true);
    run(s, 2, { ...NO_INPUT, dash: true });
    expect(s.movement.getMaxSpeed()).toBeCloseTo(2 * own, 2);
    expect(2 * own * KMH).toBeCloseTo(136.3, 1);
  });
});

describe('ShouldCatchAir (0x1455a49a0)', () => {
  const floor = (dist: number, walkable = true, line = false) => {
    const f = new FindFloorResult();
    f.setFromSweep(new HitResult(1), dist, walkable);
    if (line) {
      f.lineTrace = true;
      f.floorDist = 0;
      f.lineDist = dist;
    }
    f.blockingHit = true;
    return f;
  };
  const ask = (
    { chassis = HELIOS, up = 1, on = true } = {},
    from = floor(2),
    to = floor(4.1)
  ): boolean => {
    const m = session(chassis, 1, [], FAR).movement;
    m.groundMoveVelocity = vec(1000, 0, up);
    if (on) m.monowheelTakeoffEnablers.add('test');
    return m.shouldCatchAir(from, to);
  };

  it('takes off above 4 cm after a rising move, enabled, on the monowheel only', () => {
    expect(ask()).toBe(true);
    expect(ask({ on: false })).toBe(false);
    expect(ask({ up: 0 })).toBe(false);
    expect(ask({ chassis: KUMO })).toBe(false);
    expect(ask({}, floor(2), floor(4))).toBe(false);
    expect(ask({}, floor(2), floor(4.1, true, true))).toBe(true);
    expect(ask({}, floor(2), floor(3.9, true, true))).toBe(false);
    expect(ask({}, floor(2, false))).toBe(false);
    expect(ask({}, floor(2), floor(9, false))).toBe(false);
  });
});

describe('the ledge launch (0x145594340)', () => {
  const level = vec(3000, 0, 0);
  it('takes the whole ground move', () => {
    expect(ledgeLaunchVelocity(vec(2000, 500, 900), level)).toEqual(
      vec(2000, 500, 900)
    );
  });
  it('caps the climb at 44 degrees, the horizontal part kept', () => {
    const v = ledgeLaunchVelocity(vec(1000, 0, 5000), level);
    expect(v.x).toBe(1000);
    expect(v.z).toBeCloseTo(1000 * Math.tan((44 * Math.PI) / 180), 2);
  });
  it('leaves a level or falling move, and a faster climb, alone', () => {
    for (const z of [0, -500])
      expect(ledgeLaunchVelocity(vec(2000, 0, z), level)).toBe(level);
    const rising = vec(3000, 0, 800);
    expect(ledgeLaunchVelocity(vec(2000, 0, 700), rising)).toBe(rising);
  });
});

describe('CheckFall (no walkable floor in reach)', () => {
  // On the ramps below ShouldCatchAir always answers first, so this asks it.
  it.each([
    [true, 900],
    [false, 0],
  ])('enabled %s: the fall starts with %i cm/s up', (on, up) => {
    const m = session(HELIOS, 1, [], FAR).movement;
    m.velocity = vec(2000, 0, 0);
    m.groundMoveVelocity = vec(2000, 0, 900);
    if (on) m.monowheelTakeoffEnablers.add('test');
    const none = new FindFloorResult();
    const delta = vec(33, 0, 0);
    // The whole step was moved: no time left to fall in.
    const from = sub(m.location, delta);
    m.checkFall(none, new HitResult(1), delta, from, 0, DT, 1, true);
    expect(m.movementMode).toBe('falling');
    expect(m.velocity).toEqual(vec(2000, 0, up));
  });
});

/** Up a 35-degree ramp that ends on a platform (`flat`) or in a drop. */
describe('off the end of a 35-degree ramp', () => {
  const L = 4000;
  const climb = (dash: boolean, flat: boolean, start: Vec3) => {
    const TOP = L * Math.tan((35 * Math.PI) / 180);
    const s = session(
      HELIOS,
      1,
      [
        ramp(0, L, -5000, 5000, 0, TOP, -10),
        ...(flat ? [box([L, -5000, -10], [L + 60000, 5000, TOP])] : []),
      ],
      start
    );
    const m = s.movement;
    for (let i = 0; i < 10 / DT; i++) {
      const walking = m.isMovingOnGround();
      s.update(DT, { ...W, dash });
      if (walking && m.isFalling() && m.location.x > L - 1000) {
        return { launched: true, up: m.velocity.z };
      }
    }
    return { launched: false, up: 0 };
  };

  it('onto a platform: launches under the burst, rolls over without it', () => {
    const start = vec(-6000, 0, 700.5);
    const burst = climb(true, true, start);
    expect(burst.launched).toBe(true);
    expect(burst.up).toBeGreaterThan(2000);
    expect(climb(false, true, start).launched).toBe(false);
  });

  it('onto a platform 90 km/h is too slow at 60 fps, even enabled: the capsule rolls over the crest', () => {
    // One update must carry the 6 m capsule over 4 cm off the floor.
    const s = session(
      HELIOS,
      1,
      [
        ramp(0, L, -5000, 5000, 0, 2800, -10),
        box([L, -5000, -10], [L + 60000, 5000, 2800]),
      ],
      vec(-1500, 0, 700.5)
    );
    s.movement.monowheelTakeoffEnablers.add('test');
    let fell = 0;
    for (let i = 0; i < 600; i++) {
      s.update(DT, W);
      if (s.movement.isFalling()) fell++;
    }
    expect(s.movement.location.x).toBeGreaterThan(L);
    expect(fell).toBe(0);
  });

  it('into a drop: leaves with the climb under the burst, level without it', () => {
    const start = vec(-6000, 0, 700.5);
    expect(climb(true, false, start).up).toBeGreaterThan(2000);
    const plain = climb(false, false, start);
    expect(plain.launched).toBe(true);
    expect(plain.up).toBeLessThanOrEqual(0);
  });
});

describe.runIf(hasCollisionExport)('on the Firing Range collision', () => {
  const FOOT = -24895;
  const FLOOR_Z = 6750;
  const TAN35 = Math.tan((35 * Math.PI) / 180);
  const rms = (e: number[]): number =>
    Math.sqrt(e.reduce((a, x) => a + x * x, 0) / e.length);

  it('M7-ledge: rolls off (96 km/h for one refresh) and falls 69 m at 1400, every readout within 0.6 km/h', () => {
    const name = 'M7-ledge-Helios-1-1';
    const r = replay(
      name,
      { world: firingRangeStart().world, yaw: 180 },
      vec(2560, -13500, 17252),
      { jumped: true }
    );
    const e = errors(name, r);
    expect(e.length).toBeGreaterThan(40);
    expect(worst(e)).toBeLessThanOrEqual(0.6);
  });

  /** From the platform down the short-range ramp's side: its last 1 m is a
   * lip that stands 3 cm proud of the platform. */
  const rampburst = () =>
    replay(
      'M8-rampburst-Helios-1-1',
      { world: firingRangeStart().world, yaw: 180 },
      vec(-13356, -8500, 9952),
      { lead: 3, fuel0: 45.5, jumped: true }
    );

  it('M8-rampburst: the lip throws it, 235 km/h for one refresh, then the flight and the landing, every readout within 0.7 km/h', () => {
    const name = 'M8-rampburst-Helios-1-1';
    const r = rampburst();
    const e = errors(name, r);
    expect(e.length).toBeGreaterThan(90);
    expect(worst(e)).toBeLessThanOrEqual(0.7);
    expect(rms(e)).toBeLessThan(0.2);
    const at = r.moved.indexOf(Math.max(...r.moved)) - r.lead;
    expect(at).toBeGreaterThan(186);
    expect(at).toBeLessThanOrEqual(192);
    // It lands between the take's 166 (frame 477) and 92 (480).
    const landed = r.moved.findIndex((v, i) => i > 400 && v < 100) - r.lead;
    expect(landed).toBeGreaterThanOrEqual(476);
    expect(landed).toBeLessThanOrEqual(480);
    // The burst burns out in the air, as the take's bar does.
    const fuel = new Map(TAKES[name].fuel);
    for (const f of [150, 201, 252])
      expect(Math.abs(r.fuel[r.lead + f] - fuel.get(f)!)).toBeLessThan(2);
  });

  const burstramp = (jumped: boolean): Replay =>
    replay(
      'M10-burstramp-Helios-1-1',
      { world: firingRangeStart().world, yaw: 0 },
      vec(-31800, -8500, FLOOR_Z + 702),
      { lead: 3, jumped }
    );

  it('M10-burstramp: 179 up the ramp, the launch, 136 to 137 in flight, the wall, every readout within 0.6 km/h', () => {
    const name = 'M10-burstramp-Helios-1-1';
    const r = burstramp(false);
    const e = errors(name, r);
    expect(e.length).toBeGreaterThan(50);
    expect(worst(e)).toBeLessThanOrEqual(0.6);
    expect(rms(e)).toBeLessThan(0.25);
    // The robot had not jumped yet: gravity scale 1.2. At 1.0 it is still in
    // the air when the take stands (frame 441).
    expect(worst(errors(name, burstramp(true)))).toBeGreaterThan(50);
  });

  /** Off the ramp's side as M8-drop90, `h` cm above the floor at the edge.
   * The view is 1.13 degrees uphill of the edge's normal, 9.14 down. */
  const drop90 = (h: number, perch?: number): Replay => {
    const run = 6314;
    const x = FOOT + h / TAN35 - run * Math.tan((1.13 * Math.PI) / 180);
    return replay(
      'M8-drop90-Helios-1-1',
      { world: firingRangeStart().world, yaw: 90 - 1.13 },
      vec(x, -4450 - run, FLOOR_Z + (x - FOOT) * TAN35 + 838),
      { lead: 4, pitch0: -9.14, until: 236, perch }
    );
  };

  it('M8-drop90: leaves the side 2.5 m up by its range readout (1 m reads), and walks down', () => {
    const name = 'M8-drop90-Helios-1-1';
    const off = (r: Replay): number =>
      rms(
        TAKES[name]
          .range!.filter(([f]) => f < 236)
          .map(([f, v]) => {
            const w = r.range.slice(
              Math.max(0, r.lead + f - 6),
              r.lead + f + 1
            );
            return Math.max(
              Math.min(...w) - 0.5 - v,
              v - Math.max(...w) - 0.5,
              0
            );
          })
      );
    const r = drop90(250);
    expect(r.falling).toBe(0);
    expect(off(r)).toBeLessThan(0.2);
    // 92, 121 and 90 at the edge. (Frame 0's 11 only says how long W was held.)
    expect(worst(errors(name, r, 1))).toBeLessThanOrEqual(0.5);
  });

  it('3 m up it still walks down with the perch radius 100, and falls with 400', () => {
    expect(drop90(300).falling).toBe(0);
    expect(drop90(300, 400).falling).toBeGreaterThan(0);
  });
});
