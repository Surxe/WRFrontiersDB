/**
 * Body (capsule) rotation: stock PhysicsRotation (UE 5.4.4
 * CharacterMovementComponent.cpp:6286, bOrientRotationToMovement from
 * BP_Character) with WRF's GetDeltaRotation (`0x145590ad0`) and
 * ComputeOrientToMovementRotation (`0x1455883a0`), from
 * `findings/step-3-ground.md` "Body (capsule) rotation" and
 * `findings/static-mw1-2026-12-15.md` A.4 (the monowheel).
 *
 * PerformMovement calls it once per update with the whole frame's time,
 * after the physics (CharacterMovementComponent.cpp:2828). The character
 * stays vertical, so only yaw turns.
 */
import {
  f32,
  KINDA_SMALL_NUMBER,
  safeNormal,
  safeNormal2D,
  size,
  sizeSquared,
} from '../math/vec';
import { desiredYaw } from './ground_velocity';
import { MAX_TURN_RATE, YAW_RATE_FACTOR } from './monowheel';
import { fixedTurn, normalizeAxis, yawEquals, yawOf } from './rotator';
import type { TunedCharacterMovement } from './tuned_movement';

/** PhysicsRotation's AngleTolerance. */
const ANGLE_TOLERANCE = 1e-3;

/** GetAxisDeltaRotation (CharacterMovementComponent.cpp). */
const axisDeltaRotation = (rate: number, deltaTime: number): number =>
  rate >= 0 ? Math.min(f32(rate * deltaTime), 360) : 360;

/** WRF GetDeltaRotation, yaw: the forced-turn rate during a forced turn,
 * else stock's turn through RotationRateYawChannel. */
export function deltaRotationYaw(
  c: TunedCharacterMovement,
  deltaTime: number
): number {
  if (c.forcedTurn) {
    return axisDeltaRotation(
      Math.abs(c.properties.movingForcedTurnRate),
      deltaTime
    );
  }
  return c.rotationRateYawChannel.apply(
    axisDeltaRotation(c.rotationRateYaw, deltaTime)
  );
}

/**
 * WRF ComputeOrientToMovementRotation for yaw: the target yaw, and the
 * turn allowance (`deltaYaw`, scaled on the ground outside a forced turn).
 */
export function orientToMovement(
  c: TunedCharacterMovement,
  currentYaw: number,
  deltaYawIn: number,
  deltaTime: number
): { target: number; deltaYaw: number } {
  let deltaYaw = deltaYawIn;
  if (c.isMovingOnGround()) {
    const turning = c.forcedTurn;
    if (c.forcedTurn) {
      const target = yawOf(c.forcedTurnDir);
      if (yawEquals(currentYaw, target, ANGLE_TOLERANCE)) {
        // Reached: the forced turn ends (ForcedTurnInProgress fires with 2).
        c.endForcedTurn();
      } else {
        c.forcedTurnRotationRatio =
          1 -
          Math.min(
            Math.max(Math.abs(normalizeAxis(currentYaw - target)) / 180, 0),
            1
          );
        return { target, deltaYaw };
      }
    }
    // Not on the update a forced turn ends (`0x145588662` is inside "no
    // forced turn"). It can only show on the monowheel, whose new target
    // may be behind it: with two and four legs the body already faces it
    // (findings/hud-speed-and-port-corrections-2026-12-28.md).
    if (!turning) {
      let rate = f32(c.properties.yawRateScaleAtSpeed(size(c.velocity)));
      if (c.monowheel) rate = f32(rate * YAW_RATE_FACTOR);
      deltaYaw = f32(deltaYaw * rate);
      if (c.monowheel)
        deltaYaw = Math.min(deltaYaw, f32(deltaTime * MAX_TURN_RATE));
    }
    if (sizeSquared(c.acceleration) < KINDA_SMALL_NUMBER)
      return { target: currentYaw, deltaYaw };
    const dir = safeNormal(c.acceleration);
    // Forwards (`0 < sign`): face the (steered) acceleration; else away.
    const { sign } = desiredYaw(c, dir);
    return {
      target: yawOf(sign > 0 ? dir : { x: -dir.x, y: -dir.y, z: 0 }),
      deltaYaw,
    };
  }
  if (c.isFalling()) {
    const v = safeNormal2D(c.velocity);
    if (v.x === 0 && v.y === 0) return { target: currentYaw, deltaYaw };
    let target = yawOf(v);
    const angle = Math.abs(normalizeAxis(target - currentYaw));
    if (angle > c.properties.maxAngleToMoveForwardsFalling)
      target = normalizeAxis(target + 180);
    return { target, deltaYaw };
  }
  return { target: currentYaw, deltaYaw };
}

/** PhysicsRotation (yaw; pitch and roll stay 0). */
export function physicsRotation(
  c: TunedCharacterMovement,
  deltaTime: number
): void {
  const currentYaw = normalizeAxis(c.yaw);
  const { target, deltaYaw } = orientToMovement(
    c,
    currentYaw,
    deltaRotationYaw(c, deltaTime),
    deltaTime
  );
  const desired = normalizeAxis(target);
  if (yawEquals(currentYaw, desired, ANGLE_TOLERANCE)) return;
  // FMath::IsNearlyEqual(Current.Yaw, Desired.Yaw, AngleTolerance).
  if (Math.abs(currentYaw - desired) <= ANGLE_TOLERANCE) return;
  c.turnBody(fixedTurn(currentYaw, desired, deltaYaw));
}
