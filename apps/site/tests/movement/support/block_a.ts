/**
 * Block A's takes (findings/quad-monowheel-linux-2026-12-15.md, Kumo 13 and
 * Decker) as replays: each take's own keys and view drive a session, and
 * its HUD readouts are compared with the simulated ones. The game acts
 * KEY_LAG frames after the key overlay; a readout is a 6-frame
 * sample-and-hold (`readoutError`).
 *
 * reference/ground/block_a.json is made by
 * findings/tools/py/fr_ground_fixture.py from the takes' CSVs;
 * crest_fps.json (Helios over a crest at 60 and 120 fps, crest_fps.ts) by
 * findings/tools/py/fr_crest_fixture.py.
 */
import fs from 'fs';
import path from 'path';
import { ExactCollisionWorld } from '../../../src/scripts/movement/collision/exact/world';
import {
  emptyColliderSet,
  type HullCollider,
} from '../../../src/scripts/movement/collision/exact/colliders';
import { NO_INPUT } from '../../../src/scripts/movement/input/input_state';
import { size, type Vec3 } from '../../../src/scripts/movement/math/vec';
import type { MovementSession } from '../../../src/scripts/movement/session';
import { driveSession } from './drive_session';
import { KEY_LAG, READOUT_REFRESH_FRAMES, readoutError } from './exact_replay';
import { box } from './rules_fixture';

export const DT = 1 / 60;
export const KMH = 0.036;
/** Half the fixture floor's side, cm. */
export const HALF = 2e5;

type Span = [number, number];
type Keys = 'w' | 's' | 'a' | 'd' | 'shift' | 'space';
export interface Take extends Partial<Record<Keys, Span[]>> {
  chassis: string;
  level: number;
  frames: number;
  /** The game's frame rate, a multiple of the video's 60 (default 60). */
  hz?: number;
  /** [frame, km/h]. */
  readout: [number, number][];
  /** [frame, degrees], tracked off the floor grid. */
  yaw?: [number, number][];
  /** [frame, %]: each new fuel percentage's first reading (every 3rd
   * frame is read). */
  fuel?: [number, number][];
  /** [frame, yaw, pitch] from the raw mouse log, from the take's start. */
  view?: [number, number, number][];
  /** [frame, m]: the reticle's range. */
  range?: [number, number][];
}
const takes = (file: string): Record<string, Take> =>
  (
    JSON.parse(
      fs.readFileSync(
        path.join(__dirname, '..', 'reference', 'ground', file),
        'utf-8'
      )
    ) as { takes: Record<string, Take> }
  ).takes;
export const TAKES = { ...takes('block_a.json'), ...takes('crest_fps.json') };

const held = (spans: Span[] | undefined, f: number): boolean =>
  (spans ?? []).some(([a, b]) => f >= a && f <= b);

/** The view the take gives at frame f (0 before its first entry). */
function viewAt(t: Take, f: number): { yaw: number; pitch: number } {
  let yaw = 0;
  let pitch = 0;
  for (const [g, v] of t.yaw ?? []) if (g <= f) yaw = v;
  for (const [g, y, p] of t.view ?? []) if (g <= f) [yaw, pitch] = [y, p];
  return { yaw, pitch };
}

/** A real map's collision, with the yaw its spawn faces. */
export interface TakeMap {
  world: ExactCollisionWorld;
  yaw: number;
}

export function session(
  chassis: string,
  level: number | null,
  ground: HullCollider[] | TakeMap,
  spawn: Vec3,
  view: { yaw: number; pitch: number } = { yaw: 0, pitch: 0 }
): MovementSession {
  let world: ExactCollisionWorld;
  if (Array.isArray(ground)) {
    const set = emptyColliderSet();
    set.hulls.push(box([-HALF, -HALF, -1000], [HALF, HALF, 0]), ...ground);
    world = new ExactCollisionWorld(set);
  } else world = ground.world;
  const s = driveSession({
    world,
    chassisId: chassis,
    level,
    spawn,
    spawnYaw: view.yaw,
    mapId: 'FiringRange',
    repulsorLevel: false,
    meshPose: false,
  });
  const still = { ...NO_INPUT, viewYaw: view.yaw, viewPitch: view.pitch };
  for (let i = 0; i < 60; i++) s.update(DT, still);
  return s;
}

export interface Replay {
  /** The 3D speed (km/h) after each update; video frame f is index
   * `lead + f` at 60 updates a second, `at(r, f)` at any rate. */
  kmh: number[];
  /** What the HUD shows (km/h), indexed the same: the distance each update
   * moved over its time (session.ts `realVelocity`). */
  moved: number[];
  /** The fuel percentage and the aimed point's distance from the capsule
   * (m), indexed the same. */
  fuel: number[];
  range: number[];
  /** The capsule's centre, indexed the same. */
  locations: Vec3[];
  /** Falling after the update, indexed the same. */
  airborne: boolean[];
  lead: number;
  /** Updates per video frame. */
  n: number;
  /** Updates spent falling (clip frames only). */
  falling: number;
  session: MovementSession;
}

/**
 * Replay a take's keys and view (turned by `yaw0`, from pitch `pitch0`) on
 * `ground` from `spawn`; `lead` frames of W first when the clip starts with
 * it held.
 */
export function replay(
  name: string,
  ground: HullCollider[] | TakeMap,
  spawn: Vec3,
  {
    lead = 0,
    yaw0 = Array.isArray(ground) ? 0 : ground.yaw,
    pitch0 = 0,
    until,
    fuel0,
    refuel,
    jumped = false,
    perch,
    hz,
  }: {
    lead?: number;
    yaw0?: number;
    pitch0?: number;
    until?: number;
    /** The fuel the clip starts with, % (default full). */
    fuel0?: number;
    /** The fuel gear's supply: units a second, up to video frame `until`
     * (measured off the take's fuel bar; the gear is not ported). */
    refuel?: { perSecond: number; until: number };
    /** The robot has used its Jump Jet (Bounce Drive) before the clip: the
     * Jump's exit left the gravity scale at 1 (findings step 5). */
    jumped?: boolean;
    /** A perch radius other than the movement type's, cm (what-if). */
    perch?: number;
    /** A frame rate other than the take's (what-if). */
    hz?: number;
  } = {}
): Replay {
  const t = TAKES[name];
  const map = !Array.isArray(ground);
  const s = session(
    `BP_Module_${t.chassis}_Chassis.0`,
    t.level,
    ground,
    spawn,
    // On the fixtures the robot starts facing +X whatever the view.
    { yaw: map ? yaw0 : 0, pitch: pitch0 }
  );
  if (fuel0 !== undefined)
    s.robot.fuel.value = (s.robot.fuel.maxValue * fuel0) / 100;
  if (perch !== undefined) s.movement.params.perchRadiusThreshold = perch;
  if (jumped) s.movement.params.gravityScale = 1;
  const n = (hz ?? t.hz ?? 60) / 60;
  const out: Replay = {
    kmh: [],
    moved: [],
    fuel: [],
    range: [],
    locations: [],
    airborne: [],
    lead,
    n,
    falling: 0,
    session: s,
  };
  for (let u = -lead * n; u < (until ?? t.frames) * n; u++) {
    const f = u / n;
    const k = f - KEY_LAG;
    const down = (key: Keys): number => (held(t[key], k) ? 1 : 0);
    const w = (k < 0 && held(t.w, 0)) || held(t.w, k);
    const view = viewAt(t, Math.max(0, k));
    s.update(DT / n, {
      ...NO_INPUT,
      forward: (w ? 1 : 0) - down('s'),
      right: down('d') - down('a'),
      jump: held(t.space, k),
      dash: held(t.shift, k),
      viewYaw: yaw0 + view.yaw,
      viewPitch: Math.max(-89, pitch0 + view.pitch),
    });
    if (refuel && f >= 0 && f < refuel.until)
      s.robot.fuel.add((refuel.perSecond * DT) / n);
    if (f >= 0 && s.movement.isFalling()) out.falling++;
    const v = s.movement.velocity;
    const l = s.movement.location;
    out.locations.push(l);
    out.airborne.push(s.movement.isFalling());
    const aim = s.lastAim?.point ?? l;
    const fuel = s.robot.fuel;
    out.kmh.push(Math.hypot(v.x, v.y, v.z) * KMH);
    out.moved.push(size(s.realVelocity) * KMH);
    out.fuel.push((100 * fuel.value) / fuel.maxValue);
    out.range.push(Math.hypot(aim.x - l.x, aim.y - l.y, aim.z - l.z) / 100);
  }
  return out;
}

/** The index of video frame f's last update. */
export const at = (r: Replay, f: number): number =>
  Math.round((r.lead + f + 1) * r.n) - 1;

/** Each speed readout's distance outside what the readout could show (0
 * inside), over clip frames [from, to]. */
export function errors(
  name: string,
  r: Replay,
  from = 0,
  to = Infinity,
  series: 'kmh' | 'moved' = 'moved'
): number[] {
  return TAKES[name].readout
    .filter(([f]) => f >= from && f <= to && at(r, f) < r[series].length)
    .map(([f, v]) =>
      readoutError(r[series], at(r, f), v, READOUT_REFRESH_FRAMES * r.n)
    );
}

export const worst = (e: number[]): number => Math.max(0, ...e.map(Math.abs));

/** The HUD's whole-number readout and its sampling jitter, as
 * rules/firing_range.ts READOUT_KMH. */
export const READOUT_KMH = 2;
