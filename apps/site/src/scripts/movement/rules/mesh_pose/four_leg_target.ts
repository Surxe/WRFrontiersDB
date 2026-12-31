/**
 * The mesh spring-damper's target on four legs (`0x145580570`, chassis type
 * 1, `0x145580cd8`..`0x145581388`; findings/4l-4-mesh-2026-12-28.md): the
 * floor's slope and a heading of its own, instead of the capsule's rotation.
 *
 * The heading comes from a walking direction (`+0x1568`): the side of the
 * robot that leads. While the input (or, without one, the velocity) is
 * within 45 degrees of it, the mesh turns by the angle between them. Beyond
 * that the mesh keeps its yaw and another side leads: the direction becomes
 * the input's part square to the old one. So a four-legged robot strafes
 * and walks backwards without turning round.
 *
 * The chassis type is the movement type's (`CMC+0x1710`), so Kernel, on the
 * two-legged movement type, takes the capsule's rotation as two legs do.
 */
import type { HitResult } from '../../engine/hit';
import {
  add,
  cross,
  dot,
  f32,
  KINDA_SMALL_NUMBER,
  safeNormal2D,
  scale,
  size,
  sizeSquared,
  sub,
  UP,
  vec,
  type Vec3,
} from '../../math/vec';
import {
  quatMul,
  quatNormalize,
  quatRotateVector,
  quatRotator,
  rotatorQuat,
  type Quat,
} from '../../math/quat';
import { rotatorQuaternion } from '../../math/rotator_quat';
import type { Rotator } from '../../math/ue_rotation';
import { limitToCone } from './pelvis_sway';

const RAD_TO_DEG = 180 / Math.PI;

export const FOUR_LEG_TARGET = {
  /** The most the input may differ from the walking direction before
   * another side leads, degrees (`0x145580f24`). */
  leadLimitDeg: 45,
  /** The steepest floor the target follows, degrees (`0x1455812ef`). */
  floorLimitDeg: 45,
} as const;

/** What the target reads of the movement component. */
export interface FourLegInput {
  /** The movement input (`+0x11f0`). */
  input: Vec3;
  velocity: Vec3;
  /** The capsule's centre. */
  location: Vec3;
  capsule: { radius: number; halfHeight: number };
  /** `CurrentFloor.HitResult`. */
  floor: Pick<HitResult, 'location' | 'normal'>;
  /** The last blocking hit while falling (`+0x1e20`). */
  fallingHit: Pick<HitResult, 'location' | 'normal'> | null;
}

const nearlyZero = (v: Vec3): boolean =>
  Math.abs(v.x) <= KINDA_SMALL_NUMBER &&
  Math.abs(v.y) <= KINDA_SMALL_NUMBER &&
  Math.abs(v.z) <= KINDA_SMALL_NUMBER;

/** FQuat::FindBetweenNormals (`0x141107e40`), for directions that are not
 * opposite (here at most 45 degrees apart). */
const between = (a: Vec3, b: Vec3): Quat => {
  const c = cross(a, b);
  return quatNormalize([c.x, c.y, c.z, 1 + dot(a, b)]);
};

/** `0x145591020`: the capsule centre's distance to a hit's location over
 * `reach`, 0 to 1, squared as the blends use it. */
function awayFrom(location: Vec3, hit: Vec3, reach: number): number {
  const r = reach === 0 ? 0 : f32(f32(size(sub(location, hit))) / f32(reach));
  const clamped = Math.min(Math.max(r, 0), 1);
  return f32(clamped * clamped);
}

/**
 * The surface the target stands on (`0x145581159`..`0x1455812e5`), not
 * normalised: `CurrentFloor`'s normal, straight up by two half-heights from
 * where the floor was found (the air: the floor is cleared), blended with
 * the last falling hit's within a capsule radius of where that hit was. So
 * a landing or a wall touched in the air tilts the robot until it has moved
 * a radius away.
 */
export function floorNormal(s: FourLegInput): Vec3 {
  const { location, capsule, floor, fallingHit } = s;
  const fromFloor = awayFrom(location, floor.location, 2 * capsule.halfHeight);
  const n = add(floor.normal, scale(sub(UP, floor.normal), fromFloor));
  if (!fallingHit) return n;
  const fromHit = awayFrom(location, fallingHit.location, capsule.radius);
  return add(fallingHit.normal, scale(sub(n, fallingHit.normal), fromHit));
}

export class FourLegTarget {
  /** `+0x1568`; null until the first update, which takes the mesh's
   * forward as `BeginPlay` does (`0x14557f600`). */
  direction: Vec3 | null = null;
  /** The side that took the lead this update, if one did (the broadcast at
   * `+0x1cf8`); the mesh may turn it on after. */
  announced: Vec3 | null = null;

  clear(): void {
    this.direction = null;
    this.announced = null;
  }

  /** The target before the tilt, from the mesh's own rotation now
   * (`base`: the last output without the jump reaction). */
  target(base: Rotator, s: FourLegInput): Quat {
    const yaw = this.yaw(base, s);
    // The normal in the target's heading (RotateAngleAxis 0x141111720).
    const n = limitToCone(
      quatRotateVector(rotatorQuaternion(0, -yaw, 0), floorNormal(s)),
      UP,
      FOUR_LEG_TARGET.floorLimitDeg
    );
    return rotatorQuaternion(
      -Math.atan2(n.x, n.z) * RAD_TO_DEG,
      yaw,
      Math.atan2(n.y, n.z) * RAD_TO_DEG
    );
  }

  /** `0x145580d0f`..`0x145581154`. */
  private yaw(base: Rotator, s: FourLegInput): number {
    const lead = (this.direction ??= quatRotateVector(
      rotatorQuat(base),
      vec(1, 0, 0)
    ));
    this.announced = null;
    const wanted = safeNormal2D(nearlyZero(s.input) ? s.velocity : s.input);
    const cos = dot(wanted, lead);
    const angle = f32(Math.acos(Math.min(Math.max(cos, -1), 1)) * RAD_TO_DEG);
    if (Math.abs(angle) <= FOUR_LEG_TARGET.leadLimitDeg)
      return quatRotator(quatMul(rotatorQuat(base), between(lead, wanted))).yaw;
    // Straight back, or no direction at all, leaves nothing square to it.
    const square = safeNormal2D(
      sub(wanted, scale(lead, cos / sizeSquared(lead)))
    );
    if (!nearlyZero(square)) this.direction = this.announced = square;
    return base.yaw;
  }

  /** After the spring and the yaw limit (`0x1455822f9`..`0x145582561`):
   * the walking direction turns with the mesh, from `base` to `out`. */
  turned(base: Rotator, out: Rotator): void {
    if (!this.direction) return;
    const forward = (r: Rotator): Vec3 =>
      safeNormal2D(quatRotateVector(rotatorQuat(r), vec(1, 0, 0)));
    this.direction = quatRotateVector(
      between(forward(base), forward(out)),
      this.direction
    );
  }
}
