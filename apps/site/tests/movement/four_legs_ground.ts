/**
 * Four-legged ground movement (4L-1) against block A's takes
 * (findings/quad-monowheel-linux-2026-12-15.md section 4 block A, sections
 * 5 and 6; findings/4l-1-tuning-ground-2026-12-16.md). Kumo 13 on
 * `DA_MovementType_FourLegs.6`, Decker (Kernel 1) on the two-legged tuning
 * its data names. Nothing here is tuned to the takes (D35): each take's
 * own keys and view yaw drive the session, and every HUD speed readout
 * the OCR kept is compared with `readoutError` (the 6-frame
 * sample-and-hold), KEY_LAG (2) frames after the key overlay.
 *
 * Fitted per take, and only what the take does not record: how long W was
 * held before a clip that starts with it held (`lead`), and the distance
 * to the wall, the ramp or the edge (the robot's start on the fixture).
 *
 * Recordings (D31): file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-14-quad/Q1-flat-Kumo-13-1.mp4
 * and the other Q1 to Q7 takes in that folder. Their keys, readouts and
 * view yaw: reference/ground/block_a.json, made by
 * findings/tools/py/fr_ground_fixture.py from the takes' CSVs.
 */
import { describe, expect, it } from 'vitest';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import { vec } from '../../src/scripts/movement/math/vec';
import type { HullCollider } from '../../src/scripts/movement/collision/exact/colliders';
import { KEY_LAG, readoutError } from './support/exact_replay';
import { firingRangeStart, hasCollisionExport } from './support/map_world';
import { box, ramp } from './support/rules_fixture';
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

const KUMO = 'BP_Module_Kumo_Chassis.0';
const KERNEL = 'BP_Module_Kernel_Chassis.0';

const FAR = vec(-90000, 0, 700.5);

/** A wall whose face is the plane x = 0, its normal -X: a view yaw of `a`
 * runs into it `a` degrees from the normal. */
const WALL = box([0, -H, -1000], [1000, H, 1e5]);
/** G1's ledge (rules/firing_range.ts), 11065 cm, ending at x = 0. */
const LEDGE = 11065;
const ledge = box([-H, -H, 0], [0, H, LEDGE]);
const TAN35 = Math.tan((35 * Math.PI) / 180);
/** The 35-degree short-range ramp: up along +X from x = 0 to `l`, then a
 * flat top. */
const ramp35 = (l: number): HullCollider[] => [
  ramp(0, l, -5000, 5000, 0, l * TAN35, -10),
  box([l, -5000, -10], [l + 20000, 5000, l * TAN35]),
];

describe('the four-legged provider (empty curves)', () => {
  const props = () => session(KUMO, 13, [], FAR).movement.properties;

  it("evaluates the pitch curve the tiers keep as the constructor's, -2048 to 2048 over -90 to 90 degrees", () => {
    const p = props();
    expect(p.accelerationAtPitch(-35)).toBeCloseTo((-2048 * 35) / 90, 2);
    expect(p.accelerationAtPitch(35)).toBeCloseTo((2048 * 35) / 90, 2);
    expect(p.accelerationAtPitch(0)).toBe(0);
    expect(p.accelerationAtPitch(120)).toBe(2048);
  });

  it("has no wall-hit slowdown: MoveAlongFloor's default 1.0 for the empty map", () => {
    const p = props();
    expect(p.wallHitCurveKey()).toBeNull();
    for (const angle of [0, 30, 45, 60, 90])
      expect(p.wallHitMultiplier(angle)).toBe(1);
  });
});

describe('Kumo 13 on flat ground (Q1 to Q3)', () => {
  // Frames W was held before each clip, which starts with it held (the
  // record hotkey): fitted once over 0 to 14 by the worst readout error.
  it.each<[string, number, number]>([
    // Take, lead, worst error found (km/h).
    ['Q1-flat-Kumo-13-1', 4, 0],
    ['Q2-WthenS-Kumo-13-1', 4, 1],
    ['Q3-snap90-Kumo-13-1', 7, 0],
    ['Q3-snap45-Kumo-13-1', 2, 1.56],
  ])('%s: every readout within the readout', (name, lead, found) => {
    const r = replay(name, [], FAR, { lead });
    const e = errors(name, r);
    expect(e.length).toBeGreaterThan(90);
    expect(worst(e)).toBeLessThanOrEqual(Math.max(found + 0.05, 0.05));
    expect(worst(e)).toBeLessThanOrEqual(READOUT_KMH);
  });

  it('Q1: top speed 61.0 km/h, 1.2 s from rest, 0.7 s to stop', () => {
    const s = session(KUMO, 13, [], FAR);
    let reach = -1;
    for (let f = 1; f <= 120; f++) {
      s.update(DT, { ...NO_INPUT, forward: 1 });
      if (reach < 0 && s.movement.velocity.x * KMH >= 60.5) reach = f;
    }
    expect(s.movement.velocity.x * KMH).toBeCloseTo(61.0, 1);
    expect(reach / 60).toBeCloseTo(1.17, 1);
    let stop = -1;
    for (let f = 1; f <= 120 && stop < 0; f++) {
      s.update(DT, NO_INPUT);
      if (s.movement.velocity.x < 1) stop = f;
    }
    expect(stop / 60).toBeCloseTo(0.7, 1);
  });

  it('Q2: S at 61 km/h reverses without turning round (no forced turn on four legs)', () => {
    const name = 'Q2-WthenS-Kumo-13-1';
    // S is held over frames 256 to 517: at 510 the robot walks backwards
    // at 61, the body still facing +X.
    const r = replay(name, [], FAR, { lead: 4, until: 510 });
    const m = r.session.movement;
    expect(m.velocity.x * KMH).toBeCloseTo(-61.0, 1);
    expect(Math.abs(m.yaw)).toBeLessThan(1);
    expect(m.forcedTurn).toBeFalsy();
  });
});

describe('Kumo 13 along a wall (Q5): no wall curve, the slide alone', () => {
  it('Q5-wall45: 42.2 degrees from the normal, 61 to 38 over 2.6 s, every readout within 0.55 km/h', () => {
    // From frame 480, the wall phase (the start from rest is Q1's); the
    // distance to the wall (8480 cm) fitted once by the hit frame.
    const name = 'Q5-wall45-Kumo-13-1';
    const r = replay(name, [WALL], vec(-8480, 0, 700.5), { until: 750 });
    const e = errors(name, r, 480, 750);
    expect(e.length).toBeGreaterThan(80);
    expect(worst(e)).toBeLessThanOrEqual(0.55);
    // The take reads 38 from frame 693 on.
    expect(r.kmh[740]).toBeCloseTo(38.3, 1);
  });

  it('Q5-wall30: 32.6 degrees from the wall (57.4 from the normal) keeps 61, every readout within the readout', () => {
    // The track's yaw is against the floor grid; here the wall runs along
    // it (the frames: an oblique face, findings/4l-1-tuning-ground).
    const name = 'Q5-wall30-Kumo-13-1';
    const from = TAKES[name].w![0][0] + 10;
    const r = replay(name, [WALL], vec(-3900, 0, 700.5), {
      yaw0: 90,
      until: 650,
    });
    const e = errors(name, r, from, 650);
    expect(worst(e)).toBeLessThanOrEqual(1);
    expect(Math.min(...r.kmh.slice(200, 650))).toBeGreaterThan(60.5);
  });
});

describe('Kumo 13 on the 35-degree ramp (Q6)', () => {
  // Fitted once, in order: the lead on the flat start, the approach (5600
  // cm) on the first slowdown, the ramp's length (4100 cm along X) on the
  // climb; the descent is then the code's.
  const name = 'Q6-rampWS-Kumo-13-1';
  const run = () =>
    replay(name, ramp35(4100), vec(-5600, 0, 700.5), { lead: 4 });

  it('up: 61 on the flat, 58 near the top, every readout within the readout', () => {
    const r = run();
    expect(worst(errors(name, r, 0, 370))).toBeLessThanOrEqual(1);
  });

  it('down backwards: walking, never falling, at a flat 89.6 km/h (the pitch bonus), as the take reads 90', () => {
    const r = run();
    expect(r.falling).toBe(0);
    // 1694 + 2048 x 35 / 90 = 2490 cm/s.
    const plateau = r.kmh.slice(r.lead + 640, r.lead + 715);
    for (const k of plateau) expect(k).toBeCloseTo(89.6, 0);
    expect(worst(errors(name, r, 636, 870))).toBeLessThanOrEqual(1);
  });

  it('the descent onset is within the readout too', () => {
    expect(worst(errors(name, run(), 521, 636))).toBeLessThanOrEqual(
      READOUT_KMH
    );
  });

  it.runIf(hasCollisionExport)(
    'the crest on the real ramp: the HUD dips to 47 as the capsule rolls over the edge, within the readout',
    () => {
      // Only the approach is fitted (5700 cm), on the climb. The HUD shows
      // the distance moved, not the stored velocity, which stays near 57
      // (findings/mw-1-tuning-ground-2026-12-28.md section 2).
      const r = replay(
        name,
        { world: firingRangeStart().world, yaw: 0 },
        vec(-24895 - 5700, -8700, 6750 + 702),
        { lead: 4, until: 400 }
      );
      expect(worst(errors(name, r, 0, 400, 'moved'))).toBeLessThanOrEqual(0.5);
      expect(worst(errors(name, r, 372, 395))).toBeGreaterThan(5);
    }
  );
});

describe('Kumo 13 off the 110 m ledge (Q7): g 1680, gravity scale 1.2', () => {
  it.each<[string, number, number]>([
    // Take, distance to the edge (fitted once), worst error found.
    ['Q7-ledge-Kumo-13-1', 1634, 0.16],
    ['Q7-ledge-Kumo-13-2', 2650, 0.97],
    ['Q7-ledge-Kumo-13-3', 2058, 0.48],
  ])(
    '%s: every readout from the W press on, the fall included',
    (name, d, found) => {
      const r = replay(name, [ledge], vec(-d, 0, LEDGE + 700.5));
      const e = errors(name, r, TAKES[name].w![0][0]);
      expect(e.length).toBeGreaterThan(90);
      expect(worst(e)).toBeLessThanOrEqual(found + 0.05);
      expect(r.falling).toBeGreaterThan(180);
      expect(r.session.movement.params.gravityScale).toBeCloseTo(1.2, 6);
    }
  );

  it.each([
    [490, false],
    [510, true],
  ])(
    'a %i cm drop: falls %s (MaxStepHeight 500, as two legs)',
    (drop, falls) => {
      const s = session(
        KUMO,
        13,
        [box([-H, -H, 0], [0, H, drop])],
        vec(-2000, 0, drop + 700.5)
      );
      let fell = false;
      for (let f = 1; f <= 240; f++) {
        s.update(DT, { ...NO_INPUT, forward: 1 });
        if (s.movement.isFalling()) fell = true;
      }
      expect(s.movement.location.x).toBeGreaterThan(0);
      expect(fell).toBe(falls);
    }
  );
});

describe('Decker (Kernel 1): the two-legged tuning (section 5)', () => {
  it('Q1: 76 km/h; by eye 27, 53, 65, 76 at 0.35, 1.35, 2.35, 3.35 s after W', () => {
    const s = session(KERNEL, 1, [], FAR);
    const at: number[] = [];
    // The overlay shows W at frame 39; the clip's seconds 1 to 4.
    for (let f = 1; f <= 240; f++) {
      s.update(DT, { ...NO_INPUT, forward: f > KEY_LAG ? 1 : 0 });
      at.push(s.movement.velocity.x * KMH);
    }
    for (const [sec, v] of [
      [1, 27],
      [2, 53],
      [3, 65],
      [4, 76],
    ]) {
      const f = Math.round((sec - 39 / 60) * 60);
      // By eye from single frames: within the readout's 6-frame hold.
      expect(Math.abs(readoutError(at, f, v))).toBeLessThanOrEqual(READOUT_KMH);
    }
    expect(at[239]).toBeCloseTo(76.0, 1);
  });

  it('Q1: braking from 76 matches every readout after W is released', () => {
    const name = 'Q1-flat-Decker-1-1';
    const s = session(KERNEL, 1, [], FAR);
    for (let f = 0; f < 300; f++) s.update(DT, { ...NO_INPUT, forward: 1 });
    // W (with LShift's Vault in the middle: vault.ts) is held to 746.
    const release = TAKES[name].w![0][1] + 1;
    const kmh: number[] = [];
    for (let f = 0; f < 120; f++) {
      s.update(DT, { ...NO_INPUT, forward: f < KEY_LAG ? 1 : 0 });
      kmh.push(s.movement.velocity.x * KMH);
    }
    const e = TAKES[name].readout
      .filter(([f]) => f >= release && f < release + 110)
      .map(([f, v]) => readoutError(kmh, f - release, v));
    expect(e.length).toBeGreaterThan(20);
    expect(worst(e)).toBeLessThanOrEqual(READOUT_KMH);
  });

  it('Q6: down the 35-degree ramp forwards peaks at 86.5 km/h (2111 + 293), the take 87', () => {
    const top = 4100 * TAN35;
    const s = session(KERNEL, 1, ramp35(4100), vec(9000, 0, top + 700.5));
    let peak = 0;
    for (let f = 0; f < 600; f++) {
      s.update(DT, { ...NO_INPUT, forward: 1, viewYaw: 180 });
      const v = s.movement.velocity;
      peak = Math.max(peak, Math.hypot(v.x, v.y, v.z) * KMH);
      expect(s.movement.isFalling()).toBe(false);
    }
    expect(peak).toBeCloseTo(86.5, 0);
    expect(Math.abs(peak - 87)).toBeLessThanOrEqual(1);
  });
});
