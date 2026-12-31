/**
 * Helios's abilities against their takes (MW-3): Bounce Drive (M9), Throttle
 * Burst on the flat (M10-burstflat), the zigzag, and both abilities at once
 * (findings/mw-3-abilities-2026-12-30.md). Nothing is tuned to the takes
 * (D35).
 *
 * Fitted per take, and only what the take does not record: how long W was
 * held before the clip, and for the zigzag the fuel its bar rounds away and
 * the frame its fuel gear ends.
 *
 * Recordings (D31): M9-bounce, M9-bounce90tap, M9-bounce90hold, M10-burstflat
 * and M-zigzag in
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-14-quad/
 */
import { describe, expect, it } from 'vitest';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import { size2D, vec } from '../../src/scripts/movement/math/vec';
import type { MovementSession } from '../../src/scripts/movement/session';
import {
  at,
  DT,
  errors,
  KMH,
  replay,
  session,
  TAKES,
  worst,
  type Replay,
} from './support/block_a';

const HELIOS = 'BP_Module_Helios_Chassis.0';
const FAR = vec(-150000, 0, 700.5);
const W = { ...NO_INPUT, forward: 1 };

/** The fuel percentage as the HUD shows it (rounded to the nearest). */
const shown = (r: Replay, f: number): number => Math.round(r.fuel[at(r, f)]);

/** [frame, %] where the shown percentage changes, over frames [from, to]. */
const steps = (r: Replay, from: number, to: number): [number, number][] => {
  const out: [number, number][] = [];
  for (let f = from; f <= to; f++)
    if (shown(r, f) !== shown(r, f - 1)) out.push([f, shown(r, f)]);
  return out;
};

/** The take's fuel readings (every 2nd frame) the replay misses by over 1 %. */
const fuelMisses = (name: string, r: Replay): [number, number][] =>
  TAKES[name].fuel!.filter(([f, v]) => Math.abs(shown(r, f) - v) > 1);

const landings = (r: Replay): number[] =>
  r.airborne.flatMap((up, i) => (!up && r.airborne[i - 1] ? [i - r.lead] : []));

describe('Bounce Drive (USJetpackAbility) against M9', () => {
  it('M9-bounce: a tap at gravity scale 1.2, a tap at 1, a hold to empty, every readout within 0.6 km/h', () => {
    const name = 'M9-bounce-Helios-1-1';
    const r = replay(name, [], vec(0, 0, 700.5));
    const e = errors(name, r);
    expect(e.length).toBeGreaterThan(400);
    expect(worst(e)).toBeLessThanOrEqual(0.6);
    expect(fuelMisses(name, r)).toEqual([]);
    // Three jumps, 5 s apart: no cooldown, though the data says 15 s.
    expect(landings(r)).toHaveLength(3);
    // Per frame, off the video: 3 of 15 at the press, then Fly's 2 a second.
    // Fly's first drain is 44 updates after the cost.
    expect(steps(r, 690, 759)).toEqual([
      [694, 80],
      [740, 79],
      [744, 78],
      [749, 77],
      [753, 76],
      [758, 75],
    ]);
  });

  it('M9-bounce90tap: a tap at 90 km/h, 77 km/h at the landing', () => {
    const name = 'M9-bounce90tap-Helios-1-1';
    const r = replay(name, [], FAR, { lead: 4, jumped: true });
    const e = errors(name, r);
    expect(e.length).toBeGreaterThan(70);
    expect(worst(e)).toBeLessThanOrEqual(0.8);
    expect(fuelMisses(name, r)).toEqual([]);
  });

  it('M9-bounce90hold: slows to 75 km/h and holds it, then the fall and the landing, every readout within 0.6 km/h', () => {
    const name = 'M9-bounce90hold-Helios-1-1';
    const r = replay(name, [], FAR, { lead: 4, jumped: true });
    const e = errors(name, r);
    expect(e.length).toBeGreaterThan(200);
    expect(worst(e)).toBeLessThanOrEqual(0.6);
    expect(fuelMisses(name, r)).toEqual([]);
    expect(steps(r, 145, 220)).toEqual([
      [152, 80],
      [198, 79],
      [202, 78],
      [207, 77],
      [211, 76],
      [216, 75],
      [220, 74],
    ]);
    // 78 km/h on the ground is the first readout back (frame 677).
    expect(landings(r)).toHaveLength(1);
    expect(landings(r)[0]).toBeGreaterThan(665);
    expect(landings(r)[0]).toBeLessThanOrEqual(677);
  });
});

describe('Throttle Burst against M10-burstflat', () => {
  const name = 'M10-burstflat-Helios-1-1';
  const r = replay(name, [], FAR, { lead: 4 });

  it('90, 109, 126, ... 180 to 181, the fuel, back to 90, every readout within 0.5 km/h', () => {
    const e = errors(name, r);
    expect(e.length).toBeGreaterThan(75);
    expect(worst(e)).toBeLessThanOrEqual(0.5);
    expect(fuelMisses(name, r)).toEqual([]);
  });

  it("ends with the take's fuel; its cooldown is 60 updates, the HUD's 1.0 to 0.1", () => {
    // The icon is lit up to frame 419, counts 1.0 from 421 and is gone at 480.
    const s = session(HELIOS, 1, [], FAR);
    s.robot.fuel.value = 2.5;
    const burst = s.robot.burst!;
    const go = (dash: boolean) => s.update(DT, { ...W, dash });
    while (!burst.isActive) go(true);
    while (burst.isActive) go(true);
    s.robot.fuel.value = 15;
    let n = 0;
    while (burst.state === 'inactive') {
      go(false);
      n++;
    }
    expect(Math.abs(n - 60)).toBeLessThanOrEqual(1);
    const out = r.fuel.findIndex((v, i) => i > 300 && r.fuel[i + 1] > v);
    expect(Math.abs(out - r.lead - 420)).toBeLessThanOrEqual(1);
  });
});

/**
 * Throttle Burst forwards, the camera turned 179 degrees, W kept: the wheel
 * swings toward the input until it points more than 90 degrees off its
 * velocity, the forced turn snaps it back, and so on, still rolling the old
 * way.
 *
 * Whether the wheel falls into this or gets round and drives off is decided
 * by a fraction of a frame in the mouse: replayed 0 to 4 frames late in
 * quarters, 6 of the 17 drive off. The fixture's view is the mouse
 * log, half a frame late as the video's camera trails it.
 */
describe('M-zigzag', () => {
  const name = 'M-zigzag-Helios-1-1';
  const LEAD = 200;
  /** What the lead regenerates, %. */
  const REGEN = ((LEAD / 60) * 0.8 * 100) / 15;
  const r = replay(name, [], vec(0, 0, 700.5), {
    lead: LEAD,
    jumped: true,
    fuel0: 46.15 - REGEN,
    // The clip's "Restoring fuel" gear, 20 % a second on its bar.
    refuel: { perSecond: 3, until: 271 },
  });

  it('the speed swings 54 to 103 km/h, every readout within 1 km/h until W is let go', () => {
    const e = errors(name, r, 0, 337);
    expect(e.length).toBeGreaterThan(38);
    expect(worst(e)).toBeLessThanOrEqual(1);
    // After it: a burst one frame longer or shorter moves these by 5 km/h.
    expect(worst(errors(name, r, 338))).toBeLessThanOrEqual(4);
  });

  it('it keeps rolling the old way, away from where W points', () => {
    for (const f of [60, 120, 200, 280, 330]) {
      const i = at(r, f);
      expect(r.locations[i].x - r.locations[i - 30].x).toBeGreaterThan(500);
    }
  });

  it("the burst ends with the take's fuel, frame for frame", () => {
    expect(steps(r, 319, 341)).toEqual([
      [319, 4],
      [322, 3],
      [324, 2],
      [326, 1],
      [328, 0],
      [330, 1],
      [341, 2],
    ]);
    expect(fuelMisses(name, r)).toEqual([]);
  });
});

/**
 * Read, no take: both are movement abilities (`+0x19b`, constructors
 * 0x14530da60 and 0x14530dd70), so a press cancels nothing (0x1455786e0), and
 * neither's start condition asks about the other or, for the burst, about
 * the ground (0x145317b10).
 */
describe('both abilities at once', () => {
  const horizontal = (s: MovementSession): number =>
    size2D(s.movement.velocity) * KMH;
  const run = (s: MovementSession, n: number, keys: object): void => {
    for (let i = 0; i < n; i++) s.update(DT, { ...W, ...keys });
  };
  const start = (): MovementSession => {
    const s = session(HELIOS, 1, [], FAR);
    run(s, 150, {});
    return s;
  };

  it('Space during the burst: the jump keeps the burst running, both take fuel', () => {
    const s = start();
    run(s, 50, { dash: true });
    const { burst, jetpack, fuel } = s.robot;
    const before = fuel.value;
    run(s, 1, { dash: true, jump: true });
    expect(jetpack!.state).toBe('jump');
    expect(burst!.isActive).toBe(true);
    expect(before - fuel.value).toBeCloseTo(3 + 4 / 60, 3);
    run(s, 50, { dash: true, jump: true });
    expect(jetpack!.state).toBe('fly');
    expect(burst!.isActive).toBe(true);
    const flying = fuel.value;
    run(s, 30, { dash: true, jump: true });
    expect(flying - fuel.value).toBeCloseTo((4 + 2) / 2, 3);
    // Above the burst's air limit (136.3) only the falling braking slows it.
    expect(horizontal(s)).toBeGreaterThan(160);
  });

  it('one ending leaves the other its fuel regeneration blocker', () => {
    const s = start();
    run(s, 20, { dash: true });
    run(s, 60, { dash: true, jump: true });
    const { burst, jetpack, fuel } = s.robot;
    run(s, 1, { jump: true });
    expect(burst!.isActive).toBe(false);
    expect(jetpack!.state).toBe('fly');
    expect(fuel.regenBlockers.active).toBe(true);
    run(s, 1, {});
    expect(jetpack!.state).toBe('inactive');
    expect(fuel.regenBlockers.active).toBe(false);
  });

  it('Shift in the air: the burst starts, and speeds up to twice the air limit', () => {
    const s = start();
    run(s, 80, { jump: true });
    expect(s.movement.isFalling()).toBe(true);
    expect(horizontal(s)).toBeLessThan(76);
    run(s, 1, { jump: true, dash: true });
    expect(s.robot.burst!.isActive).toBe(true);
    run(s, 40, { jump: true, dash: true });
    expect(s.movement.isFalling()).toBe(true);
    expect(horizontal(s)).toBeCloseTo(136.3, 1);
  });
});
