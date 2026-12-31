/**
 * The four-legged chassis's Glide Thrusters (`USMultiJumpAbility`) entry in
 * `Objects/Ability.json` (Parser change of 2026-12-15,
 * findings/parser-glide-actions-2026-12-15.md; 4L-3,
 * findings/4l-3-glide-2026-12-16.md):
 * - `detail.GroundAction` / `detail.InAirAction`: the two
 *   `USMultiJumpImpulseAction`s (curves by vertical speed, `Duration`,
 *   `FuelUsageOnStart`, `FuelUsagePerSecond`, `NumCharges`), the C++
 *   defaults already filled in by the Parser;
 * - the ability's own fields, where cooked data omits one equal to the C++
 *   default, so an absent field is the `USMultiJumpAbility` constructor's
 *   value (`0x14530dcb0`), listed in `defaulted`. Kernel, Norna and Spire
 *   store no penalty array and no regen delay;
 * - the air control its setup (`0x145325fc0`) copies into the movement
 *   component once when `bOverrideAirControl` is set, as the Jump Jet's
 *   does (`0x145325ef0`).
 *
 * The chassis lists its abilities in `CharacterModule.json`
 * `abilities_refs`; Glide Thrusters is the one with `GroundAction`.
 */

import { abilityDetail } from './ability_detail';
import { parseRichCurve, type RichCurve } from './rich_curve';
import type { JetpackAirControl } from './jump_ability';

const ABILITY_PREFIX = 'OBJID_Ability::';

type Raw = Record<string, unknown>;

/** `USMultiJumpAbility` constructor defaults (`0x14530dcb0`,
 * findings/parser-glide-actions-2026-12-15.md), for omitted fields. */
export const MULTI_JUMP_CPP_DEFAULTS = {
  InAirJumpFuelCostPenaltyByNum: [] as readonly number[],
  AfterJumpFuelRegenerationDelay: 0,
  DelayBetweenActions: 0.3,
  WalkingModeBlockingTime: 1.5,
  bOverrideAirControl: false,
} as const;

/** One `USMultiJumpImpulseAction` (size `0x158`). */
export interface MultiJumpActionData {
  /** `StartImpulseDependedOnVerticalVelocity` (`+0x28`): the start impulse
   * (UE impulse units, divided by Mass) by vertical speed, cm/s. */
  startImpulse: RichCurve;
  /** `ContinuousForceDependOnVerticalVelocity` (`+0xb0`): the force (UE
   * force units, divided by Mass) by vertical speed while active. */
  continuousForce: RichCurve;
  /** `+0x138`, s. */
  duration: number;
  /** `+0x13c`: paid at the start (times the penalty in the air). */
  fuelUsageOnStart: number;
  /** `+0x140`: drained while active. */
  fuelUsagePerSecond: number;
  /** `+0x144`: 0 = unlimited. */
  numCharges: number;
}

export interface MultiJumpData {
  /** The ability entry's id, for labels. */
  id: string;
  groundAction: MultiJumpActionData;
  inAirAction: MultiJumpActionData;
  /** `InAirJumpFuelCostPenaltyByNum` (`+0x468`, TArray<int32>). */
  inAirJumpFuelCostPenaltyByNum: readonly number[];
  /** `+0x478`, s; 0: regeneration never blocked. */
  afterJumpFuelRegenerationDelay: number;
  /** `+0x47c`, s. */
  delayBetweenActions: number;
  /** `+0x480`, s; never stored in this build (C++ 1.5). */
  walkingModeBlockingTime: number;
  airControl: JetpackAirControl;
  /** Ability fields absent from the entry, taken from the C++ constructor. */
  defaulted: string[];
}

/** The Glide Thrusters entry of chassis `chassisId`, or null when the
 * chassis has none (two-legged chassis). Fails loudly on more than one. */
export function findMultiJumpEntry(
  abilities: Readonly<Record<string, unknown>>,
  characterModules: Readonly<Record<string, unknown>>,
  chassisId: string
): { id: string; detail: Raw } | null {
  const chassis = characterModules[chassisId] as Raw | undefined;
  if (!chassis)
    throw new Error(`Chassis ${chassisId}: not in CharacterModule.json`);
  const refs = chassis.abilities_refs;
  if (!Array.isArray(refs))
    throw new Error(`Chassis ${chassisId}: no abilities_refs`);
  const found: { id: string; detail: Raw }[] = [];
  for (const ref of refs) {
    if (typeof ref !== 'string' || !ref.startsWith(ABILITY_PREFIX)) continue;
    const id = ref.slice(ABILITY_PREFIX.length);
    const entry = abilities[id] as Raw | undefined;
    if (!entry)
      throw new Error(`Chassis ${chassisId}: ${id} not in Ability.json`);
    const detail = abilityDetail(entry);
    if (detail && typeof detail === 'object' && 'GroundAction' in detail)
      found.push({ id, detail });
  }
  if (found.length > 1)
    throw new Error(
      `Chassis ${chassisId}: ${found.length} Glide Thrusters entries (abilities with GroundAction), expected at most 1`
    );
  return found[0] ?? null;
}

function parseAction(raw: unknown, where: string): MultiJumpActionData {
  if (!raw || typeof raw !== 'object')
    throw new Error(`${where}: missing (re-run the Parser, PR #35)`);
  const a = raw as Raw;
  const num = (field: string): number => {
    const value = a[field];
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new Error(`${where}.${field}: missing or not a number`);
    return value;
  };
  const curve = (field: string): RichCurve => {
    const value = a[field] as Raw | undefined;
    if (!value || typeof value !== 'object' || !value.EditorCurveData)
      throw new Error(`${where}.${field}: no EditorCurveData`);
    return parseRichCurve(
      { EditorCurveData: value.EditorCurveData },
      `${where}.${field}`
    );
  };
  return {
    startImpulse: curve('StartImpulseDependedOnVerticalVelocity'),
    continuousForce: curve('ContinuousForceDependOnVerticalVelocity'),
    duration: num('Duration'),
    fuelUsageOnStart: num('FuelUsageOnStart'),
    fuelUsagePerSecond: num('FuelUsagePerSecond'),
    numCharges: num('NumCharges'),
  };
}

/** The chassis's Glide Thrusters, or null when it has none. */
export function parseMultiJump(
  abilities: Readonly<Record<string, unknown>>,
  characterModules: Readonly<Record<string, unknown>>,
  chassisId: string
): MultiJumpData | null {
  const found = findMultiJumpEntry(abilities, characterModules, chassisId);
  if (!found) return null;
  const { id, detail } = found;
  const where = `Ability.json ${id}.detail`;
  const defaulted: string[] = [];
  const num = (
    field:
      | 'AfterJumpFuelRegenerationDelay'
      | 'DelayBetweenActions'
      | 'WalkingModeBlockingTime'
  ): number => {
    const value = detail[field];
    if (value === undefined) {
      defaulted.push(field);
      return MULTI_JUMP_CPP_DEFAULTS[field];
    }
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new Error(`${where}.${field}: not a number`);
    return value;
  };
  let penalty: readonly number[];
  const rawPenalty = detail.InAirJumpFuelCostPenaltyByNum;
  if (rawPenalty === undefined) {
    defaulted.push('InAirJumpFuelCostPenaltyByNum');
    penalty = MULTI_JUMP_CPP_DEFAULTS.InAirJumpFuelCostPenaltyByNum;
  } else if (
    Array.isArray(rawPenalty) &&
    rawPenalty.every((v) => Number.isInteger(v))
  ) {
    penalty = rawPenalty as number[];
  } else {
    throw new Error(
      `${where}.InAirJumpFuelCostPenaltyByNum: not an array of integers`
    );
  }
  const override = detail.bOverrideAirControl;
  if (override === undefined) defaulted.push('bOverrideAirControl');
  const airNum = (field: string): number => {
    const value = detail[field];
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new Error(`${where}.${field}: missing or not a number`);
    return value;
  };
  const airControl: JetpackAirControl =
    override === true
      ? {
          id,
          overrideAirControl: true,
          airControl: airNum('AirControl'),
          airControlBoostMultiplier: airNum('AirControlBoostMultiplier'),
          airControlBoostVelocityThreshold: airNum(
            'AirControlBoostVelocityThreshold'
          ),
        }
      : {
          id,
          overrideAirControl: false,
          airControl: 0,
          airControlBoostMultiplier: 0,
          airControlBoostVelocityThreshold: 0,
        };
  return {
    id,
    groundAction: parseAction(detail.GroundAction, `${where}.GroundAction`),
    inAirAction: parseAction(detail.InAirAction, `${where}.InAirAction`),
    inAirJumpFuelCostPenaltyByNum: penalty,
    afterJumpFuelRegenerationDelay: num('AfterJumpFuelRegenerationDelay'),
    delayBetweenActions: num('DelayBetweenActions'),
    walkingModeBlockingTime: num('WalkingModeBlockingTime'),
    airControl,
    defaulted,
  };
}
