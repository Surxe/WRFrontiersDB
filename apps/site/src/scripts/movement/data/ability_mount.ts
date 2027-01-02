/**
 * How an ability sits on its robot: its placement and its module's tags,
 * which the pilot talents' selectors match (`0x1453ea750`, rules/
 * pilot_talents.ts; findings/movement-talents-2027-01-02.md).
 *
 * `USAbility::PlacementType` (`+0x199`) is written when the module grants
 * the ability (`0x145527370` -> `0x1452fe870`), from the module's type by
 * `BP_GameInstance`'s `MatchingModuleTypeWithAbilityType`; a type that is
 * not in the map gives General. The map is not in the published data, so it
 * is copied here (exports of 2026-11-05).
 */
type Raw = Record<string, unknown>;

/** `ESAbilityPlacementType` (without its unused None). */
export type AbilityPlacement =
  | 'General'
  | 'Signature'
  | 'Consumable'
  | 'Chargeable';

export interface AbilityMount {
  placement: AbilityPlacement;
  /** The module's tags (`ModuleTag.json` ids); a chassis has none. */
  moduleTags: readonly string[];
}

/** `MatchingModuleTypeWithAbilityType`, by `ModuleType.json` id. */
const PLACEMENT_BY_MODULE_TYPE: Readonly<Record<string, AbilityPlacement>> = {
  'DA_ModuleType_Torso.0': 'Signature',
  'DA_ModuleType_Ability3.0': 'Consumable',
  'DA_ModuleType_Ability4.0': 'Chargeable',
};

/** A chassis's ability: its module type is not in the map, and no chassis
 * module carries tags. */
export const CHASSIS_MOUNT: AbilityMount = {
  placement: 'General',
  moduleTags: [],
};

/** The id of an `OBJID_<Type>::<id>` reference. */
export const refId = (ref: unknown): string => String(ref).split('::').pop()!;

/** The mount of an ability granted by a `Module.json` entry. */
export function moduleMount(module: Raw): AbilityMount {
  const tags = module.module_tags_refs;
  return {
    placement:
      PLACEMENT_BY_MODULE_TYPE[refId(module.module_type_ref)] ?? 'General',
    moduleTags: Array.isArray(tags) ? tags.map(refId) : [],
  };
}
