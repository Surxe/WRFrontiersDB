/**
 * The chassis drive mode drives, from `Objects/CharacterModule.json`:
 * every chassis module whose movement type is two-legged, four-legged
 * (FourLegs, FourLegsBig) or the monowheel (Helios). The list follows the
 * data each patch; only the movement types are written here.
 *
 * Kernel (Decker in game) names the two-legged movement type and carries
 * the four-legged abilities (Pneumatic Vault, Glide Thrusters); the takes
 * settle that it moves on that two-legged tuning
 * (findings/quad-monowheel-linux-2026-12-15.md section 5), so the data is
 * taken as it is: the robot's abilities come from `abilities_refs`
 * (data/chassis_abilities.ts), whatever its movement type.
 */

import { chassisName } from './chassis_anim';

const MOVEMENT_TYPE_PREFIX = 'OBJID_MovementType::';
/** The two-legged movement types (`DA_MovementType_TwoLegs_Agile.6`). */
const TWO_LEGGED_TYPE = /^DA_MovementType_TwoLegs/;
/** The four-legged movement types (`DA_MovementType_FourLegs.6`,
 * `DA_MovementType_FourLegsBig.6`). */
const FOUR_LEGGED_TYPE = /^DA_MovementType_FourLegs/;
/** The monowheel's (`DA_MovementType_Monowheel.5`). */
const MONOWHEEL_TYPE = /^DA_MovementType_Monowheel/;

/**
 * Two-legged in the data, with the four-legged abilities: in drive mode,
 * but not in `twoLeggedChassis` (the chassis with a Jump Jet and a dash).
 */
export const FOUR_LEGGED_ABILITIES: Readonly<Record<string, string>> = {
  Kernel:
    'two-legged tuning (DA_MovementType_TwoLegs_Agile) with the four-legged abilities, Pneumatic Vault and Glide Thrusters (findings/quad-monowheel-linux-2026-12-15.md section 5)',
};

/**
 * Four-legged in the data, not drivable: the Spider prototypes. None has a
 * torso of its own (no camera rig), their modules carry no localized name
 * (SpiderBig and Spider_V2 are `InvariantString` "Spider"), no take
 * covers them, and Spider's Jump Jet overrides the air control without the
 * boost fields, whose C++ defaults are unread (D35: not filled in).
 */
export const EXCLUDED_CHASSIS: Readonly<Record<string, string>> = {
  Spider:
    'a prototype: no torso of its own, and its Jump Jet overrides the air control without AirControlBoostMultiplier / Threshold (C++ defaults unread)',
  SpiderBig: 'a prototype ("Spider" in the data): no torso of its own',
  Spider_V2: 'a prototype ("Spider" in the data): no torso of its own',
};

function movementTypeOf(raw: unknown): string | null {
  const ref = (raw as { movement_type_ref?: unknown } | null)
    ?.movement_type_ref;
  return typeof ref === 'string' && ref.startsWith(MOVEMENT_TYPE_PREFIX)
    ? ref.slice(MOVEMENT_TYPE_PREFIX.length)
    : null;
}

function chassisWhere(
  characterModules: Readonly<Record<string, unknown>>,
  keep: (type: string, name: string) => boolean
): string[] {
  return Object.entries(characterModules)
    .filter(([id, raw]) => {
      const type = movementTypeOf(raw);
      const name = chassisName(id);
      return (
        type !== null &&
        name !== null &&
        !(name in EXCLUDED_CHASSIS) &&
        keep(type, name)
      );
    })
    .map(([id]) => id)
    .sort();
}

/** The ids of the two-legged chassis with the two-legged abilities (a
 * Jump Jet and a dash), sorted: Kernel is left out. */
export function twoLeggedChassis(
  characterModules: Readonly<Record<string, unknown>>
): string[] {
  return chassisWhere(
    characterModules,
    (type, name) =>
      TWO_LEGGED_TYPE.test(type) && !(name in FOUR_LEGGED_ABILITIES)
  );
}

/** The ids of the drivable four-legged chassis (FourLegs and
 * FourLegsBig, minus EXCLUDED_CHASSIS), sorted. */
export function fourLeggedChassis(
  characterModules: Readonly<Record<string, unknown>>
): string[] {
  return chassisWhere(characterModules, (type) => FOUR_LEGGED_TYPE.test(type));
}

/** The ids of the monowheel chassis, sorted. */
export function monowheelChassis(
  characterModules: Readonly<Record<string, unknown>>
): string[] {
  return chassisWhere(characterModules, (type) => MONOWHEEL_TYPE.test(type));
}

/** The ids of every drivable chassis, sorted: two-legged (Kernel
 * included), four-legged and the monowheel. */
export function drivableChassis(
  characterModules: Readonly<Record<string, unknown>>
): string[] {
  return chassisWhere(
    characterModules,
    (type) =>
      TWO_LEGGED_TYPE.test(type) ||
      FOUR_LEGGED_TYPE.test(type) ||
      MONOWHEEL_TYPE.test(type)
  );
}

/**
 * The chassis id a `chassis=` value names: a short name (`Loki`, any case)
 * or a full id (`BP_Module_Loki_Chassis.0`). Throws, naming the choices,
 * for anything else.
 */
export function resolveChassis(
  characterModules: Readonly<Record<string, unknown>>,
  value: string
): string {
  const drivable = drivableChassis(characterModules);
  const wanted = value.trim().toLowerCase();
  const found = drivable.find(
    (id) =>
      id.toLowerCase() === wanted || chassisName(id)?.toLowerCase() === wanted
  );
  if (found) return found;
  const asName = (chassisName(value.trim()) ?? wanted).toLowerCase();
  const excluded = Object.entries(EXCLUDED_CHASSIS).find(
    ([name]) => name.toLowerCase() === asName
  );
  if (excluded)
    throw new Error(`chassis=${value}: not drivable (${excluded[1]})`);
  const names = drivable.map((id) => chassisName(id) ?? id).join(', ');
  throw new Error(
    `chassis=${value}: no such drivable chassis (${drivable.length}: ${names})`
  );
}
