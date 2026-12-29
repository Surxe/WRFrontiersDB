/**
 * The velocity's component across a direction, weighted per world axis
 * (`0x145580290`, disassembly-checked 2026-11-22): the dash's lateral force
 * and Pneumatic Vault's lateral drag. The ground's sideways friction
 * (ground_velocity.ts `applyFriction`) is the same kernel with its own
 * weights.
 *
 * `w` is `weights x dt` turned to `direction`'s yaw, its horizontal length
 * clamped to 1; the result is `|w_i| k w_i`, with `k` the share of
 * `velocity - |velocity| direction` along `w`. A clamped `w` makes it a
 * loss per update, not per second.
 */
import { f32, UP, vec, ZERO, type Vec3 } from '../math/vec';
import { rotateAngleAxis, vectorRotation } from '../math/ue_rotation';

export function lateralDrag(
  dt: number,
  direction: Vec3,
  weights: { x: number; y: number },
  velocity: Vec3
): Vec3 {
  const w0 = vec(dt * weights.x, dt * weights.y, 0);
  if (!(Math.abs(w0.x) > 1e-4 || Math.abs(w0.y) > 1e-4)) return ZERO;
  const turned = rotateAngleAxis(w0, vectorRotation(direction).yaw, UP);
  const len = Math.sqrt(turned.y * turned.y + turned.x * turned.x);
  let nx = 0;
  let ny = 0;
  if (len > f32(1e-8)) {
    const inv = 1 / len;
    nx = turned.x * inv;
    ny = turned.y * inv;
  }
  let m = len;
  if (1 <= m) m = 1;
  if (m <= 0) m = 0;
  const wx = nx * m;
  const wy = ny * m;
  const wz = turned.z;
  const v = velocity;
  const speed = f32(Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z));
  const k =
    ((v.y - speed * direction.y) * wy +
      (v.x - speed * direction.x) * wx +
      (v.z - speed * direction.z) * wz) /
    (wy * wy + wx * wx + wz * wz);
  return vec(
    Math.abs(wx) * k * wx,
    Math.abs(wy) * k * wy,
    Math.abs(wz) * k * wz
  );
}
