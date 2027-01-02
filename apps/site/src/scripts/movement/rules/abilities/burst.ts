/**
 * Throttle Burst, WRF's `USNitroAbility` (size `0x4b0`, super `USAbility`):
 * the monowheel's held Left Shift. Static reads of build
 * 5886399475557598571: findings/static-mw2-2026-12-15.md B.
 *
 * While it is active it holds three Multiply modifiers (top speed,
 * acceleration, yaw rate), the monowheel's takeoff enabler
 * (`TunedCharacterMovement.monowheelTakeoffEnablers`), a walkable floor
 * angle of 85 degrees, and a fuel regeneration blocker. It pushes nothing
 * itself: without move input it only burns fuel.
 *
 * The state machine (`0x1453239c0`; it starts Inactive):
 *
 * | From | Event | To |
 * | --- | --- | --- |
 * | Inactive | 1 (cooldown over, enough fuel) | Ready (the base Idle) |
 * | Ready | 2 (not enough fuel) | Inactive |
 * | Ready | 4 (activate) | Active |
 * | Active | 6 (released, or at most 0.1 fuel) | Inactive |
 */
import { f32 } from '../../math/vec';
import type { BurstData } from '../../data/burst_ability';
import type { GameplayResource } from '../fuel';
import { FloatChannel } from '../stat_channel';
import type { TunedCharacterMovement } from '../tuned_movement';
import { BaseAbility, type TransitionTable } from './base_ability';

/** The blocker and modifier holder's name (the ability object in game). */
export const BURST_HOLDER = 'Throttle Burst';

/** At this much fuel or less the burst ends (`0x145337b00`). */
const FUEL_END = f32(0.1);

const TRANSITIONS: TransitionTable = {
  inactive: { 1: 'idle' },
  idle: { 2: 'inactive', 4: 'active' },
  cast: {},
  active: { 6: 'inactive' },
};

export class ThrottleBurst extends BaseAbility {
  override readonly usesDashCost = true;

  constructor(
    readonly movement: TunedCharacterMovement,
    private readonly fuel: GameplayResource,
    readonly data: BurstData,
    /** `DashCostChannel` (`ASCharacter+0xa58`). */
    private readonly costChannel = new FloatChannel()
  ) {
    // InitialDuration is 0 and not stored: it only fires event 8 (no
    // transition here). `Cooldown` is not stored either (0); the cooldown
    // is ReactivationCooldown, from the end.
    super(0, 0);
  }

  /** A new robot: Inactive, nothing held. */
  reset(): void {
    this.resetStates();
    this.release();
  }

  /** The ability tick (`+0x320`, `0x145337b00`). A burst that starts in the
   * base tick burns fuel in the same update. */
  tick(deltaSeconds: number): void {
    const dt = f32(deltaSeconds);
    this.baseTick(dt);
    if (!this.isActive) return;
    if (!this.activationHeld || this.fuel.value <= FUEL_END) {
      this.fire(6);
      return;
    }
    const drain = f32(
      this.costChannel.apply(this.data.fuelUsagePerSecond) * dt
    );
    this.fuel.add(-Math.max(0, Math.min(this.fuel.value, drain)));
  }

  // ---- Base ability hooks ----

  protected override get transitions(): TransitionTable {
    return TRANSITIONS;
  }

  /** `0x145317b10`. */
  protected customCanActivate(): boolean {
    return f32(this.data.minFuelRequired) <= this.fuel.value;
  }

  /** `0x1453286f0`, `0x1453280b0`: `OnNitroAbilityStart` / `End` only. */
  protected doActivate(): void {}
  protected doDeactivate(): void {}

  /** `0x1453189d0`. */
  protected onActiveStateStarted(): void {
    const m = this.movement;
    const d = this.data;
    const times = (value: number) => ({ type: 'Multiply' as const, value });
    m.maxSpeedChannel.set(BURST_HOLDER, times(d.maxSpeedMultiplier));
    m.maxAccelerationChannel.set(
      BURST_HOLDER,
      times(d.maxAccelerationMultiplier)
    );
    m.rotationRateYawChannel.set(
      BURST_HOLDER,
      times(d.rotationRateYawMultiplier)
    );
    if (d.enableMonowheelTakeoff) m.monowheelTakeoffEnablers.add(BURST_HOLDER);
    if (d.walkableFloorAngle !== null)
      m.setWalkableFloorAngleOverride(d.walkableFloorAngle);
    this.fuel.regenBlockers.add(BURST_HOLDER);
  }

  /** `0x14531a4b0`. */
  protected override onActiveStateEnded(): void {
    super.onActiveStateEnded();
    this.release();
    // 0x145300730: Inactive waits for it.
    this.startCooldown(this.data.reactivationCooldown);
  }

  /** The end helpers (`0x145331990`, `0x145331bb0`, `0x145534220`). */
  private release(): void {
    const m = this.movement;
    m.maxSpeedChannel.delete(BURST_HOLDER);
    m.maxAccelerationChannel.delete(BURST_HOLDER);
    m.rotationRateYawChannel.delete(BURST_HOLDER);
    m.monowheelTakeoffEnablers.remove(BURST_HOLDER);
    m.setWalkableFloorAngleOverride(null);
    this.fuel.regenBlockers.remove(BURST_HOLDER);
  }
}
