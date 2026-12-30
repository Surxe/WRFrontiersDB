/**
 * Loki coasting into a wall on the Firing Range (2026-12-29): W let go just
 * before the contact (nine takes) or held through it (two). They test that a
 * step-up keeps the velocity (rules/move_along_floor.ts): coasting, nearly
 * every update at the wall is a step-up, and the robot slides on with only
 * its normal braking.
 *
 * Analysis: findings/coast-wall-linux-2026-12-29.md; the takes:
 * findings/coast-wall-windows-2026-12-29.md. Recordings (D31):
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-29/<take>.mp4
 *
 * Per take (reference/coast/coast-wall-2026-12-29.json), video frames:
 * - heading from the wall's normal and pitch: the frames' lines
 *   (fr_w1_heading.py);
 * - wUp: the overlay's first dark frame;
 * - start (x, y) at frame `first`, at top speed: along the path from the
 *   range readout, along the wall from its far edge on screen in the last
 *   frame. No speed readout is used.
 *
 * StepUp gives up when the contact is at the very top of the capsule's core.
 * On this wall that happens only for contacts at y below about -250 (Chaos's
 * point on a parallel contact), and which frames it takes depends on
 * fractions of a centimetre of the start. Such a frame slides, turns the
 * velocity along the wall and loses more speed. C60-coast 1 and 6 are the
 * only takes there (`phaseSensitive`): they are compared with the spread of
 * the starts their placement allows, not with one run. Only 6 needs the
 * extra loss; 1 reads the same with every step-up succeeding.
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { vec } from '../../src/scripts/movement/math/vec';
import {
  type ExactTake,
  readoutError,
  replay,
  type ReplayResult,
} from './support/exact_replay';
import { firingRangeStart } from './support/map_world';

interface CoastTake {
  take: string;
  heading: number;
  pitch: number;
  first: number;
  frames: number;
  wUp: number;
  contact: number;
  start: [number, number];
  phaseSensitive?: boolean;
  readout: [number, number][];
}

const TAKES = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, 'reference', 'coast', 'coast-wall-2026-12-29.json'),
    'utf-8'
  )
) as CoastTake[];

const LOKI = {
  chassisId: 'BP_Module_Loki_Chassis.0',
  torsoId: 'BP_Module_Loki_Torso.0',
};
/** Loki 13's top speed, cm/s. */
const TOP_SPEED = 3222;
/** The wall's far end (UE y) in the collision export, and the capsule
 * centre's x against its face (face -41902.94, radius 600). */
const WALL_END = 4659.24;
const AT_WALL = -41303;

const { world } = firingRangeStart();

interface Run {
  result: ReplayResult;
  x: number[];
  y: number[];
}

const cache = new Map<string, Run>();
/** `along`: the start moved back along the path, in frames of top speed;
 * `up`: along the wall, cm. */
function run(t: CoastTake, along = 0, up = 0): Run {
  const key = `${t.take} ${along} ${up}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const yaw = 180 - t.heading;
  const a = (yaw * Math.PI) / 180;
  const take: ExactTake = {
    take: t.take,
    counter0: 0,
    sync: { D: 0, K: 0, rms_yaw: 0, rms_pitch: 0 },
    view: Array.from({ length: t.frames - t.first }, () => [t.pitch, 90 - yaw]),
    keys: { W: [[-10, t.wUp - 1 - t.first]] },
    readout: [],
    range: [],
    dashes: [],
  };
  const x: number[] = [];
  const y: number[] = [];
  const result = replay(take, {
    robot: LOKI,
    targets: [],
    start: {
      world,
      spawn: vec(
        t.start[0] - (Math.cos(a) * along * TOP_SPEED) / 60,
        t.start[1] - (Math.sin(a) * along * TOP_SPEED) / 60 + up,
        7560
      ),
      yaw,
      mapId: 'FiringRange',
      velocity: vec(Math.cos(a) * TOP_SPEED, Math.sin(a) * TOP_SPEED, 0),
    },
    onFrame: (_, s) => {
      x.push(s.movement.location.x);
      y.push(s.movement.location.y);
    },
  });
  const out = { result, x, y };
  cache.set(key, out);
  return out;
}

/** Signed readout errors from just before the contact to the stop. */
const errors = (t: CoastTake, r: Run) =>
  t.readout
    .filter(([f]) => f >= t.contact - 12)
    .map(([f, v]) => readoutError(r.result.moved, f - t.first, v));

describe.each(TAKES.filter((t) => !t.phaseSensitive))('$take', (t) => {
  it('reads the game speed from before the wall to the stop (rms < 0.5, worst < 1.5 km/h)', () => {
    const e = errors(t, run(t));
    expect(e.length).toBeGreaterThan(30);
    expect(Math.sqrt(e.reduce((s, x) => s + x * x, 0) / e.length)).toBeLessThan(
      0.5
    );
    expect(Math.max(...e.map(Math.abs))).toBeLessThan(1.5);
  });
});

describe.each(TAKES.filter((t) => t.phaseSensitive))('$take', (t) => {
  const PHASES = Array.from({ length: 13 }, (_, i) => (i - 6) / 4);

  it('reads inside the spread of the starts its placement allows (1.5 km/h)', () => {
    const e = PHASES.map((p) => errors(t, run(t, p)));
    for (let i = 0; i < e[0].length; i++) {
      const at = e.map((x) => x[i]);
      // Not above every run, nor below every run.
      expect(Math.min(...at)).toBeLessThan(1.5);
      expect(Math.max(...at)).toBeGreaterThan(-1.5);
    }
  }, 30000);

  it.runIf(t.take === 'C60-coast-Loki-13-6')(
    'loses more than it would where every step-up succeeds',
    () => {
      // 15 m further along the wall: one curve, whatever the phase, and the
      // take falls below it.
      const e = PHASES.map((p) => errors(t, run(t, p, 1500)));
      const lowest = e.map((x) => Math.min(...x));
      expect(Math.max(...lowest)).toBeLessThan(-3);
    },
    30000
  );
});

describe.each(TAKES)('$take', (t) => {
  it('meets the wall and stays on it', () => {
    const { x, y } = run(t);
    expect(Math.abs(x[t.contact + 2 - t.first] - AT_WALL)).toBeLessThan(2);
    // C39-held's centre passes the wall's end by under a metre in its last
    // half second; the capsule (6 m) still touches the edge.
    const last = y[y.length - 1];
    if (t.take === 'C39-held-Loki-13-1') {
      expect(last).toBeGreaterThan(WALL_END);
      expect(last).toBeLessThan(WALL_END + 150);
    } else expect(last).toBeLessThan(WALL_END);
  });
});
