/**
 * Pneumatic Vault, WRF's `USManeuverAbility` (size `0x4c0`, super
 * `USAbility`): four legs' and Kernel's held Left Shift. Static reads of
 * build 5886399475557598571: findings/static-4l-2026-12-15.md B (the tick,
 * the entry and exit, the direction) and findings/4l-2-vault-2026-12-28.md
 * (the state machine, `MinFuelRequired`).
 *
 * There is no hover: while it is active the robot is in Falling with
 * walking blocked, so it slides over the floor as a falling body, and each
 * update's tick adds impulses that the next update's
 * ApplyAccumulatedForces applies, with the 2D speed capped at
 * `MaxVelocityHorizontal` (`TunedCharacterMovement.maxSpeed2D`).
 *
 * The state machine (builder `0x1453232b0`; the initial state is Ready,
 * set without its entry):
 *
 * | From | Event | To |
 * | --- | --- | --- |
 * | Inactive (vtable `0x14907b488`) | 1 | Ready |
 * | Ready (the base Idle, `0x1452c5ab0`) | 2 | Inactive |
 * | Ready | 4 (activate) | Active |
 * | Active (vtable `0x14907b428`) | 6 | Inactive |
 *
 * `CustomCanActivateConditionsMet` is the native `true` (`0x140b9c1f0`) and
 * the Blueprint has no graph, so Ready never fires 2 and a press starts the
 * Vault at any fuel: `MinFuelRequired` has one reader, the HUD's
 * (`0x1455dc600`). At 0.1 fuel or less the same tick ends it again.
 *
 * The tick (`+0x320`, `0x145337000`) runs from
 * `ASCharacter::CharacterMovementUpdated` and reads `LastUpdateVelocity`
 * before this update's write (`delegateLastUpdateVelocity`). It holds no
 * regen blocker: fuel regenerates while it drains.
 */
import {
  addScaled,
  dot,
  f32,
  safeNormal2D,
  scale,
  size,
  size2D,
  vec,
  ZERO,
  type Vec3,
} from '../../math/vec';
import type { VaultData } from '../../data/vault_ability';
import type { GameplayResource } from '../fuel';
import { lateralDrag } from '../lateral_drag';
import type { TunedCharacterMovement } from '../tuned_movement';
import { BaseAbility, type TransitionTable } from './base_ability';
import { dashDirection } from './dash_direction';
import type { GlideThrusters } from './multi_jump';

/** The blocker holder's name (the ability object in game). */
export const VAULT_HOLDER = 'Pneumatic Vault';

/**
 * The Vault's cooldown, s, from its end. Measured, not read: the HUD's icon
 * counts 1.0 s (60 frames) on Kumo and Decker
 * (findings/4l-2-vault-2026-12-28.md 2.3), while the native `Cooldown`, the
 * ability scaler's and the data's are all 0. Ethan, 2026-12-28: use it
 * until the source is known, as for the dash (DASH_COOLDOWN_MEASURED).
 */
export const VAULT_COOLDOWN_MEASURED = 1.0;

/** At this much fuel or less the Vault ends (`0x147b020d0`). */
const FUEL_END = f32(0.1);

const TRANSITIONS: TransitionTable = {
  inactive: { 1: 'idle' },
  idle: { 2: 'inactive', 4: 'active' },
  cast: {},
  active: { 6: 'inactive' },
};

/** `0x1438c5030` (SafeDivide): 0 for a zero divisor. */
const safeDivide = (a: number, b: number): number => (b === 0 ? 0 : a / b);

export class PneumaticVault extends BaseAbility {
  /** The push direction `D` (`+0x4a0`); zero without move input and when
   * not active. */
  direction: Vec3 = ZERO;
  /** Active time, s (`+0x498`, float). */
  activeTime = 0;
  /** Aim target minus capsule location, set before each update. */
  aim: Vec3 = vec(1, 0, 0);
  /** The owner's Glide Thrusters, whose last action holds off the pull
   * down (null: none). */
  glide: Pick<GlideThrusters, 'sinceLastAction' | 'data'> | null = null;
  /** The last tick's push, cm/s^2 along `direction` (debug readout and
   * tests). */
  lastPush = 0;
  private pressed = false;

  constructor(
    readonly movement: TunedCharacterMovement,
    private readonly fuel: GameplayResource,
    readonly data: VaultData
  ) {
    // InitialDuration is 0 and not stored: it only fires event 8 (no
    // transition here).
    super(0, VAULT_COOLDOWN_MEASURED);
    this.state = 'idle';
  }

  /** The dash input: a press sets the activation flag and a release
   * clears it, as for the dash. */
  setInput(held: boolean): void {
    if (held !== this.pressed) this.activationHeld = held;
    this.pressed = held;
  }

  /** A new robot: Ready, nothing running, nothing held. */
  reset(): void {
    this.resetStates();
    this.state = 'idle';
    this.direction = ZERO;
    this.activeTime = 0;
    this.lastPush = 0;
    this.pressed = false;
    this.movement.walkingModeBlockers.remove(VAULT_HOLDER);
    this.movement.maxSpeed2D = null;
  }

  /** The ability tick (`0x145337000`). A Vault that starts in the base
   * tick runs in the same update. */
  tick(deltaSeconds: number): void {
    const dt = f32(deltaSeconds);
    this.lastPush = 0;
    this.baseTick(dt);
    if (!this.isActive) return;
    this.activeTime = f32(dt + this.activeTime);
    if (
      f32(this.data.maxDurationInSeconds) < this.activeTime ||
      !this.activationHeld ||
      this.fuel.value <= FUEL_END
    ) {
      this.fire(6);
      return;
    }
    this.updateDirection();
    const v = this.movement.delegateLastUpdateVelocity;
    this.applyLateralDrag(dt, v);
    this.applyBrake(dt, v);
    this.applyPush(dt, v);
    this.applyPullDown(dt, v);
    // DashCostChannel (`ASCharacter+0xa58`) passes the rate through.
    const drain = f32(f32(this.data.fuelUsagePerSecond) * dt);
    this.fuel.add(-Math.min(this.fuel.value, drain));
  }

  // ---- Base ability hooks ----

  protected override get transitions(): TransitionTable {
    return TRANSITIONS;
  }

  protected customCanActivate(): boolean {
    return true;
  }

  /** `0x145328600`, `0x145328000`: `OnManeuverAbilityStart` / `End` and FX
   * only. */
  protected doActivate(): void {}
  protected doDeactivate(): void {}

  /** `0x1453189c0`, then the rest of Active's entry (`0x14532c5a0`), which
   * follows the generic one: the direction while still in the old mode,
   * Falling with walking blocked, the 2D cap and the hop. */
  protected onActiveStateStarted(): void {
    const m = this.movement;
    this.activeTime = 0;
    this.updateDirection();
    m.walkingModeBlockers.add(VAULT_HOLDER);
    m.setMovementMode('falling');
    m.maxSpeed2D = f32(this.data.maxVelocityHorizontal);
    if (this.findFloorDist() < f32(this.data.levitationHeight))
      m.addImpulse(vec(0, 0, 100), false);
  }

  /** `0x14531a3d0`. */
  protected override onActiveStateEnded(): void {
    super.onActiveStateEnded();
    const m = this.movement;
    m.releaseWalkingBlocker(VAULT_HOLDER);
    m.setMovementMode('falling');
    m.maxSpeed2D = null;
    this.direction = ZERO;
    // 0x145300730: Inactive waits for it.
    this.cooldownRemaining = f32(this.cooldown);
  }

  /** Inactive's entry (`0x14532c710`) releases walking again: on a floor
   * (vertical speed 0) this is what puts the robot back in Walking. */
  protected override beforeInactiveEnter(): void {
    this.movement.releaseWalkingBlocker(VAULT_HOLDER);
  }

  // ---- Per update ----

  /** The dash's direction (`0x1452d7e30`), called without its "use input"
   * flag: no move input gives zero. */
  private updateDirection(): void {
    const m = this.movement;
    this.direction = dashDirection({
      aim: this.aim,
      input: m.consumedInput,
      onGround: m.isMovingOnGround(),
      forward: m.forwardVector(),
      requireInput: true,
    });
  }

  /** `0x14531e100`: FindFloor at the capsule into the component's
   * CurrentFloor, and its FloorDist. */
  private findFloorDist(): number {
    const m = this.movement;
    m.findFloor(m.location, m.currentFloor, false);
    return m.currentFloor.floorDist;
  }

  /** The drag across the direction. `DragCoefficientY x dt` is over 1 with
   * the stored coefficients, so it takes a share per update. */
  private applyLateralDrag(dt: number, v: Vec3): void {
    const weights = { x: 0, y: f32(this.data.dragCoefficientY) };
    const drag = lateralDrag(dt, this.direction, weights, v);
    this.movement.addImpulse(scale(drag, -1), false);
  }

  /** The brake: only a velocity that opposes the direction. */
  private applyBrake(dt: number, v: Vec3): void {
    const along = dot(safeNormal2D(v), this.direction);
    const opposed = f32(Math.max(Math.min(along, 0), -1));
    const k = f32(this.data.dragCoefficientX) * dt * opposed;
    this.movement.addImpulse(scale(v, k), false);
  }

  /** The push, faded near the top speed along the direction and by the
   * velocity's climb angle. */
  private applyPush(dt: number, v: Vec3): void {
    const d = this.data;
    if (!(size(v) < f32(d.maxVelocityAbsolute))) return;
    const top = f32(d.maxVelocityHorizontal);
    const short = f32(size(addScaled(scale(v, -1), this.direction, top)));
    const compensation = f32(
      Math.pow(f32(safeDivide(short, top)), f32(d.compensationPower))
    );
    const climb = f32(Math.atan2(v.z, size2D(v)) * (180 / Math.PI));
    const { min, max } = d.verticalAngleToFullImpulse;
    const gate = f32(Math.min(Math.max((climb - max) / (min - max), 0), 1));
    this.lastPush = compensation * gate * f32(d.accelerationForce);
    this.movement.addImpulse(
      scale(this.direction, dt * 100 * this.lastPush),
      false
    );
  }

  /** The pull down while rising near a floor, by the floor distance over
   * MaxStepHeight; not within a Glide action's WalkingModeBlockingTime. */
  private applyPullDown(dt: number, v: Vec3): void {
    const g = this.glide;
    if (g && g.sinceLastAction < f32(g.data.walkingModeBlockingTime)) return;
    if (!(v.z > 0)) return;
    const m = this.movement;
    const share = f32(safeDivide(this.findFloorDist(), m.params.maxStepHeight));
    m.addImpulse(
      vec(0, 0, -f32(this.data.dragDownForce) * 100 * share * dt),
      false
    );
  }
}
