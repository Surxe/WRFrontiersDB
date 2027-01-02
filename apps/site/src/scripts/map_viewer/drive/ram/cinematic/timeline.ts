/**
 * What the cinematic knows of a recorded run before it plays: its events
 * and where everything was at any time. Plain values from the recording, no
 * drawing.
 */
import {
  addScaled,
  lerp,
  safeNormal2D,
  size,
  sub,
  UP,
  vec,
  ZERO,
  type Vec3,
} from '../../../../movement/math/vec';
import { fixupDeltaSeconds } from '../../../../movement/engine/world_tick';
import type { RamRun } from '../../../../movement/ram/ram_recording';
import type { RunEvents } from './shot_list';

export interface TimedHit {
  /** Simulated time, s. */
  time: number;
  /** Index of the dummy. */
  enemy: number;
  killed: boolean;
  point: Vec3;
  speed: number;
}

export interface Timeline extends RunEvents {
  hits: TimedHit[];
  /** How many dummies. */
  enemies: number;
  /** The capsule's centre, and its velocity. */
  robotAt(time: number): Vec3;
  velocityAt(time: number): Vec3;
  /** Its level direction of travel, smoothed. */
  headingAt(time: number): Vec3;
  enemyAt(enemy: number, time: number): Vec3;
  aliveAt(enemy: number, time: number): boolean;
}

/** The heading is the way covered from this long before to after, s. */
const HEADING_SECONDS = 0.3;
/** A Repulsor push changes the speed by more than this in a frame, and a
 * launch is a takeoff faster than that, cm/s. */
const BLAST = 4000;
const LAUNCH_SPEED = 6000;

export function readTimeline(run: RamRun): Timeline {
  const { frames } = run;
  const { states, hits, setup } = run.ram;
  const times: number[] = [];
  let t = 0;
  for (const { dt } of frames) {
    if (dt > 0) t += fixupDeltaSeconds(dt);
    times.push(t);
  }
  const duration = t;

  const casts: number[] = [];
  const blasts: number[] = [];
  const launches: { time: number; airborne: number }[] = [];
  let takeoff: number | null = null;
  const land = (time: number): void => {
    if (takeoff !== null)
      launches.push({ time: takeoff, airborne: time - takeoff });
    takeoff = null;
  };
  for (let i = 1; i < frames.length; i++) {
    const before = frames[i - 1].state;
    const now = frames[i].state;
    if (states[i].ability === 'active' && states[i - 1].ability !== 'active')
      casts.push(times[i]);
    const jolt = size(sub(now.velocity, before.velocity));
    const pressed = frames
      .slice(Math.max(0, i - 6), i + 1)
      .some((f) => f.input.repulsor);
    if (jolt > BLAST && pressed) blasts.push(times[i]);
    if (now.mode === 'falling' && before.mode !== 'falling') {
      if (size(now.velocity) > LAUNCH_SPEED) takeoff = times[i];
    } else if (now.mode !== 'falling') land(times[i]);
  }
  land(duration);

  /** The first frame at or after `time`. */
  const frameAt = (time: number): number => {
    let low = 0;
    let high = times.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (times[mid] < time) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  /** The value at `time` between the frames around it. */
  const sample = (time: number, read: (frame: number) => Vec3): Vec3 => {
    const low = frameAt(time);
    const before = Math.max(0, low - 1);
    const span = times[low] - times[before];
    const k =
      span > 0 ? Math.min(1, Math.max(0, (time - times[before]) / span)) : 1;
    return lerp(read(before), read(low), k);
  };
  const robotAt = (time: number): Vec3 =>
    sample(time, (i) => frames[i].state.location);
  const spawnYaw = (run.setup.spawn.yaw * Math.PI) / 180;
  const ahead = vec(Math.cos(spawnYaw), Math.sin(spawnYaw), 0);
  return {
    duration,
    casts,
    blasts,
    launches,
    enemies: setup.dummies.length,
    hits: hits.map(({ frame, enemy, killed, point, speed }) => ({
      time: times[frame],
      enemy,
      killed,
      point,
      speed,
    })),
    robotAt,
    velocityAt: (time) => sample(time, (i) => frames[i].state.velocity),
    headingAt(time) {
      const way = safeNormal2D(
        sub(robotAt(time + HEADING_SECONDS), robotAt(time - HEADING_SECONDS)),
        100
      );
      return way === ZERO ? ahead : way;
    },
    aliveAt: (enemy, time) => states[frameAt(time)].enemies[enemy].hp > 0,
    enemyAt: (enemy, time) =>
      sample(time, (i) => states[i].enemies[enemy].location),
  };
}

/** To the right of a level direction. */
export const rightOf = (way: Vec3): Vec3 => vec(-way.y, way.x, 0);

/** `at` moved ahead, to the right and up, cm. */
export const offset = (
  at: Vec3,
  way: Vec3,
  forward: number,
  right: number,
  up: number
): Vec3 =>
  addScaled(
    addScaled(addScaled(at, way, forward), rightOf(way), right),
    UP,
    up
  );
