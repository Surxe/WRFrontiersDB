/**
 * WRF's base ability (`USAbility`): its default state machine, the base
 * tick and the state ticks (MVP session 5, static read of build
 * 5886399475557598571; findings/step-6-dash.md, 2026-11-22 note). The dash
 * runs on it; the Jump Jet builds its own states (jetpack.ts).
 *
 * States and transitions (builder `0x1452e9720`, used when RampUpDuration
 * and RampDownDuration are both 0; initial state set without its entry,
 * `0x1452fe4e0`):
 *
 * | From | Event | To |
 * | --- | --- | --- |
 * | Inactive (`FSInactiveState`) | 1 | Idle |
 * | Idle (`FSIdleState`) | 4 (activate) | Cast |
 * | Idle | 2 | Inactive |
 * | Cast (`FSCastState`) | 7 | Active |
 * | Cast | 8 | Inactive |
 * | Active (`FSActiveState`) | 8 (end, `+0x330`), 9 | Inactive |
 *
 * Event dispatch (`0x1452edf60`, `0x1452f9070`, `0x1452ed720`): an event
 * runs at once; one fired while another is being handled is queued and
 * handled after it, in the same call. A transition runs the old state's
 * exit, then the new state's entry. The base tick (`0x145302250`) ticks
 * the state that is current when it starts, once; a state entered during
 * that tick first ticks on the next update.
 *
 * Not ported (the loader fails loudly on data that needs them): cast time,
 * ramp-up/down, charges, initial cooldown, cancelling while active,
 * activation on grant, cooldown from the end of the active state. Buffs,
 * FX, sounds and HUD notifications have no movement effect.
 */
import { f32 } from '../../math/vec';
import { CHASSIS_MOUNT, type AbilityMount } from '../../data/ability_mount';
import { FloatChannel } from '../stat_channel';

export type AbilityState = 'inactive' | 'idle' | 'cast' | 'active';

/** A state machine's transitions, by state and event. */
export type TransitionTable = Readonly<
  Record<AbilityState, Readonly<Partial<Record<number, AbilityState>>>>
>;

/** The base state machine's transitions, by state and event. */
const TRANSITIONS: TransitionTable = {
  inactive: { 1: 'idle' },
  idle: { 4: 'cast', 2: 'inactive' },
  cast: { 7: 'active', 8: 'inactive' },
  active: { 8: 'inactive', 9: 'inactive' },
};

/** `USAbility`'s own stat channels (`+0x250` to `+0x278`). Pilot talents
 * write the cooldown and the two parameters; nothing ported writes the
 * others. `GenericAbilityChannel` (`+0x260`) has no reader here. */
export class AbilityChannels {
  /** `CooldownChannel`: a cooldown's length as it starts (`0x145300730`). */
  readonly cooldown = new FloatChannel();
  /** `CooldownSpeedChannel`: the time a cooldown loses per update. */
  readonly cooldownSpeed = new FloatChannel();
  /** `InitialDurationChannel`: the active state's length. */
  readonly initialDuration = new FloatChannel();
  /** `PrimaryParameterChannel` (`GetModifiedPrimaryParameter`
   * `0x1452e43c0`). */
  readonly primaryParameter = new FloatChannel();
  /** `SecondaryParameterChannel` (`0x1452e43e0`). */
  readonly secondaryParameter = new FloatChannel();
}

export abstract class BaseAbility {
  state: AbilityState = 'inactive';
  /** The activation input flag (`+0x290`); Inactive's entry clears it. */
  activationHeld = false;
  /** Active time left, s (`+0x3a0`, float). */
  remaining = 0;
  /** Cooldown left, s (`+0x3a4`, float). */
  cooldownRemaining = 0;
  /** The whole length of the last cooldown started, s (`+0x3b0`). */
  cooldownDuration = 0;
  readonly channels = new AbilityChannels();
  /** Its placement and its module's tags; a gear passes its own. */
  readonly mount: AbilityMount = CHASSIS_MOUNT;
  /** Its fuel use runs through the character's DashCostChannel: the dash,
   * the Vault and the burst (and `SHandbrakeAbility`, not ported). They
   * are the four classes Free acceleration listens to (`0x145554d00`). */
  readonly usesDashCost: boolean = false;
  /** `cooldown` was measured in the game as it runs there, so the cooldown
   * channel does not act on it again. */
  protected readonly cooldownMeasured: boolean = false;
  /** The ability is blocked (interface `+0x30` slot `+0x20`); the spawn
   * lock blocks every ability (robot_character.ts). */
  blocked = false;
  /** The key's state at the last `setInput`. */
  private pressed = false;
  private readonly queue: number[] = [];
  /** The ability's start and end broadcasts, which `DoActivate` and
   * `DoDeactivate` make (`OnDashStarted` / `Ended`, `OnManeuverAbilityStart`
   * / `End`, `OnMultiJumpStarted` / `Ended`). The legs listen
   * (mesh_pose/legs/robot_legs.ts). */
  onStarted: (() => void) | null = null;
  onEnded: (() => void) | null = null;
  /** `OnActivated` (`+0xb0`), and the character's ability-activated
   * delegate (`+0x1398`), which follows it in the same entry
   * (`0x1452cefe0`): the pilot talents listen. */
  onActivated: (() => void) | null = null;

  constructor(
    /** `InitialDuration`, before `InitialDurationChannel`. */
    readonly initialDuration: number,
    /** `Cooldown`, before `CooldownChannel`. */
    readonly cooldown: number
  ) {}

  /** `CustomCanActivateConditionsMet` (a BlueprintNativeEvent; no
   * Blueprint overrides it for the dash). */
  protected abstract customCanActivate(): boolean;
  /** `DoActivate` (vtable `+0x2d0`). */
  protected abstract doActivate(): void;
  /** `OnActiveStateStarted` (vtable `+0x2e8`). */
  protected abstract onActiveStateStarted(): void;
  /** `DoDeactivate` (vtable `+0x2c8`). */
  protected abstract doDeactivate(): void;

  /** `OnActiveStateEnded` (vtable `+0x370`); the base (`0x1452de110`)
   * zeroes the active time left. */
  protected onActiveStateEnded(): void {
    this.remaining = 0;
  }

  get isActive(): boolean {
    return this.state === 'active';
  }

  /** The state machine's transitions (a subclass with its own builder,
   * vtable `+0x380`, overrides them). */
  protected get transitions(): TransitionTable {
    return TRANSITIONS;
  }

  /** The state's "can activate" (state vtable `+0x18`): true in Idle only
   * (`0x140b9c1f0`); Inactive, Cast and Active answer false. */
  protected canActivateInState(): boolean {
    return this.state === 'idle';
  }

  /** What a subclass's Active state runs on entry before the generic
   * Active entry (`0x1452f36a0`); nothing in the base. */
  protected beforeActiveEnter(): void {}

  /** What a subclass's Inactive state runs on entry before the generic
   * Inactive entry (`0x1452f3a70`); nothing in the base. */
  protected beforeInactiveEnter(): void {}

  /** Time since the active state started, s (`0x1452e7e80`). */
  elapsed(): number {
    const duration = this.channels.initialDuration.apply(this.initialDuration);
    return duration > 0 ? f32(duration - this.remaining) : duration;
  }

  /** The ability's key: a press sets the activation flag (`0x1452cea20`)
   * and a release clears it (`0x1452dc2a0`), Enhanced Input's Started and
   * Completed. Only a change is written: Inactive's entry clears the flag,
   * and a key still held must not start the ability again. */
  setInput(held: boolean): void {
    if (held !== this.pressed) this.activationHeld = held;
    this.pressed = held;
  }

  /** The base tick (`0x145302250`): the current state's tick, then an
   * activation request (event 4) while the input flag is set. */
  protected baseTick(dt: number): void {
    this.stateTick(dt);
    if (this.activationHeld && this.canActivateInState() && !this.blocked)
      this.fire(4);
  }

  /** Start the cooldown (`0x145300730`). */
  protected startCooldown(seconds: number): void {
    this.cooldownDuration = this.cooldownMeasured
      ? f32(seconds)
      : this.channels.cooldown.apply(seconds);
    this.cooldownRemaining = this.cooldownDuration;
  }

  /** `GetCooldownDuration` (`0x1452e2750`): 0 when none was started. */
  currentCooldownDuration(): number {
    if (this.cooldownDuration > 0) return this.cooldownDuration;
    if (!(this.cooldownRemaining > 0)) return 0;
    const own = this.channels.cooldown.apply(this.cooldown);
    return Math.max(this.cooldownRemaining, own);
  }

  /** `AddRemainingCooldownTime` (`0x1452d0510`): at 0 or less the ability
   * is ready at once (event 1). */
  addRemainingCooldown(seconds: number): void {
    this.cooldownRemaining = f32(this.cooldownRemaining + f32(seconds));
    if (this.cooldownRemaining <= 0) this.fire(1);
  }

  /** End the ability (vtable `+0x330`, `0x1452deff0`): event 8. */
  end(): void {
    this.fire(8);
  }

  /** A new robot: Inactive without its entry, nothing running. */
  protected resetStates(): void {
    this.state = 'inactive';
    this.pressed = false;
    this.activationHeld = false;
    this.remaining = 0;
    this.cooldownRemaining = 0;
    this.cooldownDuration = 0;
    this.queue.length = 0;
  }

  // ---- Dispatch ----

  protected fire(event: number): void {
    this.queue.push(event);
    if (this.queue.length > 1) return;
    while (this.queue.length > 0) {
      const to = this.transitions[this.state][this.queue[0]];
      if (to) this.transition(to);
      this.queue.shift();
    }
  }

  private transition(to: AbilityState): void {
    if (to === this.state) return;
    this.exit(this.state);
    this.state = to;
    this.enter(to);
  }

  private enter(state: AbilityState): void {
    switch (state) {
      case 'inactive': // 0x1452f3a70
        this.beforeInactiveEnter();
        this.activationHeld = false;
        return;
      case 'idle': // 0x1452f39e0: a HUD notification only
        return;
      case 'cast': // 0x1452f3710: CastDuration 0
        this.fire(7);
        return;
      case 'active': // 0x1452f36a0 -> 0x1452cefe0
        this.beforeActiveEnter();
        this.doActivate();
        this.onStarted?.();
        this.onActivated?.();
        // 0x145300a80: the active time; 0 or less ends at once.
        this.remaining = this.channels.initialDuration.apply(
          this.initialDuration
        );
        if (this.remaining <= 0) this.end();
        // CooldownPolicy 0: the cooldown starts now (0x145300730; its
        // event 2 has no transition from Active).
        this.fire(2);
        this.startCooldown(this.cooldown);
        this.onActiveStateStarted();
        return;
    }
  }

  private exit(state: AbilityState): void {
    if (state === 'active') {
      // 0x1452f4700 -> 0x1452dc3d0
      this.doDeactivate();
      this.onEnded?.();
      this.onActiveStateEnded();
    }
  }

  // ---- State ticks ----

  /** The state that is current at the start ticks (vtable `+0x38`). */
  private stateTick(dt: number): void {
    const state = this.state;
    this.commonTick(dt);
    switch (state) {
      case 'inactive': // 0x145302160 (MaxCharges 0)
        if (this.cooldownRemaining <= 0 && this.customCanActivate())
          this.fire(1);
        return;
      case 'idle': // 0x145302120
        if (!this.customCanActivate()) this.fire(2);
        return;
      case 'cast': // 0x145301fa0: no cast time left
        this.fire(7);
        return;
      case 'active': // 0x145301ea0 itself
        return;
    }
  }

  /** Every state's shared tick (`0x145301ea0`): the active time, then the
   * cooldown through `CooldownSpeedChannel`. */
  private commonTick(dt: number): void {
    if (this.remaining > 0) {
      let left = f32(this.remaining - dt);
      if (left <= 0) left = 0;
      this.remaining = left;
      if (left <= 0) this.end();
    }
    if (this.cooldownRemaining > 0)
      this.cooldownRemaining = f32(
        this.cooldownRemaining - this.channels.cooldownSpeed.apply(dt)
      );
  }
}
