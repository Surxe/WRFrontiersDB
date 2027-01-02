/**
 * WRF's rules layer (D4): `USCharacterMovementComponent`'s overrides of
 * stock character movement, from the reverse-engineering findings steps 1
 * to 5 (build 5886399475557598571), as method overrides of the engine port.
 *
 * - getters (steps 2 to 4): GetMaxSpeed with the desired-yaw factor and the
 *   slope bonus, GetMaxAcceleration, GetMaxBrakingDeceleration;
 * - CalcVelocity on the ground (step 3, ground_velocity.ts);
 * - body rotation: PhysicsRotation with WRF's GetDeltaRotation and
 *   ComputeOrientToMovementRotation (step 3, rotation.ts);
 * - MoveAlongFloor with the wall-hit slowdown and the snap to face the
 *   slide (step 4, move_along_floor.ts);
 * - ComputeSlideVector (step 4), ConstrainInputAcceleration and the
 *   blockers (steps 1 and 4), the Jump Jet's air control (step 5).
 *
 * The capsule's facing (`yaw`) lives here: the engine port has no rotation.
 * It is kept in doubles, where UE stores a quaternion: the round trip
 * differs below 1e-6 degrees.
 */
import {
  f32,
  isZero,
  safeNormal,
  safeNormal2D,
  scale,
  size,
  size2D,
  sizeSquared2D,
  vec,
  ZERO,
  type Vec3,
} from '../math/vec';
import type { Capsule, CollisionWorld } from '../collision/world';
import {
  CharacterMovementComponent,
  type MovementMode,
  type StepDownResult,
} from '../engine/character_movement';
import { HitResult, type FindFloorResult } from '../engine/hit';
import type { StockParams } from '../engine/stock_params';
import type { JetpackAirControl } from '../data/jump_ability';
import { CONSTRUCTOR_CURVES } from '../data/movement_type';
import type { ValueProvenance } from '../placeholders';
import { Blockers } from './blockers';
import { FloatChannel } from './stat_channel';
import {
  CAPSULE_ROTATION_SPEED_THRESHOLD,
  calcVelocityGround,
  slopeAngle,
} from './ground_velocity';
import {
  MAX_ANGLE_TO_MOVE_FORWARDS,
  MAX_RAMP_LAUNCH_ANGLE,
  MAX_TURN_RATE,
  CATCH_AIR_FLOOR_DIST,
  ledgeLaunchVelocity,
  MIN_LAUNCH_UPWARD_SPEED,
  WALKABLE_FLOOR_ANGLE,
  walkableFloorZ,
} from './monowheel';
import { MovementProperties } from './movement_properties';
import { moveAlongFloor, type WallHit } from './move_along_floor';
import { physicsRotation } from './rotation';
import { rotatorQuaternion } from '../math/rotator_quat';
import { normalizeAxis, yawVector } from './rotator';

/**
 * Every robot's movement capsule: a constant in the game's C++
 * (`ASCharacter` constructor `0x1455737e0`, robot setup `0x14559b8d0`;
 * findings step 4). The titan form's 1000 / 1000 is out of scope.
 */
export const ROBOT_CAPSULE: Readonly<Capsule> = {
  radius: 600,
  halfHeight: 700,
};

export interface TuningInput {
  properties: MovementProperties;
  /** How the tiers were chosen, labelled. */
  tierSource: ValueProvenance;
  /** The chassis's Jump Jet air control (null: none loaded). */
  airControl: JetpackAirControl | null;
}

export class TunedCharacterMovement extends CharacterMovementComponent {
  /** Capsule yaw, degrees in (-180, 180]. */
  yaw = 0;
  /** In a forced turn (+0x18c8), toward `forcedTurnDir` (+0x18d0). */
  forcedTurn = false;
  forcedTurnDir: Vec3 = ZERO;
  forcedTurnRotationRatio = 0;
  /** MaxSpeedDependenceOnDesiredYaw factor (+0xf88). */
  speedFactor = 1;
  /** The friction step's flag (+0x1d21, constructor 1). */
  frictionEnabled = true;
  /** LastUpdateVelocity: the velocity at the end of the last update. */
  lastUpdateVelocity: Vec3 = ZERO;
  /** LastUpdateVelocity as OnCharacterMovementUpdated sees it: stock
   * PerformMovement broadcasts before it sets `LastUpdateVelocity =
   * Velocity` (CharacterMovementComponent.cpp lines 2889 and 2945), so the
   * ability ticks read the previous update's end velocity
   * (findings/static-4l-2026-12-15.md B.3; Glide Thrusters,
   * findings/4l-3-glide-2026-12-16.md). `lastUpdateVelocity` is already
   * this update's by then. */
  delegateLastUpdateVelocity: Vec3 = ZERO;
  /** The input as ConsumeInputVector read it (+0x11f0): the wall slowdown,
   * the dash, the Vault and the mesh read this one, blocked or not. */
  consumedInput: Vec3 = ZERO;
  /** The input the update moves by (+0x11d8): the last one that was not
   * blocked. */
  private movementInput: Vec3 = ZERO;
  /** The last move's saved hit (+0x1d28). */
  lastMoveHit: HitResult | null = null;
  /** The last blocking hit of a move made while falling (+0x1e20). A later
   * move does not clear it. Only the four-legged mesh pose reads it. */
  lastFallingHit: HitResult | null = null;
  /** The last wall-hit slowdown (debug readout and tests). */
  lastWallHit: WallHit | null = null;
  /** The monowheel's last clean ground move over its time step (+0x1538),
   * cm/s; zero after a step-up, a wall-hit slowdown, a stuck move or a
   * teleport. `ShouldCatchAir` and the ledge launch read it
   * (findings/static-mw2-2026-12-15.md A). */
  groundMoveVelocity: Vec3 = ZERO;
  readonly airControlBlockers = new Blockers();
  readonly walkingModeBlockers = new Blockers();
  readonly movementInputBlockers = new Blockers();
  /** `MonowheelTakeoffEnablers` (`+0x1178`), a blocker set: the monowheel
   * takes off only while one holds. Only Throttle Burst adds one. */
  readonly monowheelTakeoffEnablers = new Blockers();
  /** The walkable floor angle's override (`+0x155c`, set flag `+0x1560`),
   * degrees; null: unset. Only Throttle Burst sets it. */
  private walkableFloorAngleOverride: number | null = null;
  /** The 2D speed cap ApplyAccumulatedForces applies (`+0x1f18`, set flag
   * `+0x1f1c`), cm/s; null: unset. Only Pneumatic Vault's active state sets
   * it (findings/static-gaps.md section 4). */
  maxSpeed2D: number | null = null;
  /** `IsMoveInputIgnored` (`0x1455956e0`): true during the spawn lock
   * (robot_character.ts); WRF's GetMaxSpeed is then 0. */
  moveInputIgnored = false;
  /** `MaxSpeedChannel` (`CMC+0x1cb8`): the dash's `MaxSpeedModifier`
   * (Add) while its action runs (findings step 6), pilot talents' buffs
   * (rules/pilot_talents.ts). */
  readonly maxSpeedChannel = new FloatChannel();
  /** `MaxAccelerationChannel` (`CMC+0x1cc0`): pilot talents' buffs. */
  readonly maxAccelerationChannel = new FloatChannel();
  /** `RotationRateYawChannel` (`CMC+0x1cc8`): Throttle Burst. A forced
   * turn does not read it. */
  readonly rotationRateYawChannel = new FloatChannel();
  /** OnCharacterMovementUpdated, which PerformMovement broadcasts at its
   * end: WRF binds `ASCharacter::CharacterMovementUpdated` to it (fuel
   * regeneration, ability ticks; robot_character.ts). */
  onMovementUpdated: ((deltaSeconds: number) => void) | null = null;
  /** WRF's PhysicsRotation hook (`0x14559cb10`): after the stock
   * PhysicsRotation, the mesh spring-damper (`0x1455ae080`; the mesh
   * pose, rules/mesh_pose/). Display only. */
  onPhysicsRotation: ((deltaSeconds: number) => void) | null = null;
  /** `ASCharacter::Landed` (`0x145595c00`), which ProcessLanded calls
   * before the mode changes: `lastUpdateVelocity` is still the velocity
   * before this update. The landing's camera shake. */
  onLanded: (() => void) | null = null;
  /** Every swept move a surface blocked. Only the ram bot prototype listens
   * (movement/ram/); it changes nothing here. */
  onBlocked: ((hit: HitResult) => void) | null = null;
  /** Scales the ground braking above the speed cap: 1, the game's, unless
   * the ram bot prototype sets it. */
  overSpeedBraking = 1;
  /** ACharacter's MovementModeChangedDelegate, broadcast after the mode
   * changed with the previous mode (stock `ACharacter::OnMovementModeChanged`).
   * Glide Thrusters binds `HandleMovementModeChanged` to it (`0x145322250`). */
  onMovementModeChanged: ((previous: MovementMode) => void) | null = null;

  /** BP_Character's WalkableFloorZ. */
  private readonly ownWalkableFloorZ: number;

  constructor(
    collision: CollisionWorld,
    capsule: Capsule,
    location: Vec3,
    private tuning: TuningInput,
    params: Partial<StockParams> = {}
  ) {
    super(collision, capsule, location, params);
    this.ownWalkableFloorZ = this.params.walkableFloorZ;
    this.applyTuning();
  }

  get properties(): MovementProperties {
    return this.tuning.properties;
  }

  /** The movement type's chassis type is Monowheel (`0x1455956a0`). */
  get monowheel(): boolean {
    return this.tuning.properties.type.chassisType === 'Monowheel';
  }

  /** RotationRate.Yaw, before RotationRateYawChannel. */
  get rotationRateYaw(): number {
    return this.params.rotationRateYaw;
  }

  setTuning(tuning: TuningInput): void {
    this.tuning = tuning;
    this.applyTuning();
  }

  private applyTuning(): void {
    // In the air braking uses the stock FallingLateralFriction (0); on the
    // ground WRF's CalcVelocity brakes with friction 0 (step 3, item 10).
    this.params.useSeparateBrakingFriction = true;
    this.params.brakingFriction = 0;
    // SetMovementType (`0x1455a2ee5`) writes the type's into the CMC.
    this.params.perchRadiusThreshold = f32(
      this.properties.type.perchRadiusThreshold
    );
    this.applyWalkableFloorAngle();
    const air = this.tuning.airControl;
    if (air?.overrideAirControl) {
      // The Jump Jet's setup writes them into the CMC once (step 5).
      this.params.airControl = f32(air.airControl);
      this.params.airControlBoostMultiplier = f32(
        air.airControlBoostMultiplier
      );
      this.params.airControlBoostVelocityThreshold = f32(
        air.airControlBoostVelocityThreshold
      );
    }
  }

  /** Set or clear the walkable floor angle's override (`0x1455a3c00`). */
  setWalkableFloorAngleOverride(angle: number | null): void {
    this.walkableFloorAngleOverride = angle;
    this.applyWalkableFloorAngle();
  }

  /** `0x14559e110`: the override, else the monowheel's 50 degrees, else
   * BP_Character's own. */
  private applyWalkableFloorAngle(): void {
    const angle =
      this.walkableFloorAngleOverride ??
      (this.monowheel ? WALKABLE_FLOOR_ANGLE : null);
    this.params.walkableFloorZ =
      angle === null ? this.ownWalkableFloorZ : walkableFloorZ(angle);
  }

  // ---- Facing ----

  forwardVector(): Vec3 {
    return yawVector(this.yaw);
  }

  /** Set the capsule's rotation (MoveUpdatedComponent with a zero delta
   * and no sweep: rotation only, 09-editor.md 2.2). */
  setYaw(yaw: number): void {
    this.yaw = normalizeAxis(yaw);
    // The component quaternion every move sweeps with (D27): the rotator
    // UE hands MoveUpdatedComponent, converted by FRotator::Quaternion.
    this.setComponentRotation(rotatorQuaternion(0, yaw, 0));
  }

  startForcedTurn(dir: Vec3): void {
    this.forcedTurn = true;
    this.forcedTurnDir = dir;
  }

  endForcedTurn(): void {
    this.forcedTurn = false;
    this.forcedTurnRotationRatio = 0;
  }

  // ---- The update ----

  /**
   * ConsumeInputVector (WRF `0x145589150`: moves by the previous input
   * while MovementInputBlockers holds on the ground), the stock update, then
   * PhysicsRotation with the frame's time and LastUpdateVelocity, then
   * OnCharacterMovementUpdated.
   */
  override performMovement(deltaSeconds: number, inputVector: Vec3): void {
    this.consumedInput = inputVector;
    if (!(this.movementInputBlockers.active && this.isMovingOnGround()))
      this.movementInput = inputVector;
    super.performMovement(deltaSeconds, this.movementInput);
    if (this.params.orientRotationToMovement)
      physicsRotation(this, f32(deltaSeconds));
    this.onPhysicsRotation?.(f32(deltaSeconds));
    this.delegateLastUpdateVelocity = this.lastUpdateVelocity;
    this.lastUpdateVelocity = this.velocity;
    this.onMovementUpdated?.(f32(deltaSeconds));
  }

  override processLanded(
    hit: HitResult,
    remainingTime: number,
    iterations: number
  ): void {
    this.onLanded?.();
    super.processLanded(hit, remainingTime, iterations);
  }

  override teleport(location: Vec3): void {
    super.teleport(location);
    this.endForcedTurn();
    this.lastMoveHit = null;
    this.lastFallingHit = null;
    this.lastWallHit = null;
    this.groundMoveVelocity = ZERO;
    this.lastUpdateVelocity = ZERO;
    this.delegateLastUpdateVelocity = ZERO;
  }

  /** WRF SetMovementMode (`0x1455a2d00`: no walking while
   * WalkingModeBlockers holds) and OnMovementModeChanged (`0x14559acb0`:
   * clears the forced turn and the monowheel's ground-move velocity). */
  override setMovementMode(mode: MovementMode): void {
    if (mode === 'walking' && this.walkingModeBlockers.active) return;
    const previous = this.movementMode;
    if (mode !== previous) {
      this.endForcedTurn();
      this.groundMoveVelocity = ZERO;
    }
    super.setMovementMode(mode);
    if (this.movementMode !== previous) this.onMovementModeChanged?.(previous);
  }

  /** An ability's walking blocker released (`0x1455a3cc0` with 0): Walking
   * at once if nothing else blocks it and the vertical speed is exactly 0. */
  releaseWalkingBlocker(holder: string): void {
    this.walkingModeBlockers.remove(holder);
    if (!this.walkingModeBlockers.active && this.velocity.z === 0)
      this.setMovementMode('walking');
  }

  /** WRF ApplyAccumulatedForces (`0x14557ae90`): stock, then the 2D cap
   * while it is set; the vertical speed is left alone. */
  override applyAccumulatedForces(deltaSeconds: number): void {
    super.applyAccumulatedForces(deltaSeconds);
    const cap = this.maxSpeed2D;
    if (cap === null) return;
    const v = this.velocity;
    const speedSq = sizeSquared2D(v);
    if (cap < 1e-4) this.velocity = vec(0, 0, v.z);
    else if (cap * cap < speedSq) {
      const k = (1 / Math.sqrt(speedSq)) * cap;
      this.velocity = vec(k * v.x, k * v.y, v.z);
    }
  }

  // ---- Getters (steps 2 to 4) ----

  /** `MaxSpeedChannel` (`Channel::Apply` `0x1453ede60`, rules/stat_channel.ts).
   * The dash's Add is also measured (firing range D2, Loki's W dash peaks
   * at 200 to 201 km/h from top speed). */
  applyMaxSpeedChannel(value: number): number {
    return this.maxSpeedChannel.apply(value);
  }

  /** WRF GetMaxSpeed (`0x145591a80`): MaxSpeedChannel of the chassis
   * MaxSpeed on the ground plus the downhill bonus (none on the
   * monowheel, `0x145591b74`), MaxSpeedChannel of
   * MaxFallingSpeed in the air, times the desired-yaw factor (+0xf88); 0
   * while move input is ignored (findings step 1). */
  override getMaxSpeed(): number {
    if (this.moveInputIgnored) return 0;
    const p = this.properties;
    let base: number;
    if (this.movementMode === 'walking') {
      base = this.applyMaxSpeedChannel(p.maxWalkingSpeed);
      const n = this.currentFloor.hitResult.impactNormal.z;
      if (
        !this.monowheel &&
        this.currentFloor.isWalkableFloor() &&
        n > 1e-4 &&
        n < 0.9999 &&
        size2D(this.velocity) > 1e-4
      ) {
        base = f32(
          base + Math.max(0, f32(p.accelerationAtPitch(-slopeAngle(this))))
        );
      }
    } else if (this.movementMode === 'falling') {
      base = this.applyMaxSpeedChannel(p.maxFallingSpeed);
    } else {
      return 0;
    }
    return f32(base * this.speedFactor);
  }

  /** WRF max acceleration (`0x145592ff0`): AccelerationDependenceOnSpeed
   * at the current speed on the ground, FallingAcceleration in the air,
   * the stock MaxAcceleration otherwise; every branch through
   * `MaxAccelerationChannel` (findings/talent-buffs-2026-12-08.md). */
  override getMaxAcceleration(): number {
    const channel = this.maxAccelerationChannel;
    if (this.movementMode === 'walking')
      return channel.apply(
        f32(this.properties.accelerationAtSpeed(size(this.velocity)))
      );
    if (this.movementMode === 'falling')
      return channel.apply(f32(this.properties.fallingAcceleration));
    return channel.apply(this.params.maxAcceleration);
  }

  /** WRF GetMaxBrakingDeceleration (`0x145591920`). */
  override getMaxBrakingDeceleration(): number {
    const p = this.properties;
    if (this.movementMode === 'walking') {
      return f32(p.brakingDecelerationAtSpeed(size(this.velocity)));
    }
    if (this.movementMode === 'falling') {
      return size2D(this.velocity) > p.fallingBrakingVelocityThreshold &&
        !this.airControlBlockers.active
        ? f32(p.fallingBrakingDeceleration)
        : 0;
    }
    return 0;
  }

  // ---- Input ----

  /** WRF ConstrainInputAcceleration (`0x145589020`): falling makes the
   * input horizontal but keeps its length. */
  override constrainInputAcceleration(input: Vec3): Vec3 {
    if (this.isFalling()) return scale(safeNormal2D(input), size(input));
    return super.constrainInputAcceleration(input);
  }

  // ---- Velocity ----

  /** WRF CalcVelocity (`0x145582780`): the rewrite on the ground, stock
   * elsewhere. */
  override calcVelocity(
    deltaTime: number,
    friction: number,
    fluid: boolean,
    brakingDeceleration: number
  ): void {
    if (this.isMovingOnGround()) {
      calcVelocityGround(this, deltaTime, brakingDeceleration);
      return;
    }
    super.calcVelocity(deltaTime, friction, fluid, brakingDeceleration);
  }

  /** Stock GetFallingLateralAcceleration with WRF GetAirControl
   * (`0x14558f570`: zero while AirControlBlockers holds). */
  override getFallingLateralAcceleration(deltaTime: number): Vec3 {
    if (this.airControlBlockers.active && sizeSquared2D(this.acceleration) > 0)
      return ZERO;
    return super.getFallingLateralAcceleration(deltaTime);
  }

  /** WRF IsValidLandingSpot (`0x145595ba0`). */
  override isValidLandingSpot(capsuleLocation: Vec3, hit: HitResult): boolean {
    if (this.walkingModeBlockers.active) return false;
    return super.isValidLandingSpot(capsuleLocation, hit);
  }

  // ---- Walking ----

  /** WRF PhysWalking (`0x14559caa0`): clears the monowheel's ground-move
   * velocity, then stock. */
  override physWalking(deltaTime: number, iterations: number): void {
    this.groundMoveVelocity = ZERO;
    super.physWalking(deltaTime, iterations);
  }

  /** WRF ShouldCatchAir (`0x1455a49a0`): under Throttle Burst the
   * monowheel leaves the ground when its last ground move rose and the new
   * floor, though walkable, is over 4 cm below. */
  override shouldCatchAir(
    oldFloor: FindFloorResult,
    newFloor: FindFloorResult
  ): boolean {
    return (
      this.monowheel &&
      oldFloor.isWalkableFloor() &&
      newFloor.isWalkableFloor() &&
      this.monowheelTakeoffEnablers.active &&
      f32(this.groundMoveVelocity.z) > MIN_LAUNCH_UPWARD_SPEED &&
      newFloor.getDistanceToFloor() > CATCH_AIR_FLOOR_DIST
    );
  }

  /** WRF HandleWalkingOffLedge (`0x145594340`): stock, then the monowheel's
   * launch under Throttle Burst. Without it the fall starts level. */
  override handleWalkingOffLedge(): void {
    super.handleWalkingOffLedge();
    if (this.monowheel && this.monowheelTakeoffEnablers.active)
      this.velocity = ledgeLaunchVelocity(
        this.groundMoveVelocity,
        this.velocity
      );
  }

  override moveAlongFloor(
    inVelocity: Vec3,
    deltaSeconds: number,
    outStepDown: StepDownResult | null
  ): void {
    moveAlongFloor(this, inVelocity, deltaSeconds, outStepDown);
  }

  /** The body's turn, PhysicsRotation's `MoveUpdatedComponent(0, rotation,
   * false)`: it passes no hit result. */
  turnBody(yaw: number): void {
    this.setYaw(yaw);
    this.saveFallingHit(null);
  }

  /** WRF MoveUpdatedComponentImpl's own part (`0x145598800`): while falling,
   * a blocking hit is saved (+0x1d28 and +0x1e20); any other move, one
   * without a hit result included, clears the first. */
  private saveFallingHit(hit: HitResult | null): void {
    if (!this.isFalling()) return;
    if (hit?.blockingHit) {
      this.lastMoveHit = hit.clone();
      this.lastFallingHit = hit.clone();
    } else this.lastMoveHit = new HitResult(1);
  }

  /** WRF MoveUpdatedComponentImpl (`0x145598800`): stock, then the save. */
  override moveUpdatedComponent(
    delta: Vec3,
    sweep: boolean,
    outHit: HitResult | null = null,
    neverIgnoreBlockingOverlaps = false
  ): boolean {
    const moved = super.moveUpdatedComponent(
      delta,
      sweep,
      outHit,
      neverIgnoreBlockingOverlaps
    );
    this.saveFallingHit(outHit);
    if (outHit?.blockingHit) this.onBlocked?.(outHit);
    return moved;
  }

  /**
   * WRF ComputeSlideVector (`0x145588e10`, findings steps 1 and 4): falling,
   * the plain projection onto the hit's plane, `Hit.Normal` (`+0x40`; the
   * `Normal` argument is ignored, so PhysFalling's second-wall slide uses
   * the second hit, not `OldHitNormal`), with no slope-boost guard; other
   * modes, the stock direction at the move's full length |D| x t.
   */
  override computeSlideVector(
    delta: Vec3,
    time: number,
    normal: Vec3,
    hit: HitResult
  ): Vec3 {
    if (this.isFalling()) {
      const d = delta;
      const n = hit.normal;
      const dn = d.x * n.x + d.y * n.y + d.z * n.z;
      return scale(
        {
          x: d.x - n.x * dn,
          y: d.y - n.y * dn,
          z: d.z - n.z * dn,
        },
        time
      );
    }
    const stock = super.computeSlideVector(delta, time, normal, hit);
    if (isZero(stock)) return stock;
    return scale(safeNormal(stock), size(delta) * time);
  }

  // ---- Details list ----

  /** Where each value the simulation uses comes from. */
  provenance(): ValueProvenance[] {
    const p = this.properties;
    const s = this.params;
    const speed = size(this.velocity);
    const robotCapsule =
      this.capsule.radius === ROBOT_CAPSULE.radius &&
      this.capsule.halfHeight === ROBOT_CAPSULE.halfHeight;
    const air = this.tuning.airControl;
    const wallKey = p.wallHitCurveKey();
    const wall = this.lastWallHit;
    const wheel = this.monowheel;
    const wheelRate = ' x YawRateDependenceOnSpeed x 1.2';
    return [
      this.tuning.tierSource,
      {
        name: 'Max speed (ground)',
        value: `${p.maxWalkingSpeed.toFixed(1)} cm/s, now ${Math.round(this.isMovingOnGround() ? this.getMaxSpeed() : p.maxWalkingSpeed)}`,
        source: 'finding',
        note: `chassis module's per-level MaxSpeed (step 2), ${wheel ? 'no downhill bonus on the monowheel' : '+ downhill AccelerationDependenceOnPitch bonus'}, x MaxSpeedDependenceOnDesiredYaw (step 3)${p.type.tiers.some((t) => t.accelerationDependenceOnPitch === CONSTRUCTOR_CURVES.AccelerationDependenceOnPitch) ? "; the pitch curve is the USMovementProperties constructor's, -2048 to 2048 over -90 to 90 degrees (the tiers keep it; findings/4l-1-tuning-ground-2026-12-16.md)" : ''}`,
      },
      {
        name: 'Max acceleration',
        value: `${Math.round(this.getMaxAcceleration())} cm/s2 now`,
        source: 'finding',
        note: `AccelerationDependenceOnSpeed at ${Math.round(speed)} cm/s, ${p.describe()}; FallingAcceleration in the air`,
      },
      {
        name: 'Braking (ground)',
        value: `${Math.round(p.brakingDecelerationAtSpeed(speed))} cm/s2 now`,
        source: 'finding',
        note: 'BrakingDecelerationDependenceOnSpeed, friction 0 (step 3)',
      },
      {
        name: 'Ground velocity',
        value: `forwards within ${wheel ? MAX_ANGLE_TO_MOVE_FORWARDS : p.maxAngleToMoveForwards} deg; steering limit ${s.rotationRateYaw} deg/s${wheel ? wheelRate : ''} above ${CAPSULE_ROTATION_SPEED_THRESHOLD} cm/s`,
        source: 'finding',
        note: 'WRF CalcVelocity (step 3): DesiredYaw, steering, forced turns, emergency deceleration, slope acceleration, braking',
      },
      {
        name: 'Sideways friction',
        value: `FrictionVector (${p.frictionVector.x.toFixed(2)}, ${p.frictionVector.y.toFixed(2)}), compensation ${p.frictionVelocityCompensationMultiplier.toFixed(3)}`,
        source: 'finding',
        note: wheel
          ? "exponential decay per second on the wheel's own axes (findings/static-mw1-2026-12-15.md A.5)"
          : 'per-world-axis weighting |g_i| g_i (step 3, item 8)',
      },
      {
        name: 'Forced turn',
        value: `above ${Math.round(p.forcedTurnSpeedThreshold)} cm/s backwards, at ${p.movingForcedTurnRate} deg/s${this.forcedTurn ? ' (turning now)' : ''}`,
        source: 'finding',
        note: 'min(MaxSpeed x MovingForcedTurnVelocityMaxSpeedRatio, MovingForcedTurnVelocityThreshold); MovingForcedTurnRate (C++ default 360 unless exported)',
      },
      {
        name: 'Body rotation',
        value: `yaw ${this.yaw.toFixed(1)}, ${s.rotationRateYaw} deg/s${wheel ? `${wheelRate}, at most ${MAX_TURN_RATE} deg/s` : ' x YawRateDependenceOnSpeed'} (${p.yawRateScaleAtSpeed(speed).toFixed(3)} now)`,
        source: 'finding',
        note: 'PhysicsRotation toward the steered acceleration, away from it when walking backwards; the velocity in the air (step 3)',
      },
      {
        name: 'Wall-hit slowdown',
        value:
          (wallKey === null
            ? "none (an empty map: x1.0, MoveAlongFloor's default)"
            : `curve ${wallKey}`) +
          (wall
            ? `; last: ${wall.angle.toFixed(1)} deg x ${wall.multiplier.toFixed(3)}, ${Math.round(wall.speedBefore)} to ${Math.round(wall.speedAfter)} cm/s`
            : ''),
        source: 'finding',
        note: wheel
          ? 'the same curve, but the monowheel saves the hit again after its slide: only a wall the slide does not clear slows it (findings/static-mw1-2026-12-15.md B)'
          : 'VelocityMultiplierOnWallAngleHit keyed nearest the chassis MaxSpeed (step 4); firing-range W1 and W2 confirm it',
      },
      ...(wheel
        ? [
            {
              name: 'Walkable floor angle',
              value: `${this.walkableFloorAngleOverride ?? WALKABLE_FLOOR_ANGLE} deg (WalkableFloorZ ${s.walkableFloorZ.toFixed(4)})`,
              source: 'finding' as const,
              note: "the monowheel's 50, in place of BP_Character's WalkableFloorZ (0x14559e110); Throttle Burst's while it runs (0x1455a3c00)",
            },
            {
              name: 'Takeoff',
              value: `${this.monowheelTakeoffEnablers.active ? 'enabled' : 'off'}; over ${CATCH_AIR_FLOOR_DIST} cm above the next floor, at up to ${MAX_RAMP_LAUNCH_ANGLE} deg`,
              source: 'finding' as const,
              note: 'only under Throttle Burst, from a move that rose: it leaves with the ground move (ShouldCatchAir 0x1455a49a0, HandleWalkingOffLedge 0x145594340; findings/static-mw2-2026-12-15.md A); without the burst it walks down within MaxStepHeight or falls level',
            },
          ]
        : []),
      {
        name: 'PerchRadiusThreshold',
        value: `${s.perchRadiusThreshold} cm (PerchAdditionalHeight ${s.perchAdditionalHeight})`,
        source: 'data',
        note: `MovementType.json ${p.type.id} perch_radius_threshold (400 when absent, the type's C++ default), which SetMovementType writes over BP_Character's (0x1455a2ee5)`,
      },
      {
        name: 'Air speed limit',
        value: `${Math.round(this.applyMaxSpeedChannel(p.maxFallingSpeed))} cm/s`,
        source: 'finding',
        note: 'MaxSpeedChannel of MaxFallingSpeed (step 4)',
      },
      {
        name: 'Air braking',
        value: `${Math.round(p.fallingBrakingDeceleration)} above ${Math.round(p.fallingBrakingVelocityThreshold)} cm/s`,
        source: 'finding',
        note: 'FallingBrakingDeceleration / Threshold (step 4)',
      },
      air?.overrideAirControl
        ? {
            name: 'Air control',
            value: `${s.airControl}, x ${s.airControlBoostMultiplier} below ${s.airControlBoostVelocityThreshold} cm/s`,
            source: 'data',
            note: `Ability.json ${air.id} (the Jump Jet's override, written into the CMC for all falling; step 5)`,
          }
        : {
            name: 'Air control',
            value: `${s.airControl}`,
            source: air ? 'data' : 'placeholder',
            note: air
              ? `${air.id} does not override air control: BP_Character's value`
              : "the chassis's Jump Jet entry was not loaded",
          },
      {
        name: 'Capsule',
        value: `r ${this.capsule.radius} / half-height ${this.capsule.halfHeight} cm`,
        source: robotCapsule ? 'finding' : 'placeholder',
        note: robotCapsule
          ? 'C++ constant (step 4)'
          : 'URL override; the game uses 600 / 700 (step 4)',
      },
      {
        name: 'Substeps',
        value: `${s.maxSimulationTimeStep} s x ${s.maxSimulationIterations}`,
        source: 'finding',
        note: 'stock limits, online play (step 3; standalone uses 0.2 s x 2)',
      },
      // World gravity, GravityScale, TerminalVelocity and the other
      // Blueprint defaults: data, labelled by world_setup.ts.
    ];
  }
}
