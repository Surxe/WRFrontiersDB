/**
 * Kumo with W held through a camera flick, against three takes
 * (findings/w-fast-retake-linux-2026-12-30.md). The body trails the view
 * until they are 45 degrees apart; then another side leads and the body
 * ends 90 degrees behind the view (take 1) or, after a second change, 180
 * (takes 2 and 3).
 *
 * Recordings (D31): file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/<take>.mp4
 *
 * Per take (reference/ground/w-fast-2026-12-30.json), one entry per game
 * frame in `frames` (its video frame) and `yaw`:
 * - yaw: the view in the world, degrees. Takes 2 and 3 from the mouse log;
 *   take 1, which has none, from the floor's lines;
 * - w: the overlay's first lit and first dark frame, as game frames;
 * - changes: the video frames each side change falls between, and behind:
 *   how far the body ends behind the view, both by eye;
 * - hud: [video frame, km/h] where the readout was legible.
 *
 * The view must be the one in the world, not one turned by a quarter or a
 * half: the friction is weighted per world axis, and the stock
 * QuaternionSpringInterp kicks the body where its yaw passes 180 degrees
 * (it negates Target but not PrevTarget). Take 1 needs that kick: without
 * it, or facing the other way, its body changes side twice.
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { emptyColliderSet } from '../../src/scripts/movement/collision/exact/colliders';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import {
  normalizeAxisDeg,
  quatRotator,
} from '../../src/scripts/movement/math/quat';
import { size2D, vec } from '../../src/scripts/movement/math/vec';
import { driveSession } from './support/drive_session';
import { FLOOR } from './support/rules_fixture';

interface FlickTake {
  take: string;
  w: [number, number];
  changes: [number, number][];
  behind: number;
  hud: [number, number][];
  frames: number[];
  yaw: number[];
}

const TAKES = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, 'reference', 'ground', 'w-fast-2026-12-30.json'),
    'utf-8'
  )
) as FlickTake[];

/** The overlay lights about this many frames before the game acts. */
const OVERLAY_LEAD = 2;
/** The readout holds a speed for 6 frames; one more for the frame's sync. */
const HUD_AGE = 7;

interface Run {
  /** Video frames at which another side took the lead. */
  changes: number[];
  /** How far the body ends from the view, degrees. */
  behind: number;
  /** km/h per video frame. */
  speed: Map<number, number>;
}

function replay({ yaw, frames, w }: FlickTake): Run {
  const s = driveSession({
    world: new ExactCollisionWorld({ ...emptyColliderSet(), hulls: [FLOOR] }),
    chassisId: 'BP_Module_Kumo_Chassis.0',
    level: 13,
    spawn: vec(0, 0, 705),
    spawnYaw: yaw[0],
    repulsorLevel: false,
  });
  const lead = (): number => {
    const d = s.robot.meshPose!.fourLegs!.direction!;
    return (Math.atan2(d.y, d.x) * 180) / Math.PI;
  };
  for (let i = 0; i < 120; i++)
    s.update(1 / 60, { ...NO_INPUT, viewYaw: yaw[0] });
  const changes: number[] = [];
  const speed = new Map<number, number>();
  yaw.forEach((viewYaw, i) => {
    const before = lead();
    const held = i >= w[0] + OVERLAY_LEAD && i < w[1] + OVERLAY_LEAD;
    s.update(1 / 60, { ...NO_INPUT, viewYaw, forward: held ? 1 : 0 });
    // The leading side turns with the body by a few degrees at most; a
    // change jumps by 90.
    if (Math.abs(normalizeAxisDeg(lead() - before)) > 20)
      changes.push(frames[i]);
    speed.set(frames[i], size2D(s.realVelocity) * 0.036);
  });
  const body = quatRotator(s.robot.meshPose!.pose.rotation).yaw;
  const behind = Math.abs(normalizeAxisDeg(yaw[yaw.length - 1] - body));
  return { changes, behind, speed };
}

describe.each(TAKES)('W held through a flick, $take', (take) => {
  const run = replay(take);

  it('the body changes side when it did in the game', () => {
    expect(run.changes).toHaveLength(take.changes.length);
    take.changes.forEach(([from, to], i) => {
      expect(run.changes[i]).toBeGreaterThanOrEqual(from);
      expect(run.changes[i]).toBeLessThanOrEqual(to);
    });
  });

  it('the body ends as far behind the view', () => {
    expect(Math.abs(run.behind - take.behind)).toBeLessThan(15);
  });

  it('the speed matches every legible readout', () => {
    for (const [frame, kmh] of take.hud) {
      const held: number[] = [];
      for (let f = frame - HUD_AGE; f <= frame; f++) {
        const v = run.speed.get(f);
        if (v !== undefined) held.push(v);
      }
      expect(kmh, `frame ${frame}`).toBeGreaterThan(Math.min(...held) - 1);
      expect(kmh, `frame ${frame}`).toBeLessThan(Math.max(...held) + 1);
    }
  });
});
