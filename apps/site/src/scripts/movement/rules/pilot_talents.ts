/**
 * The pilot's talents on a robot (data/pilot_talent.ts says what each one
 * writes). Static read of build 5886399475557598571
 * (findings/movement-talents-2027-01-02.md,
 * findings/talent-buffs-2026-12-08.md), `USPilotTalent` (vtable
 * `0x148ecbeb8`):
 *
 * - **The start.** The spawn lock's timer (`0x145587b60`) calls every
 *   talent's `BeginPlay` (`0x145542480`): one for good (`bIsInfinity`)
 *   activates there, the others bind their trigger. So no talent runs, and
 *   Superefficiency's fuel is not there, before the lock ends.
 * - **On a trigger** (`+0x338`, `0x14555c8e0`): if active, Ignore returns,
 *   Reactivate deactivates and activates again (`+0x300`, `+0x2f0`).
 *   Activation (`0x14553ed20`) starts a one-shot timer of `Lifetime`
 *   (`0x1455642c0`) and attaches the buffs; the talent's own stat is
 *   written into a buff after it is made and before it attaches
 *   (`0x1453de720`), so the buff's default never runs. A trigger that ends
 *   deactivates a talent without a lifetime (`+0x340`, `0x14555c970`).
 * - **The gear trigger** (`SAbilityActivatedTrigger`, `0x1456ba2a0`): the
 *   ability's placement is not General, and its module has one of the
 *   trigger's tags (`0x145527790`).
 * - **A boost of gear parameters** (`USAbilitiesModifierBuff`) joins the
 *   channels of the abilities its selectors match (`0x1453ea750`): the
 *   module has tags and they match, and the placement is one of the
 *   selector's. A chassis's ability fails both.
 * - **Order in a frame.** In the movement update (`0x14557a060`): buffs
 *   (Free acceleration's 2 s), fuel regeneration, abilities. Then
 *   `ASCharacter::Tick` (`0x1455a62e0`; the movement component ticks before
 *   its owner) ticks the talents and their triggers: areas, cooldowns. Then
 *   the world's timer manager ends lifetimes (its place is UE's usual
 *   order, not read).
 */
import { f32 } from '../math/vec';
import type {
  AbilitySelector,
  InertTalentData,
  RunningTalentData,
  TalentData,
  TalentModifier,
} from '../data/pilot_talent';
import { TALENT_CONTROL } from '../data/pilot_talent';
import type { ValueProvenance } from '../placeholders';
import type { BaseAbility } from './abilities/base_ability';
import type { GameplayResource } from './fuel';
import type { FloatChannel } from './stat_channel';
import type { TunedCharacterMovement } from './tuned_movement';

/** The robot's parts that talents write. */
export interface TalentHost {
  readonly movement: Pick<
    TunedCharacterMovement,
    'maxSpeedChannel' | 'maxAccelerationChannel'
  >;
  readonly fuel: GameplayResource;
  /** `DashCostChannel` (`ASCharacter+0xa58`). */
  readonly dashCostChannel: FloatChannel;
  /** `ASCharacter::Abilities`, but for the Jump Jet, which has no cooldown
   * and no parameters. */
  readonly talentAbilities: readonly BaseAbility[];
}

/** `FreeDashDuration` (`+0x15c`), its constructor's value (`0x145106340`);
 * the Blueprint sets none. */
export const FREE_DASH_DURATION = 2;

/** The engine's "nearly zero" on the talent's floats. */
const NEARLY_ZERO = 1e-8;

/** `0x1453ea750` for one selector: module tags, then placement. */
export function selectorMatches(
  s: AbilitySelector,
  ability: Pick<BaseAbility, 'mount'>
): boolean {
  const { placement, moduleTags } = ability.mount;
  if (moduleTags.length === 0) return false;
  const tagged =
    s.moduleTags.length === 0 ||
    s.moduleTags.some((tag) => moduleTags.includes(tag));
  return tagged && s.placements.includes(placement);
}

export class PilotTalent {
  active = false;
  /** Time left on the lifetime timer, s; null: no timer runs. */
  remaining: number | null = null;
  /** Activations since the robot spawned. */
  activations = 0;
  /** A caller holds the trigger's state (`enemies-far`: on by default, as
   * the sim has no enemies). */
  held: boolean;
  /** The trigger's state at the last tick. */
  private wasHeld = false;
  /** When the trigger shut itself, on the talents' clock; null: open. */
  private shutSince: number | null = null;

  constructor(
    protected readonly host: TalentHost,
    readonly data: RunningTalentData
  ) {
    this.held = this.heldByDefault;
  }

  private get heldByDefault(): boolean {
    return this.data.trigger === 'enemies-far';
  }

  /** `BeginPlay` (`0x145542480`). */
  begin(): void {
    if (this.data.trigger === 'always') this.trigger(0);
  }

  /** The talent's trigger fired at `now` on the talents' clock. */
  trigger(now: number): void {
    // A trigger with a cooldown stops itself as it fires (0x1456a6140).
    if (this.shutSince !== null) return;
    if (this.data.triggerCooldown > 0) this.shutSince = f32(now);
    if (this.active) {
      if (this.data.reactivation === 'Ignore') return;
      this.deactivate();
    }
    this.activate();
    // A fired event is over at once, and ends a talent with no lifetime.
    if (TALENT_CONTROL[this.data.trigger] === 'press') this.triggerEnded();
  }

  /** `+0x340` (`0x14555c970`). */
  protected triggerEnded(): void {
    if (this.active && this.data.lifetime !== null && this.data.lifetime <= 0)
      this.deactivate();
  }

  protected activate(): void {
    this.addModifiers(this.data.id);
    const { fuel, cooldownCut, lifetime } = this.data;
    if (fuel) this.host.fuel.add(fuel.amount, fuel.adjustMax);
    if (cooldownCut > 0) this.cutCooldowns(cooldownCut);
    this.active = true;
    this.remaining = lifetime !== null && lifetime > 0 ? lifetime : null;
    this.activations++;
  }

  deactivate(): void {
    this.removeModifiers(this.data.id);
    this.active = false;
    this.remaining = null;
  }

  /** Synergist's `OnActivate` (Blueprint): doubles, the sum a float. */
  private cutCooldowns(share: number): void {
    for (const a of this.host.talentAbilities)
      if (a.cooldownRemaining > 0)
        a.addRemainingCooldown(a.currentCooldownDuration() * (f32(share) * -1));
  }

  /** An ability of the robot was activated (only a gear trigger has
   * tags). */
  abilityActivated(ability: BaseAbility, now: number): void {
    const { placement, moduleTags } = ability.mount;
    if (placement === 'General') return;
    if (this.data.gearTags.some((tag) => moduleTags.includes(tag)))
      this.trigger(now);
  }

  /** The buffs' tick, in the movement update. */
  tickBuffs(_deltaSeconds: number): void {}

  /** The talent's tick (`+0x2d8`, `0x145568c00`): its trigger's. */
  tick(_deltaSeconds: number, now: number): void {
    // 0x1456c6500: open again once the cooldown has passed.
    if (
      this.shutSince !== null &&
      f32(this.shutSince + f32(this.data.triggerCooldown)) < now
    )
      this.shutSince = null;
    if (TALENT_CONTROL[this.data.trigger] !== 'hold') return;
    if (this.held === this.wasHeld) return;
    this.wasHeld = this.held;
    if (this.held) this.trigger(now);
    else this.triggerEnded();
  }

  /** The timer manager's tick (after the frame's movement). */
  tickTimer(deltaSeconds: number): void {
    if (this.remaining === null) return;
    this.remaining -= deltaSeconds;
    if (this.remaining <= 0) this.deactivate();
  }

  /** A new robot: nothing on, the trigger open. What a caller holds
   * stays. */
  reset(): void {
    this.deactivate();
    this.activations = 0;
    this.wasHeld = false;
    this.shutSince = null;
  }

  /** What it is doing, for the readout. */
  describe(): string {
    if (this.remaining !== null)
      return `on, ${this.remaining.toFixed(2)} s left`;
    if (this.active) return 'on';
    return this.data.lifetime === 0 && this.activations > 0
      ? `off, fired ${this.activations} times`
      : 'off';
  }

  // ---- Channels ----

  protected addModifiers(holder: string): void {
    for (const m of this.data.modifiers)
      for (const c of this.channelsOf(m)) c.set(holder, m);
  }

  protected removeModifiers(holder: string): void {
    for (const m of this.data.modifiers)
      for (const c of this.channelsOf(m)) c.delete(holder);
  }

  /** The channels a modifier joins (`0x1453e90e0` for the character's,
   * `0x1453e8b90` for the abilities'). */
  private channelsOf(m: TalentModifier): FloatChannel[] {
    const h = this.host;
    switch (m.channel) {
      case 'MaxSpeed':
        return [h.movement.maxSpeedChannel];
      case 'MaxAcceleration':
        return [h.movement.maxAccelerationChannel];
      case 'FuelRegenPerSecond':
        return [h.fuel.regenChannel];
      case 'DashCost':
        return [h.dashCostChannel];
      case 'AbilityCooldown':
        return this.selected(m).map((a) => a.channels.cooldown);
      case 'AbilityPrimaryParameter':
        return this.selected(m).map((a) => a.channels.primaryParameter);
      case 'AbilitySecondaryParameter':
        return this.selected(m).map((a) => a.channels.secondaryParameter);
    }
  }

  /** The abilities a modifier goes to. */
  private selected(m: TalentModifier): readonly BaseAbility[] {
    const { selectors } = m;
    return selectors
      ? this.host.talentAbilities.filter((a) =>
          selectors.some((s) => selectorMatches(s, a))
        )
      : this.host.talentAbilities;
  }
}

/**
 * Free acceleration (`USGiancarloPilotTalent`, vtable `0x148d97850`). While
 * it is ready it holds its modifier (Multiply 0 on DashCostChannel), so the
 * next dash, Vault or burst needs and uses no fuel. Their activation
 * (`OnAbilityActivated` `0x14510a770`, and the tick if one is running)
 * starts the cooldown, ends the talent and attaches a buff that holds the
 * same modifier for `FreeDashDuration`. When the cooldown has run out the
 * tick (`0x1455684f0`) activates it again.
 */
export class FreeAcceleration extends PilotTalent {
  /** Time to the next free dash, s (`+0x178`, float). */
  recharge = 0;
  /** The buff's elapsed time, s (`+0x3c`, float); null: no buff. */
  private buffElapsed: number | null = null;

  private get buffHolder(): string {
    return `${this.data.id} buff`;
  }

  /** The buff that keeps the running dash free is on. */
  get free(): boolean {
    return this.buffElapsed !== null;
  }

  override begin(): void {
    this.trigger(0);
  }

  /** Its `+0x178` is the cooldown, not a trigger's. */
  override trigger(_now: number): void {
    if (!this.active) this.activate();
  }

  override abilityActivated(ability: BaseAbility): void {
    if (this.active && ability.usesDashCost) this.consume();
  }

  /** `0x145547d20`. */
  private consume(): void {
    if (Math.abs(this.recharge) > NEARLY_ZERO) return;
    this.recharge = f32(this.data.triggerCooldown);
    this.addModifiers(this.buffHolder);
    this.buffElapsed = 0;
    this.deactivate();
  }

  /** `0x145407820`, `0x145407960`: a float clock that stops at the
   * lifetime. */
  override tickBuffs(deltaSeconds: number): void {
    if (this.buffElapsed === null) return;
    const left = f32(FREE_DASH_DURATION - this.buffElapsed);
    this.buffElapsed = f32(
      Math.min(f32(deltaSeconds), left) + this.buffElapsed
    );
    if (FREE_DASH_DURATION <= this.buffElapsed) this.endBuff();
  }

  private endBuff(): void {
    this.removeModifiers(this.buffHolder);
    this.buffElapsed = null;
  }

  /** `0x1455684f0`. */
  override tick(deltaSeconds: number, now: number): void {
    if (this.recharge > 0)
      this.recharge = Math.max(
        0,
        f32(this.recharge - Math.max(0, f32(deltaSeconds)))
      );
    if (this.recharge > NEARLY_ZERO) return;
    if (!this.active) this.trigger(now);
    if (this.host.talentAbilities.some((a) => a.usesDashCost && a.isActive))
      this.consume();
  }

  override reset(): void {
    super.reset();
    this.endBuff();
    this.recharge = 0;
  }

  override describe(): string {
    if (this.active) return 'ready';
    const left = `next in ${this.recharge.toFixed(2)} s`;
    return this.free ? `free now, ${left}` : left;
  }
}

export class PilotTalents {
  readonly running: readonly PilotTalent[];
  readonly inert: readonly InertTalentData[];
  /** The talents' `BeginPlay` has run. */
  private begun = false;
  /** Time since the robot spawned, s: what the triggers' cooldowns read as
   * the world's. */
  private time = 0;

  constructor(host: TalentHost, talents: readonly TalentData[]) {
    const running: PilotTalent[] = [];
    const inert: InertTalentData[] = [];
    for (const t of talents) {
      if (t.kind === 'none') inert.push(t);
      else if (t.trigger === 'recharge')
        running.push(new FreeAcceleration(host, t));
      else running.push(new PilotTalent(host, t));
    }
    this.running = running;
    this.inert = inert;
  }

  /** The end of the spawn lock (`0x145587b60`); again does nothing. */
  begin(): void {
    if (this.begun) return;
    this.begun = true;
    for (const t of this.running) t.begin();
  }

  /** An ability was activated (`OnActivated`). */
  abilityActivated(ability: BaseAbility): void {
    for (const t of this.running) t.abilityActivated(ability, this.time);
  }

  /** Fire a talent whose event the sim does not have (an assist, a hit on
   * an enemy). Nothing listens before the spawn lock ends. */
  trigger(id: string): void {
    const t = this.controlled(id, 'press');
    if (this.begun) t.trigger(this.time);
  }

  /** Say whether a state the sim does not have holds for a talent (no
   * enemies near, allies near). It acts at the end of the next update. */
  hold(id: string, on: boolean): void {
    this.controlled(id, 'hold').held = on;
  }

  private controlled(id: string, control: 'press' | 'hold'): PilotTalent {
    const t = this.get(id);
    if (!t) throw new Error(`${id}: not among the robot's running talents`);
    if (TALENT_CONTROL[t.data.trigger] !== control)
      throw new Error(
        `${id}: its trigger (${t.data.trigger}) is no ${control}`
      );
    return t;
  }

  get(id: string): PilotTalent | undefined {
    return this.running.find((x) => x.data.id === id);
  }

  /** The buffs' tick, first in the movement update (`0x14557a060`). */
  tickBuffs(deltaSeconds: number): void {
    for (const t of this.running) t.tickBuffs(deltaSeconds);
  }

  /** After the frame's movement: the talents' tick, then the lifetimes. */
  afterMovement(deltaSeconds: number): void {
    if (!this.begun) return;
    this.time += deltaSeconds;
    for (const t of this.running) t.tick(deltaSeconds, this.time);
    for (const t of this.running) t.tickTimer(deltaSeconds);
  }

  /** A new robot: nothing on, until `begin`. */
  reset(): void {
    for (const t of this.running) t.reset();
    this.begun = false;
    this.time = 0;
  }

  provenance(): ValueProvenance[] {
    return [
      ...this.running.map(
        (t): ValueProvenance => ({
          name: `Talent ${t.data.name}`,
          value: `${t.describe()}; ${effects(t.data)}`,
          source: 'finding',
          note: `PilotTalent.json ${t.data.id} (${t.data.stat.id} ${t.data.stat.value}; lifetime: ${t.data.lifetimeSource}); starts ${STARTS[t.data.trigger]}${t.data.kind === 'gear' ? '; moves the robot only through a gear that reads the parameter for it, and the Repulsor does not' : ''} (findings/movement-talents-2027-01-02.md)`,
        })
      ),
      ...this.inert.map(
        (t): ValueProvenance => ({
          name: `Talent ${t.name}`,
          value: 'no effect on movement',
          source: 'finding',
          note: `${t.id}: ${t.why} (findings/movement-talents-2027-01-02.md)`,
        })
      ),
    ];
  }
}

const STARTS: Readonly<Record<RunningTalentData['trigger'], string>> = {
  always: 'when the spawn lock ends, for good',
  recharge: 'ready; each dash, Vault or burst uses it up',
  'gear-activated':
    "on a gear's activation (the Repulsor's), not on the dash or a jump",
  assist: 'on an assist, which the sim does not have (a caller fires it)',
  hit: 'on a hit on an enemy, which the sim does not have (a caller fires it)',
  'enemies-far':
    'while no enemy is near; the sim has no enemies, so on unless a caller lets go',
  'allies-near':
    'when allies are near, which the sim does not have (a caller holds it)',
};

/** "MaxSpeed Grow 0.2, MaxAcceleration Grow 0.2 for 10 s, Reactivate". */
function effects(d: RunningTalentData): string {
  const parts = d.modifiers.map((m) => `${m.channel} ${m.type} ${m.value}`);
  if (d.fuel)
    parts.push(
      `${d.fuel.adjustMax ? 'maximum fuel' : 'fuel'} +${d.fuel.amount}`
    );
  if (d.cooldownCut > 0)
    parts.push(`cooldowns -${Math.round(100 * d.cooldownCut)} %`);
  const life = d.lifetime ? ` for ${d.lifetime} s, ${d.reactivation}` : '';
  const again = d.triggerCooldown ? `, again after ${d.triggerCooldown} s` : '';
  return parts.join(', ') + life + again;
}
