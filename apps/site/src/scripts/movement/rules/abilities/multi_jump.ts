/**
 * Glide Thrusters, WRF's `USMultiJumpAbility` (size `0x4a0`, super
 * `USAbility`), the four-legged jump: a ground action and an in-air action
 * (`USMultiJumpImpulseAction`), each a start impulse and a continuous force
 * by vertical speed for `Duration`, paid with fuel at the start. Static
 * reads of build 5886399475557598571: findings/parser-glide-actions-2026-12-15.md
 * (start, tick, cost, `+0x494`) and findings/4l-3-glide-2026-12-16.md (the
 * state machine, the landing reset, the setup, the order).
 *
 * The state machine (builder `0x1453234e0`, initial state set without its
 * entry):
 *
 * | From | Event | To |
 * | --- | --- | --- |
 * | Inactive (`FSInactiveState`, vtable `0x149077ef8`) | 1 | Ready |
 * | Ready (vtable `0x14907b4e8`) | 2 | Ready |
 * | Ready | 4 (activate) | Active |
 * | Active (vtable `0x14907b530`) | 6 | Inactive |
 *
 * - Inactive: the base tick (`0x145302160`) fires 1 once the cooldown
 *   field `+0x3a4` is 0 or less; the ability's tick writes
 *   `DelayBetweenActions - sinceLastAction` there while that is not
 *   negative, so Ready comes back about `DelayBetweenActions` after a jump.
 *   Its entry (`0x1452f3a70`) clears the activation flag: a press held
 *   through a jump does not jump again.
 * - Ready: the Idle tick (`0x145302120`; `CustomCanActivateConditionsMet`
 *   is the native `true`, `0x140b9c1f0`, no Blueprint graph); its "can
 *   activate" is `canStart` (`0x1453157f0`), so the base tick's event 4
 *   waits for it.
 * - Active: its entry (`0x14532c760`) runs the action start
 *   (`0x14530f380`; a refusal is ignored), then the generic Active entry
 *   (`0x1452f36a0`). The tick is the shared one. Each action's tick fires 6
 *   once its elapsed time reaches its `Duration`, so Active usually ends in
 *   the same update unless both actions were reset by a landing less than
 *   their durations ago.
 *
 * The ability tick (`+0x320`, `0x145337990`) runs from
 * `ASCharacter::CharacterMovementUpdated`, so its forces land in the next
 * update and it reads `LastUpdateVelocity` before this update's write
 * (`delegateLastUpdateVelocity`).
 */
import { f32, vec } from '../../math/vec';
import { evalCurve } from '../../data/rich_curve';
import type {
  MultiJumpActionData,
  MultiJumpData,
} from '../../data/multi_jump_ability';
import type { MovementMode } from '../../engine/character_movement';
import type { GameplayResource } from '../fuel';
import type { TunedCharacterMovement } from '../tuned_movement';
import { BaseAbility, type TransitionTable } from './base_ability';

/** The blocker holder's name (the ability object in game). */
export const GLIDE_HOLDER = 'Glide Thrusters';

const TRANSITIONS: TransitionTable = {
  inactive: { 1: 'idle' },
  idle: { 2: 'idle', 4: 'active' },
  cast: {},
  active: { 6: 'inactive' },
};

/** One `USMultiJumpImpulseAction`'s running state. */
export class MultiJumpAction {
  /** Starts so far (`+0x148`); reset by the setup and a landing. */
  uses = 0;
  /** Time since its start, s (`+0x14c`, float); reset by a start, the
   * setup and a landing. */
  elapsed = 0;
  /** `+0x150`. */
  active = false;

  constructor(readonly data: MultiJumpActionData) {}

  /** The setup's and the landing's reset (`0x145325fc0`, `0x145322250`):
   * not active, uses and elapsed 0. */
  clear(): void {
    this.active = false;
    this.uses = 0;
    this.elapsed = 0;
  }
}

export class GlideThrusters extends BaseAbility {
  readonly groundAction: MultiJumpAction;
  readonly inAirAction: MultiJumpAction;
  /** Time since the last action started, s (`+0x494`, float; constructor
   * 0). */
  sinceLastAction = 0;
  /** Air jumps since the last landing (`+0x498`): the penalty index. */
  airJumps = 0;
  /** `bLastJumpWasInAir` (`+0x49c`): the mesh reaction's key. */
  lastJumpWasInAir = false;
  /** The last continuous-force request, cm/s^2 (debug readout and tests). */
  lastForce = 0;
  /** The start's refusal (`0x14530f380` returns 1), for tests. */
  lastStartRefused = false;
  /** `DoActivate` (`0x1453286a0`) calls the mesh jump reaction
   * (`0x1455a5050`) with `bLastJumpWasInAir` as its key; the four-legged
   * mesh pose is not ported, so nothing binds it yet. */
  onJumpStarted: ((inAir: boolean) => void) | null = null;
  private pressed = false;

  constructor(
    readonly movement: TunedCharacterMovement,
    private readonly fuel: GameplayResource,
    readonly data: MultiJumpData
  ) {
    // InitialDuration and Cooldown are not stored for the ability: the
    // remaining time only fires event 8 (no transition here) and the
    // cooldown field is the ability tick's delay.
    super(0, 0);
    this.groundAction = new MultiJumpAction(data.groundAction);
    this.inAirAction = new MultiJumpAction(data.inAirAction);
    movement.onMovementModeChanged = (previous) =>
      this.handleMovementModeChanged(previous);
  }

  /** The jump input: a press sets the activation flag and a release
   * clears it (Enhanced Input's Started and Completed, `0x1452cea20` and
   * `0x1452dc2a0`, as for the dash). */
  setInput(held: boolean): void {
    if (held !== this.pressed) this.activationHeld = held;
    this.pressed = held;
  }

  /** A new robot: the setup's state (`0x145325fc0`) and the constructor's
   * fields; no blockers held. */
  reset(): void {
    this.resetStates();
    this.groundAction.clear();
    this.inAirAction.clear();
    this.sinceLastAction = 0;
    this.airJumps = 0;
    this.lastJumpWasInAir = false;
    this.lastForce = 0;
    this.lastStartRefused = false;
    this.pressed = false;
    this.fuel.regenBlockers.remove(GLIDE_HOLDER);
    this.movement.walkingModeBlockers.remove(GLIDE_HOLDER);
  }

  /** `InAirJumpFuelCostPenaltyByNum` at the air jumps so far
   * (`0x14531e880`): empty or a negative index 1, past the end the last
   * entry; int to float. */
  penalty(): number {
    const arr = this.data.inAirJumpFuelCostPenaltyByNum;
    if (arr.length === 0 || this.airJumps < 0) return 1;
    return f32(arr[Math.min(this.airJumps, arr.length - 1)]);
  }

  /** The cost of the action that would start now. */
  cost(inAir: boolean): number {
    const a = inAir ? this.inAirAction : this.groundAction;
    return f32((inAir ? this.penalty() : 1) * f32(a.data.fuelUsageOnStart));
  }

  /**
   * Ready's "can activate" (`0x1453157f0`): more than
   * `DelayBetweenActions` since the last action, the fuel for the action
   * the robot's mode selects, and a charge left (`NumCharges` 0 is
   * unlimited).
   */
  canStart(): boolean {
    if (!(f32(this.data.delayBetweenActions) < this.sinceLastAction))
      return false;
    const inAir = !this.movement.isMovingOnGround();
    const a = inAir ? this.inAirAction : this.groundAction;
    const charges = a.data.numCharges;
    return (
      this.cost(inAir) <= this.fuel.value && (a.uses < charges || charges === 0)
    );
  }

  /** The ability tick (`0x145337990`). */
  tick(deltaSeconds: number): void {
    const dt = f32(deltaSeconds);
    this.lastForce = 0;
    this.baseTick(dt);
    this.sinceLastAction = f32(this.sinceLastAction + dt);
    const t = this.sinceLastAction;
    if (f32(this.data.walkingModeBlockingTime) <= t) this.unblockWalking();
    this.tickAction(this.groundAction, dt);
    this.tickAction(this.inAirAction, dt);
    const running = this.inAirAction.active
      ? this.inAirAction
      : this.groundAction.active
        ? this.groundAction
        : null;
    if (running)
      this.remaining = f32(f32(running.data.duration) - running.elapsed);
    const delay = f32(this.data.delayBetweenActions);
    if (t <= delay) this.cooldownRemaining = f32(delay - t);
    const regenDelay = f32(this.data.afterJumpFuelRegenerationDelay);
    if (0 < regenDelay && regenDelay <= t)
      this.fuel.regenBlockers.remove(GLIDE_HOLDER);
  }

  // ---- Base ability hooks ----

  protected override get transitions(): TransitionTable {
    return TRANSITIONS;
  }

  protected override canActivateInState(): boolean {
    return this.state === 'idle' && this.canStart();
  }

  protected customCanActivate(): boolean {
    return true;
  }

  /** Active's entry (`0x14532c760`): the action start first. */
  protected override beforeActiveEnter(): void {
    this.lastStartRefused = !this.startAction();
  }

  /** `0x1453286a0`: the mesh jump reaction, `OnMultiJumpStarted`. */
  protected doActivate(): void {
    this.onJumpStarted?.(this.lastJumpWasInAir);
  }

  protected onActiveStateStarted(): void {}

  /** `0x145328080`: `OnMultiJumpEnded` only. */
  protected doDeactivate(): void {}

  // ---- The actions ----

  /**
   * The action start (`0x14530f380`): the ground action on the ground,
   * else the in-air one; refused if it is running or the fuel is short.
   * Then the start impulse by `LastUpdateVelocity.Z` (stock AddImpulse,
   * divided by Mass), the cost, the regen blocker, the air-jump count, the
   * delay's clock, Falling and the walking blocker.
   */
  private startAction(): boolean {
    const m = this.movement;
    const inAir = !m.isMovingOnGround();
    // Not a simulated proxy: the replicated flag is written here.
    this.lastJumpWasInAir = inAir;
    const a = inAir ? this.inAirAction : this.groundAction;
    const cost = this.cost(inAir);
    if (a.active || !(cost <= this.fuel.value)) return false;
    a.uses += 1;
    a.elapsed = 0;
    a.active = true;
    const impulse = f32(
      evalCurve(a.data.startImpulse, f32(m.delegateLastUpdateVelocity.z))
    );
    m.addImpulse(vec(0, 0, impulse), false);
    this.fuel.add(-cost);
    if (0 < f32(this.data.afterJumpFuelRegenerationDelay))
      this.fuel.regenBlockers.add(GLIDE_HOLDER);
    if (inAir) this.airJumps += 1;
    this.sinceLastAction = 0;
    m.setMovementMode('falling');
    m.walkingModeBlockers.add(GLIDE_HOLDER);
    return true;
  }

  /** An action's tick (`0x14530ea10`): elapsed time; while active the
   * continuous force by `LastUpdateVelocity.Z` (stock AddForce) and the
   * drain; at `Duration` it stops and fires event 6. */
  private tickAction(a: MultiJumpAction, dt: number): void {
    const m = this.movement;
    let drain = 0;
    a.elapsed = f32(dt + a.elapsed);
    if (a.active) {
      const force = f32(
        evalCurve(a.data.continuousForce, f32(m.delegateLastUpdateVelocity.z))
      );
      m.addForce(vec(0, 0, force));
      this.lastForce += force / m.params.mass;
      drain = f32(dt * f32(a.data.fuelUsagePerSecond));
    }
    let take = drain <= this.fuel.value ? drain : this.fuel.value;
    if (take <= 0) take = 0;
    this.fuel.add(-take);
    if (f32(a.data.duration) <= a.elapsed) {
      a.active = false;
      this.fire(6);
    }
  }

  /** The walking blocker's release (`0x1455a3cc0` with 0): walking at once
   * if nothing else blocks it and the vertical speed is exactly 0. */
  private unblockWalking(): void {
    const m = this.movement;
    m.walkingModeBlockers.remove(GLIDE_HOLDER);
    if (!m.walkingModeBlockers.active && m.velocity.z === 0)
      m.setMovementMode('walking');
  }

  /** `HandleMovementModeChanged` (`0x145322250`, bound by the setup to the
   * character's MovementModeChangedDelegate): leaving Falling stops both
   * actions, resets their uses and elapsed time and the air-jump count,
   * and fires event 6. */
  private handleMovementModeChanged(previous: MovementMode): void {
    if (previous !== 'falling') return;
    this.groundAction.clear();
    this.inAirAction.clear();
    this.airJumps = 0;
    this.fire(6);
  }
}
