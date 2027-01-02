/**
 * The ram bot prototype's momentum hold: the best speed of the last moments
 * counts for the damage, and a glancing wall gives back part of the speed it
 * took. Invented rules.
 */
import { addScaled, dot, safeNormal2D, size2D, type Vec3 } from '../math/vec';

/** The highest speed of a sliding window of simulated time. */
export class SpeedHold {
  private samples: { time: number; speed: number }[] = [];

  add(time: number, speed: number): void {
    this.samples.push({ time, speed });
  }

  /** The best of the last `seconds` (0: none sampled). */
  best(time: number, seconds: number): number {
    this.samples = this.samples.filter((s) => s.time >= time - seconds - 1e-9);
    return this.samples.reduce((most, s) => Math.max(most, s.speed), 0);
  }

  clear(): void {
    this.samples = [];
  }
}

/** A contact is glancing when it turns the robot by at most this: 60
 * degrees. More is a head-on stop, which gives nothing back. */
const GLANCING_COS = 0.5;

/** The velocity after a glancing wall contact: `share` of the horizontal
 * speed it took is given back along the direction the robot leaves in, never
 * above the speed it came with. */
export function refundWall(before: Vec3, after: Vec3, share: number): Vec3 {
  const came = size2D(before);
  const left = size2D(after);
  if (left >= came) return after;
  const out = safeNormal2D(after);
  if (dot(safeNormal2D(before), out) < GLANCING_COS) return after;
  return addScaled(after, out, Math.min(1, share) * (came - left));
}
