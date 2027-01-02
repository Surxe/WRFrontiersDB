/**
 * When two upright capsules first touch while both move in a straight line
 * over a frame: what keeps a fast robot from passing through an enemy
 * between two frames (the ram bot prototype).
 */
import type { Capsule } from '../collision/world';
import { addScaled, sub, vec, type Vec3 } from '../math/vec';

export interface Path {
  from: Vec3;
  to: Vec3;
}

/** The reach of two capsules from centre to centre: another capsule, as
 * its radius and the half length of its axis. */
const reach = (a: Capsule, b: Capsule) => ({
  radius: a.radius + b.radius,
  axis:
    Math.max(0, a.halfHeight - a.radius) + Math.max(0, b.halfHeight - b.radius),
});

/** How deep two capsules overlap, cm; negative: the gap between them. */
export function overlapDepth(
  a: Vec3,
  shapeA: Capsule,
  b: Vec3,
  shapeB: Capsule
): number {
  const { radius, axis } = reach(shapeA, shapeB);
  const d = sub(b, a);
  const dz = Math.max(0, Math.abs(d.z) - axis);
  return radius - Math.hypot(d.x, d.y, dz);
}

/** The smaller root of |p + v t| = radius in the plane or in space. */
function entry(pp: number, pv: number, vv: number, rr: number): number | null {
  const c = pp - rr;
  if (vv < 1e-12) return null;
  const disc = pv * pv - vv * c;
  if (disc < 0) return null;
  const t = (-pv - Math.sqrt(disc)) / vv;
  return t >= 0 && t <= 1 ? t : null;
}

/** The share of the frame (0 to 1) at which they first touch; 0 when they
 * start touching, null when they never do. */
export function firstContact(
  a: Path,
  shapeA: Capsule,
  b: Path,
  shapeB: Capsule
): number | null {
  if (overlapDepth(a.from, shapeA, b.from, shapeB) >= 0) return 0;
  const { radius, axis } = reach(shapeA, shapeB);
  const p = sub(b.from, a.from);
  const v = sub(sub(b.to, a.to), p);
  const times: number[] = [];
  // The side of the combined capsule, then its two round ends.
  const side = entry(
    p.x * p.x + p.y * p.y,
    p.x * v.x + p.y * v.y,
    v.x * v.x + v.y * v.y,
    radius * radius
  );
  if (side !== null && Math.abs(p.z + v.z * side) <= axis) times.push(side);
  for (const end of [axis, -axis]) {
    const z = p.z - end;
    const t = entry(
      p.x * p.x + p.y * p.y + z * z,
      p.x * v.x + p.y * v.y + z * v.z,
      v.x * v.x + v.y * v.y + v.z * v.z,
      radius * radius
    );
    if (t !== null) times.push(t);
  }
  return times.length > 0 ? Math.min(...times) : null;
}

/** Where on a path, at a share of the frame. */
export const along = (path: Path, t: number): Vec3 =>
  addScaled(path.from, sub(path.to, path.from), t);

/** Where `a`'s front meets `b`'s drawn body, which is slimmer than its
 * capsule, at the height both share. */
export function contactPoint(
  a: Vec3,
  shapeA: Capsule,
  b: Vec3,
  shapeB: Capsule
): Vec3 {
  const apart = Math.hypot(b.x - a.x, b.y - a.y);
  const k = apart > 0 ? Math.max(0, 1 - (shapeB.radius * 0.5) / apart) : 0;
  const low = Math.max(a.z - shapeA.halfHeight, b.z - shapeB.halfHeight);
  const high = Math.min(a.z + shapeA.halfHeight, b.z + shapeB.halfHeight);
  return vec(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, (low + high) / 2);
}
