/**
 * Glide Thrusters (4L-3): the four-legged jump, `USMultiJumpAbility`, ported
 * from the static reads (findings/parser-glide-actions-2026-12-15.md,
 * findings/4l-3-glide-2026-12-16.md) and checked against the Q9 takes
 * (findings/quad-monowheel-linux-2026-12-15.md section 4 block A). Nothing
 * here is tuned to the takes (D35).
 *
 * The tests drive the real robot (`glideRobot`, rules_fixture.ts, 4L-1):
 * `RobotCharacter` with the chassis's abilities in `abilities_refs` order,
 * after fuel regeneration; Left Shift is never pressed, so Pneumatic Vault
 * stays ready (vault.ts).
 *
 * Conventions as tests/movement/rules/firing_range.ts: the game acts
 * KEY_LAG (2) frames after the key overlay; the speed readout is `|V| x
 * 0.036` km/h, a sample-and-hold refreshed every 6 frames (readoutError);
 * the fuel readout is the percentage rounded to a whole number.
 *
 * Recordings (D31): file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-14-quad/Q9-jumps-Kumo-13-2.mp4,
 * Q9-spam-Kumo-13-1.mp4, Q9-jumps-Anansi-7-1.mp4, Q9-topspeed-Kumo-13-1.mp4
 * and Q9-topspeed-Kumo-13-2.mp4 in that folder. Their keys and readouts:
 * reference/glide/q9.json.
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { vec, ZERO, type Vec3 } from '../../src/scripts/movement/math/vec';
import { evalCurve } from '../../src/scripts/movement/data/rich_curve';
import { parseMultiJump } from '../../src/scripts/movement/data/multi_jump_ability';
import { GLIDE_HOLDER } from '../../src/scripts/movement/rules/abilities/multi_jump';
import {
  FLOOR,
  glideRobot,
  readTable,
  restingZ,
  type GlideRobot,
} from './support/rules_fixture';
import { KEY_LAG, readoutError } from './support/exact_replay';

const DT = 1 / 60;
const KUMO = 'BP_Module_Kumo_Chassis.0';
const KERNEL = 'BP_Module_Kernel_Chassis.0';
const SIX = ['Anansi', 'Kernel', 'Kumo', 'Nipper', 'Norna', 'Spire'];
const W = vec(1, 0, 0);
const AIM = vec(1, 0, 0);

/** One update with the move input and Space held. */
const step = (r: GlideRobot, input: Vec3, jump: boolean): void =>
  r.update(DT, input, { jump, dash: false, aim: AIM });

interface Q9Take {
  chassis: string;
  level: number;
  frames?: number;
  space: [number, number][];
  /** [frame, %]: the first frame each new fuel percentage shows. */
  fuel?: [number, number][];
  w?: [number, number | null][];
  /** [frame, km/h] of the speed readout. */
  readout?: [number, number][];
}
const Q9 = (
  JSON.parse(
    fs.readFileSync(
      path.join(__dirname, 'reference', 'glide', 'q9.json'),
      'utf-8'
    )
  ) as { takes: Record<string, Q9Take> }
).takes;

const glideData = (chassis: string) => {
  const d = parseMultiJump(
    readTable('Ability'),
    readTable('CharacterModule'),
    chassis
  );
  if (!d) throw new Error(`${chassis}: no Glide Thrusters`);
  return d;
};

/** A chassis standing on the flat floor, settled, the delay long past. */
function standing(
  chassis = KUMO,
  options: { fuelMax?: number; level?: number } = {}
): GlideRobot {
  const r = glideRobot(chassis, [FLOOR], vec(0, 0, restingZ(0)), options);
  run(r, 120, false);
  return r;
}

function run(r: GlideRobot, frames: number, jump: boolean, input = ZERO) {
  for (let i = 0; i < frames; i++) step(r, input, jump);
}

/** Press the jump key for `frames` updates, then release it for one. */
function tap(r: GlideRobot, frames = 4, input = ZERO): void {
  run(r, frames, true, input);
  run(r, 1, false, input);
}

/** Replay a take's Space presses (KEY_LAG after the overlay) from `fuel0`
 * units; per frame, the fuel percentage and the start of each jump. */
function replay(take: Q9Take, fuel0: number) {
  const r = standing(take.chassis, { level: take.level });
  r.fuel.value = Math.fround(fuel0);
  const held = (f: number) =>
    take.space.some(([a, b]) => f - KEY_LAG >= a && f - KEY_LAG <= b);
  const pct: number[] = [];
  const jumps: { frame: number; cost: number; inAir: boolean }[] = [];
  for (let f = 0; f < (take.frames ?? 0); f++) {
    const before = r.fuel.value;
    const air = !r.movement.isMovingOnGround();
    step(r, ZERO, held(f));
    pct.push((100 * r.fuel.value) / r.fuel.maxValue);
    if (r.fuel.value < before - 1)
      jumps.push({ frame: f, cost: before - r.fuel.value, inAir: air });
  }
  return { pct, jumps };
}

/** How far each new fuel percentage the HUD showed at frame f lies from
 * the simulated rounded percentage over f-5..f+2 (the OCR reads every 3rd
 * frame, so the change happened up to 2 frames before; 2 more either
 * side): 0 when it is there. */
function fuelErrors(take: Q9Take, pct: number[]): number[] {
  return (take.fuel ?? []).map(([f, v]) => {
    const w = pct.slice(Math.max(0, f - 5), f + 3).map(Math.round);
    return Math.min(...w.map((x) => Math.abs(x - v)));
  });
}

describe('Glide Thrusters data (Ability.json, the Parser change and the C++ defaults)', () => {
  it('the six four-legged ability sets carry the same two actions, both start impulses zero', () => {
    for (const name of SIX) {
      const d = glideData(`BP_Module_${name}_Chassis.0`);
      const g = d.groundAction;
      const a = d.inAirAction;
      expect([g.duration, g.fuelUsageOnStart, g.fuelUsagePerSecond]).toEqual([
        0.4, 4, 0,
      ]);
      expect([a.duration, a.fuelUsageOnStart, a.fuelUsagePerSecond]).toEqual([
        0.7, 6, 0,
      ]);
      expect([g.numCharges, a.numCharges]).toEqual([0, 0]);
      for (const vz of [-6000, -1000, 0, 700, 5000])
        expect([
          evalCurve(g.startImpulse, vz),
          evalCurve(a.startImpulse, vz),
        ]).toEqual([0, 0]);
      expect(evalCurve(g.continuousForce, 1234)).toBe(750000);
      expect(evalCurve(a.continuousForce, -5000)).toBe(1500000);
      expect(evalCurve(a.continuousForce, 500)).toBe(600000);
      expect(evalCurve(a.continuousForce, 4500)).toBe(0);
      expect(d.delayBetweenActions).toBe(0.5);
      expect(d.walkingModeBlockingTime).toBe(1.5);
      expect(d.airControl).toMatchObject({
        overrideAirControl: true,
        airControl: 0.5,
        airControlBoostMultiplier: 0.75,
        airControlBoostVelocityThreshold: 1000,
      });
    }
  });

  it('Anansi, Kumo and Nipper store the penalty and the regen delay; Kernel, Norna and Spire take the C++ defaults', () => {
    for (const name of ['Anansi', 'Kumo', 'Nipper']) {
      const d = glideData(`BP_Module_${name}_Chassis.0`);
      expect(d.inAirJumpFuelCostPenaltyByNum).toEqual([1, 2, 3, 4]);
      expect(d.afterJumpFuelRegenerationDelay).toBe(2);
      expect(d.defaulted).toEqual(['WalkingModeBlockingTime']);
    }
    for (const name of ['Kernel', 'Norna', 'Spire']) {
      const d = glideData(`BP_Module_${name}_Chassis.0`);
      expect(d.inAirJumpFuelCostPenaltyByNum).toEqual([]);
      expect(d.afterJumpFuelRegenerationDelay).toBe(0);
      expect(d.defaulted.sort()).toEqual([
        'AfterJumpFuelRegenerationDelay',
        'InAirJumpFuelCostPenaltyByNum',
        'WalkingModeBlockingTime',
      ]);
    }
  });

  it('two-legged chassis have none', () => {
    expect(
      parseMultiJump(
        readTable('Ability'),
        readTable('CharacterModule'),
        'BP_Module_Loki_Chassis.0'
      )
    ).toBeNull();
  });
});

describe('Glide Thrusters against the code (0x14530f380, 0x145337990, 0x14530ea10, 0x145322250)', () => {
  it('a ground jump: 4 fuel, the 750000 force over 0.4 s, Falling with walking and regen blocked', () => {
    const r = standing();
    run(r, 1, true);
    expect(r.fuel.value).toBe(15);
    expect(r.movement.isFalling()).toBe(true);
    expect(r.movement.walkingModeBlockers.list()).toEqual([GLIDE_HOLDER]);
    expect(r.fuel.regenBlockers.list()).toEqual([GLIDE_HOLDER]);
    expect(r.glide.lastForce).toBe(7500);
    let pushed = 1;
    for (let i = 0; i < 60; i++) {
      run(r, 1, false);
      if (r.glide.lastForce > 0) pushed++;
    }
    // 0.4 s at 60 updates/s, elapsed in float32: the 24th update reaches it.
    expect(pushed).toBe(24);
  });

  it('the rise is the force alone: (7500 - 1680) cm/s^2 for 0.4 s', () => {
    const r = standing();
    run(r, 25, false, ZERO);
    run(r, 1, true);
    for (let i = 0; i < 24; i++) run(r, 1, false);
    // 24 force requests, each landing in the next update's
    // ApplyAccumulatedForces, against 24 updates of falling.
    expect(r.movement.velocity.z).toBeCloseTo((7500 - 1680) * 0.4, 3);
  });

  it('a jump held on does not jump again: the Inactive entry clears the input (0x1452f3a70)', () => {
    const r = standing();
    run(r, 120, true);
    expect(r.fuel.value).toBe(15);
  });

  it('presses closer than DelayBetweenActions (0.5 s) are refused; the next one after it jumps', () => {
    const r = standing();
    tap(r, 1);
    const fuel = r.fuel.value;
    run(r, 20, false);
    tap(r, 2); // 0.37 s after
    expect(r.fuel.value).toBe(fuel);
    run(r, 6, false);
    tap(r, 2); // 0.52 s after
    expect(r.fuel.value).toBe(fuel - 6);
    expect(r.glide.airJumps).toBe(1);
  });

  it('air jump costs follow the penalty by air jumps so far: 6, 12, 18, then 24 and 24 (Fuel Reserve tank)', () => {
    const r = standing(KUMO, { fuelMax: 200 });
    const costs: number[] = [];
    for (let n = 0; n < 6; n++) {
      const before = r.fuel.value;
      tap(r, 2);
      costs.push(before - r.fuel.value);
      run(r, 45, false);
    }
    expect(costs).toEqual([4, 6, 12, 18, 24, 24]);
  });

  it('a refused air jump on Kumo 13: 9 units left, 12 needed', () => {
    const r = standing();
    tap(r, 2);
    run(r, 30, false);
    tap(r, 2);
    expect(r.fuel.value).toBe(9);
    run(r, 45, false);
    tap(r, 2);
    expect(r.fuel.value).toBe(9);
    expect(r.glide.cost(true)).toBe(12);
  });

  it('regen resumes 2.0 s after each jump (120 updates), at 0.8/s', () => {
    const r = standing();
    tap(r, 1);
    const fuel = r.fuel.value;
    run(r, 118, false);
    expect(r.fuel.value).toBe(fuel);
    run(r, 2, false);
    expect(r.fuel.value).toBeGreaterThan(fuel);
    run(r, 60, false);
    expect(r.fuel.value).toBeCloseTo(fuel + 0.8 * 61 * DT, 4);
  });

  it("an air jump inside the last one's 0.7 s is lost: the start refuses (the action runs) and Active ends at once, clearing the input", () => {
    const r = standing(KUMO, { fuelMax: 200 });
    tap(r, 2);
    run(r, 30, false);
    tap(r, 2); // air jump 1
    const fuel = r.fuel.value;
    run(r, 30, false);
    run(r, 1, true); // 0.55 s later: past DelayBetweenActions
    expect(r.glide.lastStartRefused).toBe(true);
    expect(r.glide.state).toBe('inactive');
    run(r, 40, true); // held through the action's end
    expect(r.fuel.value).toBe(fuel);
    run(r, 1, false);
    run(r, 1, true);
    expect(r.fuel.value).toBe(fuel - 12);
  });

  it('landing resets the air-jump count: the next air jump costs 6 again', () => {
    const r = standing(KUMO, { fuelMax: 200 });
    tap(r, 2);
    run(r, 30, false);
    tap(r, 2);
    run(r, 45, false);
    tap(r, 2);
    expect(r.glide.airJumps).toBe(2);
    for (let i = 0; i < 1200 && !r.movement.isMovingOnGround(); i++)
      run(r, 1, false);
    expect(r.glide.airJumps).toBe(0);
    run(r, 120, false);
    tap(r, 2);
    run(r, 30, false);
    const before = r.fuel.value;
    tap(r, 2);
    expect(before - r.fuel.value).toBe(6);
  });

  it('walking stays blocked for WalkingModeBlockingTime (1.5 s) after the last action, then the robot lands', () => {
    const r = standing();
    run(r, 1, true);
    // The time since the action, float32, as the tick adds it; the jump's
    // own update added the first dt.
    let since = Math.fround(DT);
    let release = 0;
    while (since < 1.5) {
      since = Math.fround(since + Math.fround(DT));
      release++;
    }
    let t = 0;
    while (!r.movement.isMovingOnGround() && t < 600) {
      run(r, 1, false);
      t++;
      // Released on the update where the time since the action reaches 1.5.
      expect(r.movement.walkingModeBlockers.active).toBe(t < release);
    }
    expect(r.movement.walkingModeBlockers.active).toBe(false);
    expect(t).toBeGreaterThan(90);
  });

  it('Kernel-style (no penalty array, no regen delay): flat 6 per air jump, regen never blocked', () => {
    const r = standing(KERNEL, { fuelMax: 100 });
    const costs: number[] = [];
    for (let n = 0; n < 4; n++) {
      const before = r.fuel.value;
      run(r, 1, true);
      costs.push(before - r.fuel.value);
      expect(r.fuel.regenBlockers.active).toBe(false);
      const after = r.fuel.value;
      run(r, 1, false);
      expect(r.fuel.value).toBeGreaterThan(after);
      run(r, 45, false);
    }
    // Each jump's update also regenerates 0.8 / 60 (not blocked).
    expect(costs.map((c) => Math.round(c))).toEqual([4, 6, 6, 6]);
  });
});

describe('Glide Thrusters against the Q9 takes (quad-monowheel-linux-2026-12-15.md block A)', () => {
  it('Q9-jumps-Kumo-13-2: jumps on the takes frames, 4 then 4 + 6; every fuel step on time', () => {
    const take = Q9['Q9-jumps-Kumo-13-2'];
    const { pct, jumps } = replay(take, 19);
    expect(jumps.map((j) => [j.frame, Math.round(j.cost)])).toEqual([
      [46, 4],
      [507, 4],
      [601, 6],
    ]);
    expect(fuelErrors(take, pct).filter((e) => e > 0)).toEqual([]);
  });

  it('Q9-spam-Kumo-13-1: 3 of 48 presses jump (ground, air 0.55 s later, ground after landing); the rest are refused', () => {
    const take = Q9['Q9-spam-Kumo-13-1'];
    expect(take.space).toHaveLength(48);
    const { pct, jumps } = replay(take, 19);
    // The HUD shows 79 % at 84, 47 % at 117 and 40 % at 429.
    expect(jumps.map((j) => [j.frame, Math.round(j.cost), j.inAir])).toEqual([
      [83, 4, false],
      [116, 6, true],
      [427, 4, false],
    ]);
    expect(fuelErrors(take, pct).filter((e) => e > 0)).toEqual([]);
  });

  it('Q9-jumps-Anansi-7-1: 4, 6, 12 (82, 58, 10 %); every fuel step on time', () => {
    const take = Q9['Q9-jumps-Anansi-7-1'];
    // Not full at the start: 96 % until frame 45 at 0.8/s, so 96.5 % (24.125
    // units) about frame 44.
    const { pct, jumps } = replay(take, 24.125 - (44 / 60) * 0.8);
    expect(jumps.map((j) => [j.frame, Math.round(j.cost)])).toEqual([
      [69, 4],
      [156, 6],
      [251, 12],
    ]);
    expect(fuelErrors(take, pct).filter((e) => e > 0)).toEqual([]);
  });

  it.each(['Q9-topspeed-Kumo-13-1', 'Q9-topspeed-Kumo-13-2'])(
    '%s: jumping from 61 km/h reads 109-110 just after takeoff, 72 at the apex (the air limit), within the readout',
    (name) => {
      const take = Q9[name];
      const press = take.space[0];
      const r = glideRobot(KUMO, [FLOOR], vec(0, 0, restingZ(0)));
      const kmh: number[] = [];
      let landed = -1;
      for (let f = 0; f < press[0] + 220; f++) {
        const jump = f - KEY_LAG >= press[0] && f - KEY_LAG <= press[1];
        step(r, W, jump);
        const v = r.movement.velocity;
        kmh.push(Math.hypot(v.x, v.y, v.z) * 0.036);
        if (landed < 0 && f > press[0] + 10 && r.movement.isMovingOnGround())
          landed = f;
      }
      const flight = (take.readout ?? []).filter(
        ([f]) => f >= press[0] - 20 && f < landed
      );
      const errors = flight.map(([f, v]) => readoutError(kmh, f, v));
      // Whole-number readouts: within 1.5 km/h of a speed it could show.
      expect(Math.max(...errors.map(Math.abs))).toBeLessThan(1.5);
      const peak = Math.max(...kmh.slice(press[0], press[0] + 60));
      expect(peak).toBeGreaterThan(109);
      expect(peak).toBeLessThan(111);
      const apex = Math.min(...kmh.slice(press[0] + 60, landed));
      expect(apex).toBeCloseTo(72, 0);
      // The readout drops on landing between the last airborne reading and
      // the first walking one.
      const after = (take.readout ?? []).find(
        ([f, v]) => f > press[0] + 60 && v < 70
      );
      expect(after).toBeDefined();
      expect(landed).toBeLessThanOrEqual(after![0]);
      expect(landed).toBeGreaterThan(after![0] - 12);
    }
  );
});
