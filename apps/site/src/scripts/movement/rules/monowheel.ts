/**
 * What the ground rules do differently on the monowheel (movement type
 * chassis type `Monowheel`, 2; Helios), from
 * `findings/static-mw1-2026-12-15.md`. The branches sit in the shared rules,
 * as in the game (ground_velocity.ts, rotation.ts, move_along_floor.ts,
 * tuned_movement.ts); this file holds their constants and the wheel's own
 * friction kernel.
 */
import {
  add,
  addScaled,
  dot,
  f32,
  isNearlyZero,
  safeNormal,
  scale,
  size2D,
  UP,
  vec,
  ZERO,
  type Vec3,
} from '../math/vec';

/** `DesiredYaw`'s limit in place of MaxAngleToMoveForwards, degrees
 * (`0x145590efb`, the float at `0x147afde7c`): no input angle is beyond it,
 * so only the velocity decides "backwards". */
export const MAX_ANGLE_TO_MOVE_FORWARDS = 180;

/** The steering step's and the body turn's extra factor
 * (`0x145588120`..`0x145588187`, `0x145588662`). */
export const YAW_RATE_FACTOR = f32(1.2);

/** The cap of the body turn, and of the turn along a wall, deg/s
 * (`0x1490a0248`). The steering step has none. */
export const MAX_TURN_RATE = 540;

/** `SetWalkableFloorAngle(50)` (`0x14559e110`), in place of BP_Character's.
 * Throttle Burst overrides it with 85 while it runs (`0x1455a3c00`). */
export const WALKABLE_FLOOR_ANGLE = 50;

/** SetWalkableFloorAngle's `WalkableFloorZ` (`0x1435fb9f0`: `cosf` of the
 * angle in radians). */
export const walkableFloorZ = (angle: number): number =>
  f32(Math.cos(f32(angle * f32(Math.PI / 180))));

/** `ShouldCatchAir`'s floor distance, cm (`0x147afde28`; the cvar
 * `Movement.MonowheelCatchAirFloorDist` has the same default). */
export const CATCH_AIR_FLOOR_DIST = 4;

/** The upward speed a takeoff must exceed, cm/s
 * (`Movement.MonowheelMinLaunchUpwardSpeed`; 0 online too). */
export const MIN_LAUNCH_UPWARD_SPEED = 0;

/** The steepest launch, degrees (`0x1490a0240`;
 * `Movement.MonowheelMaxRampLaunchAngle`): steeper ramps launch at it. */
export const MAX_RAMP_LAUNCH_ANGLE = 44;

/**
 * The velocity the monowheel leaves a ledge with (`0x145594340`, after
 * stock): its last ground move's, the upward part capped at the launch
 * angle, when that rises and rises faster than `velocity`; else `velocity`.
 */
export function ledgeLaunchVelocity(groundMove: Vec3, velocity: Vec3): Vec3 {
  let up = groundMove.z;
  if (up > 0) {
    const tan = f32(Math.tan(f32(MAX_RAMP_LAUNCH_ANGLE * f32(Math.PI / 180))));
    up = Math.min(f32(f32(size2D(groundMove)) * tan), up);
  }
  return up > MIN_LAUNCH_UPWARD_SPEED && velocity.z < up
    ? vec(groundMove.x, groundMove.y, up)
    : velocity;
}

/**
 * The velocity friction removes in `dt` (`0x145583250`): an exponential
 * decay per axis on the wheel's forward and right axes, `friction` per
 * second. Gravity points down (the game works in gravity space).
 */
export function wheelFriction(
  dt: number,
  forward: Vec3,
  friction: { x: number; y: number },
  velocity: Vec3
): Vec3 {
  if (dt <= 0) return ZERO;
  const f = safeNormal(addScaled(forward, UP, -dot(forward, UP)));
  // up x f, square to f already.
  const r = safeNormal(vec(-f.y, f.x, 0));
  if (isNearlyZero(f) || isNearlyZero(r)) return ZERO;
  const loss = (k: number): number => f32(1 - Math.exp(-(Math.max(k, 0) * dt)));
  const along = scale(f, dot(velocity, f) * loss(friction.x));
  const across = scale(r, dot(velocity, r) * loss(friction.y));
  return add(along, across);
}
