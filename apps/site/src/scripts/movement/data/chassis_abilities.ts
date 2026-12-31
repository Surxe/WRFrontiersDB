/**
 * A chassis's movement abilities in the order the game ticks them: its
 * `abilities_refs` in `CharacterModule.json`, which is the chassis
 * Blueprint's `Abilities` array. The chassis module adds that array to
 * `ASCharacter::Abilities` in index order (`0x145527370` ->
 * `0x145578b10`), and `CharacterMovementUpdated` (`0x14557a060`) ticks
 * them in that order (rules/robot_character.ts).
 *
 * Each entry is recognised by the fields its class exports, as the
 * per-ability parsers do: `JumpTime` (the Jump Jet, `USJetpackAbility`),
 * `Actions` (Dash Thrusters), `GroundAction` (Glide Thrusters,
 * `USMultiJumpAbility`), `LevitationHeight` (Pneumatic Vault,
 * `USManeuverAbility`), `MaxSpeedMultiplier` (Throttle Burst,
 * `USNitroAbility`). Anything else is listed as not ported, with its
 * name, so drive mode can say what the robot lacks.
 */
import { abilityDetail } from './ability_detail';
import {
  parseJetpack,
  type JetpackAirControl,
  type JetpackData,
} from './jump_ability';
import { parseDash, type DashData } from './dash_ability';
import { parseMultiJump, type MultiJumpData } from './multi_jump_ability';
import { parseBurst, type BurstData } from './burst_ability';
import { parseVault, type VaultData } from './vault_ability';

const ABILITY_PREFIX = 'OBJID_Ability::';

type Raw = Record<string, unknown>;

export type ChassisAbilityData =
  | { kind: 'jetpack'; data: JetpackData }
  | { kind: 'dash'; data: DashData }
  | { kind: 'glide'; data: MultiJumpData }
  | { kind: 'vault'; data: VaultData }
  | { kind: 'burst'; data: BurstData }
  | {
      kind: 'unported';
      /** The ability entry's id. */
      id: string;
      /** Its English name (`name.en`), or the id. */
      name: string;
    };

/** The chassis's abilities, in `abilities_refs` order. */
export function parseChassisAbilities(
  abilities: Readonly<Record<string, unknown>>,
  characterModules: Readonly<Record<string, unknown>>,
  chassisId: string
): ChassisAbilityData[] {
  const chassis = characterModules[chassisId] as Raw | undefined;
  if (!chassis)
    throw new Error(`Chassis ${chassisId}: not in CharacterModule.json`);
  const refs = chassis.abilities_refs;
  if (!Array.isArray(refs))
    throw new Error(`Chassis ${chassisId}: no abilities_refs`);
  const out: ChassisAbilityData[] = [];
  for (const ref of refs) {
    if (typeof ref !== 'string' || !ref.startsWith(ABILITY_PREFIX)) continue;
    const id = ref.slice(ABILITY_PREFIX.length);
    const entry = abilities[id] as Raw | undefined;
    if (!entry)
      throw new Error(`Chassis ${chassisId}: ${id} not in Ability.json`);
    const detail = abilityDetail(entry) ?? {};
    // Each parser checks that the chassis has exactly one entry of its
    // kind (at most one Glide), so the kinds below cannot repeat.
    if ('JumpTime' in detail)
      out.push({
        kind: 'jetpack',
        data: parseJetpack(abilities, characterModules, chassisId),
      });
    else if ('Actions' in detail)
      out.push({
        kind: 'dash',
        data: parseDash(abilities, characterModules, chassisId),
      });
    else if ('GroundAction' in detail) {
      const data = parseMultiJump(abilities, characterModules, chassisId);
      if (!data) throw new Error(`Chassis ${chassisId}: ${id} not parsed`);
      out.push({ kind: 'glide', data });
    } else if ('LevitationHeight' in detail) {
      if (out.some((a) => a.kind === 'vault'))
        throw new Error(`Chassis ${chassisId}: more than one Pneumatic Vault`);
      out.push({ kind: 'vault', data: parseVault(id, detail) });
    } else if ('MaxSpeedMultiplier' in detail) {
      if (out.some((a) => a.kind === 'burst'))
        throw new Error(`Chassis ${chassisId}: more than one Throttle Burst`);
      out.push({ kind: 'burst', data: parseBurst(id, detail) });
    } else {
      const name = (entry.name as { en?: unknown } | undefined)?.en;
      out.push({
        kind: 'unported',
        id,
        name: typeof name === 'string' ? name : id,
      });
    }
  }
  return out;
}

/** The air control the chassis's setup copies into the CMC: its Jump
 * Jet's, or its Glide Thrusters' (both setups copy the same three fields,
 * findings/4l-3-glide-2026-12-16.md 2.3). Throws when it has neither. */
export function chassisAirControl(
  list: readonly ChassisAbilityData[],
  chassisId: string
): JetpackAirControl {
  for (const a of list) {
    if (a.kind === 'jetpack') return a.data.airControl;
    if (a.kind === 'glide') return a.data.airControl;
  }
  throw new Error(
    `Chassis ${chassisId}: no Jump Jet or Glide Thrusters for the air control`
  );
}
