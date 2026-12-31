/** An `Ability.json` entry's raw game values: `detail`, or `misc` in Data published before the
 * Parser renamed it. TODO: drop `misc` once the published Data has `detail`
 * (docs/research/2026-12-model-draft.md). */
export function abilityDetail(
  entry: Readonly<Record<string, unknown>> | undefined
): Record<string, unknown> | undefined {
  return (entry?.detail ?? entry?.misc) as Record<string, unknown> | undefined;
}
