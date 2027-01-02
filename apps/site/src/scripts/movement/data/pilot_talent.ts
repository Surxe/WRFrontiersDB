/**
 * Pilot talents (`Objects/PilotTalent.json`), each classified by what it
 * does to the robot's movement. Read from the talents' Blueprints and the
 * native code of build 5886399475557598571
 * (findings/movement-talents-2027-01-02.md, which has the reason for each;
 * findings/talent-buffs-2026-12-08.md for the speed buffs):
 *
 * - `robot`: it changes how the robot moves, its fuel or its chassis's
 *   abilities;
 * - `gear`: it changes a gear's primary and secondary parameters, so it
 *   moves the robot only through a gear that reads them for that. It runs
 *   on the gear's channels like the others. The Repulsor's push on its
 *   owner does not read them (data/repulsor_ability.ts);
 * - `none`: it does nothing to movement, and is listed with its reason.
 *
 * What a talent writes, with which operator, and what starts it are in its
 * Blueprint and not in the data, so they are in the table below; every
 * number (the stats, the lifetime, the policy, a boost's selectors) comes
 * from the data. The data's `buffs[].Modifiers` are the buff Blueprints'
 * defaults, which most talents overwrite as the buff attaches (Gas
 * Guzzler's reads Multiply 1.2 and runs as Grow 0.2).
 *
 * A talent the table does not know is an error, not a guess:
 * `talentProblems` lists them, and a test keeps it empty.
 */
import { refId, type AbilityPlacement } from './ability_mount';

type Raw = Record<string, unknown>;
type Table = Readonly<Record<string, unknown>>;

const f32 = Math.fround;

/** The float channels a talent writes: the character's
 * (`ESCharacterModifierType`: MaxSpeed 6, MaxAcceleration 7,
 * FuelRegenPerSecond 11, DashCostChannel 16), and those each ability has
 * (`USAbility +0x250`, `+0x268`, `+0x270`). */
export type TalentChannel =
  | 'MaxSpeed'
  | 'MaxAcceleration'
  | 'FuelRegenPerSecond'
  | 'DashCost'
  | 'AbilityCooldown'
  | 'AbilityPrimaryParameter'
  | 'AbilitySecondaryParameter';

/** `FSAbilitySelector`: an ability matches with one of the placements, on
 * a module with one of the tags (empty: any module that has tags). */
export interface AbilitySelector {
  placements: readonly AbilityPlacement[];
  moduleTags: readonly string[];
}

export interface TalentModifier {
  channel: TalentChannel;
  type: 'Multiply' | 'Grow';
  value: number;
  /** For an ability's channel: which abilities. Absent: all of them. */
  selectors?: readonly AbilitySelector[];
}

/**
 * What starts a talent:
 * - `always`: on from the end of the spawn lock, for good;
 * - `recharge`: Free acceleration's own class (rules/pilot_talents.ts);
 * - `gear-activated`: a gear whose module has one of `gearTags`;
 * - `assist`, `hit`: events the sim does not have; a caller fires them;
 * - `enemies-far`, `allies-near`: states the sim does not have; a caller
 *   holds them.
 */
export type TalentTriggerKind =
  | 'always'
  | 'recharge'
  | 'gear-activated'
  | 'assist'
  | 'hit'
  | 'enemies-far'
  | 'allies-near';

/** What a caller must do for each trigger: nothing, `press` (fire it once)
 * or `hold` (say whether it holds). */
export const TALENT_CONTROL: Readonly<
  Record<TalentTriggerKind, 'none' | 'press' | 'hold'>
> = {
  always: 'none',
  recharge: 'none',
  'gear-activated': 'none',
  assist: 'press',
  hit: 'press',
  'enemies-far': 'hold',
  'allies-near': 'hold',
};

export interface RunningTalentData {
  kind: 'robot' | 'gear';
  id: string;
  name: string;
  trigger: TalentTriggerKind;
  /** `gear-activated`: the trigger's `ModuleTags`. */
  gearTags: readonly string[];
  /** s the trigger stays shut after it fired (0: none); for `recharge`,
   * from the free dash to the next. */
  triggerCooldown: number;
  /** s from the trigger to the end (UE timer); null: for good; 0: it ends
   * with its trigger (a press: at once; a hold: when let go). */
  lifetime: number | null;
  /** Where the lifetime comes from, for labels. */
  lifetimeSource: string;
  /** `ESPilotTalentReactivationPolicy`: on a trigger while active, Ignore
   * keeps the running timer; Reactivate deactivates and activates again. */
  reactivation: 'Ignore' | 'Reactivate';
  /** On the channels while it is active. */
  modifiers: readonly TalentModifier[];
  /** `AddResource(Fuel, amount, bAdjustMax)` when it activates. */
  fuel: { amount: number; adjustMax: boolean } | null;
  /** When it activates, each ability on cooldown loses this share of its
   * whole cooldown (0: none). */
  cooldownCut: number;
  /** The stat its numbers come from, and its value. */
  stat: { id: string; value: number };
}

export interface InertTalentData {
  kind: 'none';
  id: string;
  name: string;
  why: string;
}

export type TalentData = RunningTalentData | InertTalentData;

const talentId = (key: string) => `DA_Talent_${key}.0`;

export const FRONTLINER = talentId('Ult_Idy');
export const IT_TAKES_TWO = talentId('Leader3');
export const FREE_ACCELERATION = talentId('Ult_Giancarlo');
export const SUPEREFFICIENCY = talentId('FortEvo3');
export const GAS_GUZZLER = talentId('Cautious2');
export const FUEL_THIEF = talentId('Sneaky1');
export const GEARHEAD = talentId('General1');
export const SYNERGIST = talentId('Handy3');
export const FAST_REFLEXES = talentId('Flanker3');
export const VANGUARD = talentId('Leader1');
export const GEAR_HACKER = talentId('Freecon1');
export const PARASITE_PROTOCOL = talentId('Sneaky3');

// ---- The table ----

/** A modifier's value from the stat, as the Blueprints compute it. */
const AS_IS = (stat: number) => stat;
const ONE_PLUS = (stat: number) => f32(1 + f32(stat));
const ONE_MINUS = (stat: number) => f32(1 - f32(stat));
const ZERO = () => 0;

interface ModifierRule {
  channel: TalentChannel;
  type: 'Multiply' | 'Grow';
  value: (stat: number) => number;
}

interface TalentRule {
  kind: 'robot' | 'gear';
  /** The `ModuleStat` its numbers come from (`DA_ModuleStat_<stat>.0`). */
  stat: string;
  trigger: TalentTriggerKind;
  gearTags?: readonly string[];
  /** The stat the trigger's cooldown comes from. */
  triggerCooldown?: string;
  /** `infinite`: `bIsInfinity`; `default`: the talent's `Lifetime`;
   * `duration`: its `BeginPlay` sets the Duration stat; `trigger`: none. */
  lifetime: 'infinite' | 'default' | 'duration' | 'trigger';
  modifiers?: readonly ModifierRule[];
  /** The modifiers go to the abilities the buff's `AbilitySelectors`
   * match (the data's); absent: to every ability. */
  selected?: boolean;
  /** Adds the stat as fuel; `adjustMax` raises the maximum too. */
  fuel?: { adjustMax: boolean };
  /** The stat is the share of its cooldown an ability loses. */
  cooldownCut?: boolean;
}

const grow = (channel: TalentChannel): ModifierRule => ({
  channel,
  type: 'Grow',
  value: AS_IS,
});
const multiply = (
  channel: TalentChannel,
  value: (stat: number) => number
): ModifierRule => ({ channel, type: 'Multiply', value });

/** "Boosts primary and secondary stats of <type> gear": one
 * `USAbilitiesModifierBuff` for good, Grow on both parameters. */
const GEAR_BOOST: TalentRule = {
  kind: 'gear',
  stat: 'AbilityParamBoost',
  trigger: 'always',
  lifetime: 'infinite',
  modifiers: [
    grow('AbilityPrimaryParameter'),
    grow('AbilitySecondaryParameter'),
  ],
  selected: true,
};

const RULES: Readonly<Record<string, TalentRule>> = {
  // BP_Buff_Ult_Idy_C: Modifiers {6: Grow, 7: Grow}. The trigger's tags:
  // every gear type, so the untagged chassis's abilities never start it.
  [FRONTLINER]: {
    kind: 'robot',
    stat: 'SpeedBoostTalents',
    trigger: 'gear-activated',
    gearTags: [
      'DA_Tag_AbilityType_Attacking.0',
      'DA_Tag_AbilityType_Defensive.0',
      'DA_Tag_AbilityType_Support.0',
      'DA_Tag_AbilityType_Movement.0',
    ],
    lifetime: 'default',
    modifiers: [grow('MaxSpeed'), grow('MaxAcceleration')],
  },
  // BP_Buff_Leader3_C: {6: Multiply, 7: Multiply}, 1 + the stat.
  [IT_TAKES_TWO]: {
    kind: 'robot',
    stat: 'SpeedBoostTalents',
    trigger: 'assist',
    lifetime: 'duration',
    modifiers: [
      multiply('MaxSpeed', ONE_PLUS),
      multiply('MaxAcceleration', ONE_PLUS),
    ],
  },
  // USGiancarloPilotTalent: Multiply 0 on DashCostChannel while it waits
  // for a dash, then a buff with the same for 2 s.
  [FREE_ACCELERATION]: {
    kind: 'robot',
    stat: 'Cooldown',
    trigger: 'recharge',
    triggerCooldown: 'Cooldown',
    lifetime: 'infinite',
    modifiers: [multiply('DashCost', ZERO)],
  },
  // OnActivate: AddResource(Fuel, FuelCapacity, bAdjustMax = true).
  [SUPEREFFICIENCY]: {
    kind: 'robot',
    stat: 'FuelCapacity',
    trigger: 'always',
    lifetime: 'infinite',
    fuel: { adjustMax: true },
  },
  // SAreaTrigger, NoOneInside; BP_Buff_Cautious2_C: {11: Grow}.
  [GAS_GUZZLER]: {
    kind: 'robot',
    stat: 'FuelRegenBoost',
    trigger: 'enemies-far',
    lifetime: 'trigger',
    modifiers: [grow('FuelRegenPerSecond')],
  },
  // SOutgoingDamageTrigger; OnActivate: AddResource(Fuel, FuelRegen, false).
  [FUEL_THIEF]: {
    kind: 'robot',
    stat: 'FuelRegen',
    trigger: 'hit',
    triggerCooldown: 'Cooldown',
    lifetime: 'trigger',
    fuel: { adjustMax: false },
  },
  // Every one of ASCharacter::Abilities, the chassis's too. The dash does
  // not show it in game (DASH_COOLDOWN_MEASURED).
  [GEARHEAD]: {
    kind: 'robot',
    stat: 'CooldownReduction',
    trigger: 'always',
    lifetime: 'infinite',
    modifiers: [multiply('AbilityCooldown', ONE_MINUS)],
  },
  [SYNERGIST]: {
    kind: 'robot',
    stat: 'CooldownReduction',
    trigger: 'assist',
    lifetime: 'trigger',
    cooldownCut: true,
  },
  [FAST_REFLEXES]: GEAR_BOOST,
  [talentId('Brawler3')]: GEAR_BOOST,
  [talentId('Tank3')]: GEAR_BOOST,
  [talentId('RSupport3')]: GEAR_BOOST,
  // SAreaTrigger, two allies inside; BP_Buff_Leader1_C: Multiply on the
  // primary parameter of every ability.
  [VANGUARD]: {
    kind: 'gear',
    stat: 'AbilityParamBoost',
    trigger: 'allies-near',
    lifetime: 'duration',
    modifiers: [multiply('AbilityPrimaryParameter', ONE_PLUS)],
  },
};

const DAMAGE_DEALT = 'damage dealt';
const DAMAGE_TAKEN = 'damage taken';
const SHIELD = 'the shield';
const ARMOR = 'armor repair';
const WEAPON = "the weapons' reload or rate of fire";
const SIGNATURE =
  'a stacking boost of the signature (torso) gear only, and the sim has none';

const NONE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries({
    Brave1: DAMAGE_DEALT,
    Brave2: SHIELD,
    Brave3: 'ammunition',
    Brawler1: DAMAGE_DEALT,
    Brawler2: SHIELD,
    Cautious1: DAMAGE_TAKEN,
    Cautious3: WEAPON,
    Flanker1: DAMAGE_DEALT,
    Flanker2: SHIELD,
    FortEvo1: ARMOR,
    FortEvo2: "the cycle gear's charge",
    Freecon1:
      "the damage parameters of gear; the Repulsor's push on its owner reads its level table",
    Freecon2: SHIELD,
    Freecon3: WEAPON,
    General2: DAMAGE_TAKEN,
    General3: WEAPON,
    Handy1: SHIELD,
    Handy2: DAMAGE_DEALT,
    Leader2: DAMAGE_DEALT,
    Madman1: DAMAGE_DEALT,
    Madman2: DAMAGE_DEALT,
    Madman3: DAMAGE_DEALT,
    Mayflower1: WEAPON,
    Mayflower2: DAMAGE_TAKEN,
    Mayflower3: SHIELD,
    RSupport1: DAMAGE_DEALT,
    RSupport2: SHIELD,
    Sneaky2: DAMAGE_TAKEN,
    Sneaky3: SIGNATURE,
    Tank1: DAMAGE_DEALT,
    Tank2: DAMAGE_TAKEN,
    Tortuga1: DAMAGE_DEALT,
    Tortuga2: WEAPON,
    Tortuga3: 'Titan points',
    Ult_Carmen: WEAPON,
    Ult_Cole: 'a visual effect',
    Ult_Common1: ARMOR,
    Ult_Common2: DAMAGE_TAKEN,
    Ult_Common3: WEAPON,
    Ult_Common4: SHIELD,
    Ult_Common5: DAMAGE_DEALT,
    Ult_Dredge: SIGNATURE,
    Ult_Duncan: SHIELD,
    Ult_Emma: 'spotting and damage dealt',
    Ult_Ever: DAMAGE_DEALT,
    Ult_Kate: 'damage reflected',
    Ult_Marcus: ARMOR,
    Ult_Sora: DAMAGE_DEALT,
  }).map(([key, why]) => [talentId(key), why])
);

// ---- Reading the data ----

function entry(table: Table, id: string): Raw {
  const e = table[id];
  if (!e || typeof e !== 'object')
    throw new Error(`${id}: not in PilotTalent.json`);
  return e as Raw;
}

function name(e: Raw, id: string): string {
  const n = (e.name as Raw | undefined)?.en;
  return typeof n === 'string' ? n : id;
}

const statId = (stat: string) => `DA_ModuleStat_${stat}.0`;

function stat(e: Raw, id: string, key: string): number {
  const stats = e.stats;
  if (!Array.isArray(stats)) throw new Error(`${id}.stats: missing`);
  const s = (stats as Raw[]).find((x) => refId(x.stat_ref) === statId(key));
  if (!s || typeof s.value !== 'number' || !Number.isFinite(s.value))
    throw new Error(`${id}: no ${statId(key)} stat`);
  return s.value;
}

function defaultLifetime(e: Raw, id: string): number {
  const v = (e.default_properties as Raw | undefined)?.Lifetime;
  if (typeof v !== 'number' || !Number.isFinite(v))
    throw new Error(`${id}.default_properties.Lifetime: missing`);
  return v;
}

/** The `AbilitySelectors` of the talent's buff. */
function buffSelectors(e: Raw, id: string): AbilitySelector[] {
  const buffs = e.buffs as Raw[] | undefined;
  const raw = buffs?.[0]?.AbilitySelectors;
  if (!Array.isArray(raw) || raw.length === 0)
    throw new Error(`${id}.buffs[0].AbilitySelectors: missing`);
  return (raw as Raw[]).map((s) => ({
    placements: (s.allowed_placement_types ?? []) as AbilityPlacement[],
    moduleTags: ((s.module_tags ?? []) as Raw[]).map((t) =>
      refId(t.module_tag_ref)
    ),
  }));
}

function lifetimeOf(
  rule: TalentRule,
  e: Raw,
  id: string
): { lifetime: number | null; lifetimeSource: string } {
  switch (rule.lifetime) {
    case 'infinite':
      return { lifetime: null, lifetimeSource: 'bIsInfinity' };
    case 'default':
      return {
        lifetime: defaultLifetime(e, id),
        lifetimeSource: 'default_properties.Lifetime',
      };
    case 'duration':
      return {
        lifetime: stat(e, id, 'Duration'),
        lifetimeSource: 'the Duration stat (BeginPlay SetLifetime)',
      };
    case 'trigger':
      return { lifetime: 0, lifetimeSource: 'none: ends with its trigger' };
  }
}

export function parseTalent(table: Table, id: string): TalentData {
  const e = entry(table, id);
  if (id in NONE) return { kind: 'none', id, name: name(e, id), why: NONE[id] };
  const rule = RULES[id];
  if (!rule)
    throw new Error(
      `${id} (${name(e, id)}): talent not classified; read it and add it to data/pilot_talent.ts`
    );
  const value = stat(e, id, rule.stat);
  const selectors = rule.selected ? buffSelectors(e, id) : undefined;
  return {
    kind: rule.kind,
    id,
    name: name(e, id),
    trigger: rule.trigger,
    gearTags: rule.gearTags ?? [],
    triggerCooldown: rule.triggerCooldown
      ? stat(e, id, rule.triggerCooldown)
      : 0,
    ...lifetimeOf(rule, e, id),
    reactivation:
      e.reactivation_policy === 'Reactivate' ? 'Reactivate' : 'Ignore',
    modifiers: (rule.modifiers ?? []).map((m) => ({
      channel: m.channel,
      type: m.type,
      value: m.value(value),
      ...(selectors ? { selectors } : {}),
    })),
    fuel: rule.fuel ? { amount: value, ...rule.fuel } : null,
    cooldownCut: rule.cooldownCut ? value : 0,
    stat: { id: statId(rule.stat), value },
  };
}

/** What a buff can write that this file has to know about. */
const MOVEMENT_MODIFIERS = new Set([
  'MaxSpeed',
  'MaxAcceleration',
  'FuelRegenPerSecond',
  'DashCostChannel',
  'Cooldown',
  'CooldownSpeed',
  'InitialDuration',
  'PrimaryParameter',
  'SecondaryParameter',
]);

/**
 * Where the data and the table above disagree, after a patch: a talent the
 * table does not know, one the data no longer has, or one classified as
 * `none` whose buff's published modifiers now reach movement.
 */
export function talentProblems(table: Table): string[] {
  const out: string[] = [];
  for (const id of Object.keys(table)) {
    const e = entry(table, id);
    if (!(id in RULES) && !(id in NONE))
      out.push(`${id} (${name(e, id)}): not classified`);
    if (!(id in NONE)) continue;
    for (const buff of (e.buffs ?? []) as Raw[])
      for (const m of (buff.Modifiers ?? []) as Raw[])
        if (MOVEMENT_MODIFIERS.has(String(m.what)))
          out.push(`${id} (${name(e, id)}): now writes ${String(m.what)}`);
  }
  for (const id of [...Object.keys(RULES), ...Object.keys(NONE)])
    if (!(id in table)) out.push(`${id}: no longer in PilotTalent.json`);
  return out;
}
