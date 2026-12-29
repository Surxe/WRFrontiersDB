/**
 * The monowheel's ground movement (MW-1) against block B's takes
 * (findings/quad-monowheel-linux-2026-12-15.md section 4 block B;
 * findings/mw-1-tuning-ground-2026-12-28.md): Helios 1 on
 * `DA_MovementType_Monowheel.5`. Nothing here is tuned to the takes (D35):
 * each take's own keys and view drive the session.
 *
 * Fitted per take, and only what the take does not record: how long W was
 * held before the clip (`lead`), the distance to the ramp or its edge, and
 * the height the robot leaves the ramp's side at.
 *
 * The HUD shows the distance moved per update, not the stored velocity
 * (`moved`, support/block_a.ts).
 *
 * Recordings (D31): file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-14-quad/M2-Helios-1-1.mp4
 * and the other M1 to M8 takes in that folder; their keys, readouts and view:
 * reference/ground/block_a.json.
 */
import { describe, expect, it } from 'vitest';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import { size, size2D, vec } from '../../src/scripts/movement/math/vec';
import { wheelFriction } from '../../src/scripts/movement/rules/monowheel';
import type { HullCollider } from '../../src/scripts/movement/collision/exact/colliders';
import { box, ramp } from './support/rules_fixture';
import { firingRangeStart, hasCollisionExport } from './support/map_world';
import {
  DT,
  errors,
  HALF as H,
  KMH,
  READOUT_KMH,
  replay,
  session,
  TAKES,
  worst,
} from './support/block_a';

const HELIOS = 'BP_Module_Helios_Chassis.0';
const FAR = vec(-90000, 0, 700.5);
const WALL = box([0, -H, -1000], [1000, H, 1e5]);
const W = { ...NO_INPUT, forward: 1 };

const moved = (name: string, r: ReturnType<typeof replay>, a = 0, b = 1e9) =>
  worst(errors(name, r, a, b, 'moved'));

describe("the monowheel's tuning", () => {
  const m = session(HELIOS, 1, [], FAR).movement;

  it('blends the five tiers: Mobility 52, tiers 2 and 3', () => {
    expect(m.monowheel).toBe(true);
    expect(m.properties.type.tiers).toHaveLength(5);
    expect(m.properties.blend).toMatchObject({ lower: 2, upper: 3 });
    expect(m.properties.blend.alpha).toBeCloseTo(0.7733, 4);
    expect(m.properties.maxWalkingSpeed).toBe(2500);
  });

  it('forced turn: the threshold per tier, then blended (1323.7 cm/s), at 706 deg/s', () => {
    expect(m.properties.forcedTurnSpeedThreshold).toBeCloseTo(1323.67, 1);
    expect(m.properties.movingForcedTurnRate).toBeCloseTo(706.4, 1);
  });

  it('walks slopes up to 50 degrees, in 0.05 s steps, 8 at most', () => {
    expect(m.params.walkableFloorZ).toBeCloseTo(Math.cos(Math.PI / 3.6), 6);
    expect(m.params.maxSimulationTimeStep).toBeCloseTo(0.05, 6);
    expect(m.params.maxSimulationIterations).toBe(8);
  });

  it.each([
    [49, true],
    [51, false],
  ])('climbs a %i-degree slope: %s', (angle, climbs) => {
    const l = 4000;
    const top = l * Math.tan((angle * Math.PI) / 180);
    const s = session(
      HELIOS,
      1,
      [ramp(0, l, -5000, 5000, 0, top, -10)],
      vec(-3000, 0, 700.5)
    );
    let high = 0;
    for (let i = 0; i < 150; i++) {
      s.update(DT, W);
      high = Math.max(high, s.movement.location.z);
    }
    expect(high > 1200).toBe(climbs);
  });
});

describe('the friction kernel (0x145583250)', () => {
  const f = { x: 0, y: 2.55 };

  it('decays the sideways speed at 2.55 per second, the forward speed not at all', () => {
    const d = wheelFriction(0.1, vec(1, 0, 0), f, vec(1000, 500, 0));
    expect(d.x).toBeCloseTo(0, 9);
    expect(d.y).toBeCloseTo(500 * (1 - Math.exp(-0.255)), 3);
  });

  it('does not depend on the frame rate or the heading', () => {
    const c = Math.SQRT1_2;
    const run = (n: number) => {
      let v = vec(0, 1000, 0);
      for (let i = 0; i < n; i++) {
        const d = wheelFriction(0.5 / n, vec(c, c, 0), f, v);
        v = vec(v.x - d.x, v.y - d.y, 0);
      }
      return v;
    };
    expect(size(run(30))).toBeCloseTo(size(run(120)), 2);
  });

  it('is zero for no time or no forward', () => {
    expect(size(wheelFriction(0, vec(1, 0, 0), f, vec(0, 9, 0)))).toBe(0);
    expect(size(wheelFriction(0.1, vec(0, 0, 1), f, vec(0, 9, 0)))).toBe(0);
  });
});

describe('Helios 1 on flat ground (M1 to M3)', () => {
  it('M1: 90.0 km/h, 1.8 s from rest, 1.7 s to stop', () => {
    const s = session(HELIOS, 1, [], FAR);
    const speed = () => size2D(s.movement.velocity) * KMH;
    let reach = 0;
    while (speed() < 89.5 && reach < 300) {
      s.update(DT, W);
      reach++;
    }
    expect(reach / 60).toBeCloseTo(1.83, 1);
    for (let i = 0; i < 60; i++) s.update(DT, W);
    // Its pitch curve is +48 cm/s2 at 0 degrees, so the top speed saws between
    // 90.0 and 90.4 (inside UE's 1 % over MaxSpeed).
    expect(speed()).toBeGreaterThan(89.99);
    expect(speed()).toBeLessThan(90.5);
    let stop = 0;
    while (speed() > 0 && stop < 300) {
      s.update(DT, NO_INPUT);
      stop++;
    }
    expect(stop / 60).toBeCloseTo(1.7, 1);
  });

  const M2 = 'M2-Helios-1-1';

  it('M2, S alone: backs up, turns round in a forced turn from 48 km/h, every readout inside the hold', () => {
    const s = session(HELIOS, 1, [], FAR);
    let start = 0;
    let turning = 0;
    for (let i = 0; i < 90; i++) {
      s.update(DT, { ...NO_INPUT, forward: -1, viewYaw: 0.5 });
      if (!s.movement.forcedTurn) continue;
      if (!turning) start = size2D(s.movement.velocity) * KMH;
      turning++;
    }
    // Above 1323.7 cm/s (47.7 km/h); 180 degrees at 706 deg/s are 16 updates.
    expect(start).toBeGreaterThan(47.7);
    expect(start).toBeLessThan(51);
    expect(turning).toBeGreaterThan(13);
    expect(turning).toBeLessThan(18);
    expect(Math.abs(s.movement.yaw)).toBeGreaterThan(170);
    const r = replay(M2, [], FAR, { yaw0: 0.5 });
    expect(errors(M2, r, 139, 364, 'moved').length).toBeGreaterThan(8);
    expect(moved(M2, r, 139, 364)).toBeLessThanOrEqual(0.05);
  });

  it('M2, W then S: 90 to 30 km/h in 0.7 s turning as it slows, no forced turn', () => {
    const r = replay(M2, [], FAR, { yaw0: 0.5 });
    expect(errors(M2, r, 740, 1115, 'moved').length).toBeGreaterThan(14);
    expect(moved(M2, r, 740, 1115)).toBeLessThanOrEqual(0.35);
  });

  it.each([-10, -3, -0.5, 0, 0.5, 3, 10])(
    'M2 with the wheel %f degrees off at the start stays within 1 km/h (which way it turns is a close race)',
    (yaw0) => {
      expect(moved(M2, replay(M2, [], FAR, { yaw0 }))).toBeLessThanOrEqual(1);
    }
  );

  it('M3: each 90-degree snap dips to 66 to 77 and recovers, every readout within 1 km/h', () => {
    const name = 'M3-snap90-Helios-1-1';
    const r = replay(name, [], FAR);
    expect(errors(name, r).length).toBeGreaterThan(75);
    expect(moved(name, r)).toBeLessThanOrEqual(1);
  });
});

describe('Helios 1 along a wall (M5): no loss', () => {
  // The tracked angle is against the floor grid; whether from the wall or
  // from its normal is not known, so both are run.
  it.each<[string, number]>([
    ['M5-wall20-Helios-1-1', 0],
    ['M5-wall20-Helios-1-1', 90],
    ['M5-wall37-Helios-1-1', 0],
    ['M5-wall37-Helios-1-1', 90],
    ['M5-wall75-Helios-1-1', 0],
    ['M5-wall75-Helios-1-1', -90],
  ])('%s, view turned %i', (name, yaw0) => {
    const r = replay(name, [WALL], vec(-2000, 0, 700.5), {
      yaw0,
      lead: 60,
      until: 400,
    });
    const m = r.session.movement;
    expect(m.location.x).toBeGreaterThan(-610);
    expect(Math.min(...r.kmh.slice(250))).toBeGreaterThan(89.9);
    expect(Math.min(...r.moved.slice(250))).toBeGreaterThan(89.5);
    // The wheel keeps facing the input, into the wall: no snap, no slowdown.
    expect(m.lastWallHit).toBeNull();
    const view = yaw0 + TAKES[name].yaw![0][1];
    expect(Math.abs(m.yaw - view)).toBeLessThan(1);
  });

  /** Into the wall at 45 degrees; `stepHeight` 0: StepUp refuses, so the
   * robot slides. (On a plain wall StepUp steps, slides and steps down, and
   * answers true: that alone fails the gate.) */
  const into = (hulls: HullCollider[], stepHeight?: number) => {
    const s = session(HELIOS, 1, [WALL, ...hulls], vec(-3000, -3000, 700.5));
    const m = s.movement;
    if (stepHeight !== undefined) m.params.maxStepHeight = stepHeight;
    let turned = 0;
    for (let i = 0; i < 240 && !m.lastWallHit; i++) {
      const yaw = m.yaw;
      s.update(DT, { ...W, viewYaw: 45 });
      if (m.lastWallHit) turned = Math.abs(m.yaw - yaw);
    }
    return { m, turned };
  };

  it.each([
    ['stepping', undefined],
    ['sliding', 0],
  ])('no wall-hit slowdown at 45 degrees, %s', (_, stepHeight) => {
    const { m } = into([], stepHeight);
    expect(m.location.x).toBeGreaterThan(-610);
    expect(m.lastWallHit).toBeNull();
    if (stepHeight === undefined) {
      expect(size2D(m.velocity) * KMH).toBeGreaterThan(89.9);
      // Not a clean move: nothing for ShouldCatchAir (MW-2).
      expect(size(m.groundMoveVelocity)).toBe(0);
      return;
    }
    // The slide's own hit is the saved one, and it blocks nothing. The speed
    // falls gradually instead: the slide removes what friction turns into the
    // wall (findings/static-mw1-2026-12-15.md B.4).
    expect(m.lastMoveHit!.isValidBlockingHit()).toBe(false);
    expect(m.groundMoveVelocity.y).toBeCloseTo(m.velocity.y, 3);
    expect(Math.abs(m.groundMoveVelocity.x)).toBeLessThan(5);
  });

  it('a slide into a second wall keeps a blocking hit: the slowdown applies, the wheel turns, no snap', () => {
    const { m, turned } = into([box([-H, 0, -1000], [0, 1000, 1e5])], 0);
    expect(m.lastWallHit).not.toBeNull();
    expect(m.lastWallHit!.multiplier).toBeLessThan(1);
    expect(size(m.groundMoveVelocity)).toBe(0);
    // One wall turn and one body turn, each at most 540 deg/s.
    expect(turned).toBeLessThanOrEqual(18.01);
  });

  it('a clean move on the flat keeps its velocity for ShouldCatchAir', () => {
    const s = session(HELIOS, 1, [], FAR);
    for (let i = 0; i < 60; i++) s.update(DT, W);
    const m = s.movement;
    expect(m.groundMoveVelocity.x).toBeCloseTo(m.velocity.x, 3);
    s.respawn();
    expect(size(m.groundMoveVelocity)).toBe(0);
  });
});

describe.runIf(hasCollisionExport)(
  'Helios 1 on the Firing Range collision',
  () => {
    /** The 35-degree short-range ramp: up along +X from its foot, 25 m to
     * the platform; its open side is at y = -4450. */
    const FOOT = -24895;
    const FLOOR_Z = 6750;
    const SIDE = -4450;
    const TAN35 = Math.tan((35 * Math.PI) / 180);

    it('M4 from its spawn: D, then W+D at 90 km/h, then braking down the lane, every readout within 0.7 km/h', () => {
      const name = 'M4-turnstrafe-Helios-1-1';
      const start = firingRangeStart();
      const r = replay(name, start, start.spawn);
      expect(errors(name, r).length).toBeGreaterThan(70);
      expect(moved(name, r)).toBeLessThanOrEqual(0.7);
    });

    it('M6: up the ramp, over the crest, back down at 90 with no overspeed, every readout within 0.3 km/h', () => {
      // The approach (160 m) is fitted on the climb; the rest follows.
      const name = 'M6-rampW-Helios-1-1';
      const { world } = firingRangeStart();
      const r = replay(
        name,
        { world, yaw: 0 },
        vec(FOOT - 16000, -8700, FLOOR_Z + 702)
      );
      expect(errors(name, r).length).toBeGreaterThan(70);
      expect(moved(name, r)).toBeLessThanOrEqual(0.3);
      expect(r.falling).toBe(0);
      expect(Math.max(...r.moved.slice(780))).toBeLessThan(90.5);
      // The stored velocity misses the crest's dip to 43 km/h (frames 552 to
      // 573): there the capsule rolls over the edge.
      expect(worst(errors(name, r, 552, 573))).toBeGreaterThan(5);
    });

    /** Off the ramp's side, `run` cm before the edge, the ramp `h` cm above
     * the floor under the capsule's centre. */
    const offSide = (name: string, h: number, run: number, lead: number) =>
      replay(
        name,
        { world: firingRangeStart().world, yaw: 90 },
        vec(FOOT + h / TAN35, SIDE - run, FLOOR_Z + h + 838),
        { lead, until: 200 }
      );

    it('M7-drop: rolls off the side and snaps to the floor, 88, 106, 90 on the HUD, never falling', () => {
      const name = 'M7-drop-Helios-1-1';
      const r = offSide(name, 200, 2200, 5);
      expect(r.falling).toBe(0);
      expect(r.session.movement.location.z).toBeCloseTo(FLOOR_Z + 702, 0);
      expect(errors(name, r).length).toBeGreaterThan(20);
      expect(moved(name, r)).toBeLessThanOrEqual(0.3);
    });

    it('M8-drop90: at 90 km/h the same, no launch', () => {
      const r = offSide('M8-drop90-Helios-1-1', 200, 6000, 0);
      expect(r.falling).toBe(0);
      expect(r.session.movement.location.z).toBeCloseTo(FLOOR_Z + 702, 0);
      expect(Math.max(...r.kmh)).toBeLessThan(90.5);
    });

    it('M8-rampdown90: off the platform and down at 90 km/h without leaving the floor', () => {
      const name = 'M8-rampdown90-Helios-1-1';
      const { world } = firingRangeStart();
      const r = replay(name, { world, yaw: 180 }, vec(-15000, -8700, 9952));
      expect(r.falling).toBe(0);
      expect(r.session.movement.location.x).toBeLessThan(FOOT);
      expect(moved(name, r)).toBeLessThanOrEqual(READOUT_KMH);
    });
  }
);
