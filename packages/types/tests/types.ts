// Compiled, never run (`npm run check`): what the generated types must accept and refuse. A
// `@ts-expect-error` line that has no error fails the check.
import type {
  BotAIPreset,
  Module,
  ModuleStat,
  StatValues,
} from '../openapi.ts';

export function reads(module: Module, stat: ModuleStat, values: StatValues) {
  const id: string = module.id;
  const mounts: string[] = module.character_module_mounts.map((m) => m.mount);
  // The values of a stat map are not typed, its declared fields are.
  const value: unknown = values['Armor'];
  const cost: string | undefined = values.upgrade_cost_ref;

  // @ts-expect-error a field that some objects lack can be undefined
  const name: string = module.name.en;
  // @ts-expect-error a field the models do not declare
  const typo = module.nmae;
  // @ts-expect-error a field the models do not check is unknown
  const more: boolean = stat.more_is_better;

  return { id, mounts, value, cost, name, typo, more };
}

// @ts-expect-error `short_key` is on every stat
export const incomplete: ModuleStat = { id: 'S' };
export const complete: ModuleStat = { id: 'S', short_key: 'Armor' };

// The names are the models', capitals included.
export type SameName = BotAIPreset['id'];
