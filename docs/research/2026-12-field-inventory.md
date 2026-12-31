# G-0010-5: which fields consumers read (measured 2026-12-30)

**Status.** Measured on 2026-12-30 on the workstation, against Data version 2026-12-22, the
Site and bot at `6d931f8` and the Discount Visualizer at its `origin/main`. The scripts and
the results are in [`2026-12-field-inventory/`](2026-12-field-inventory/).

**Answer.** Consumers read 458 fields of 31 of the 50 object types. 167 of them, in 28 types,
are read by the Site's pages and viewers, the bot, the Discount Visualizer's backend or the
Data repository's index tools. The other 291 are read only by the Site's drive mode.

- [`fields.md`](2026-12-field-inventory/fields.md): the list, one table per type.
- [`fields.json`](2026-12-field-inventory/fields.json): the same for a program, with the
  source files that read each field and the keys read from open maps.
- [`never-present.json`](2026-12-field-inventory/never-present.json): fields a consumer asks
  for that no object has today.

## Method

Each consumer was run over the real data with every parsed object wrapped in a recorder (a
`Proxy` in JavaScript, a `dict` subclass in Python) that notes the type, the path, whether the
field was there, and the source file that read it. Searching the source would have missed
much: the movement code reads through helpers that take the key as a string.

| Consumer | How it was run |
| --- | --- |
| `site-pages` | A full `astro build` (691 pages) |
| `site-browser` | The Site's test suites, which run its browser code on the real data, and the screenshot scenarios for `/models` and `/maps`, drive mode included, in Chromium |
| `bot` | The lookup index with and without the Site's descriptions, and a build with every module |
| `dv-backend` | Steps 1 and 2 on every known name, and the grids and predictions of all archived weeks |
| `data-tools` | The six index commands of `tools/wrfdb_data`, which `db-build` takes over |

As a check, the TypeScript compiler listed every property of a type in `apps/site/src/types/`
that Site code names. It found none that the runs had not also read.

`run.sh <scratch directory>` repeats all of it in about six minutes. It works in a scratch
worktree with `site.patch` applied, and changes neither this checkout nor the others.

## How to read the list

- **Present** counts the places where the field could be: `99 of 164` means its parent was
  there 164 times. Parents that can themselves be absent are named after it.
- A `text` is a localization key object (`Key`, `TableNamespace`, `en`, `InvariantString`); a
  `curve` is an Unreal curve (`EditorCurveData`). Both are one entry.
- `{key}` stands for the changing keys of an open map (tier 2 in ADR-0011).
- `ObjectPageScripts.astro` copies the whole object into each page for the browser console.
  That is not counted as reading.

## Findings

Findings 1 and 2, and the bot's part of 3, were fixed with this inventory. Findings 4 and 5 are
rules for `packages/models` (`docs/schema.md`, 1.6).

1. **Module category pages list no modules.** `pages/module_categories/[slug].astro` filters on
   `Module.module_category_ref`, which no Module has; the category is on its ModuleType. All
   five pages are affected, on wrf-db.info too.
2. **The Site's `CharacterModule` type is wrong.** It declares `module_scalar`; the data and the
   code that reads it say `module_scaler`.
3. **`Pilot.last_name` does not exist.** The bot and the index tools ask for it before
   `second_name`. The maintainer recalls that older versions used the other name, which would
   explain the fallback; a search of the Data and Parser history for it found nothing. The bot
   no longer reads `last_name`, so it could not name pilots from such data.
4. **Open maps on Module are not maps of numbers.** `levels.constants` and
   `levels.variables[]` also hold strings, lists and booleans (`upgrade_cost_ref`,
   `scrap_rewards_refs`), so `dict[str, float]` would reject them. The references need fields of
   their own beside the map.
5. **Drive mode reads 66 fields inside `Ability.misc`**, the part that becomes the untyped
   `detail`. No other consumer reads inside `misc`. The rename therefore changes the Parser
   and drive mode together.
6. **19 types are read by none of these consumers**, among them the largest, `ScrapReward`
   and `UpgradeCost`.

## Not covered

- The Discount Visualizer's frontend, which merges into the Site in phase 4. It reads at least
  `ShopCard` and `RarityUpgradeCost`, which are among the 19.
- Files outside `Objects/`: `Analysis/`, `Localization/`, `Maps/`, `Models/`, `Rigs/`, `index/`.
- A field read only for data that does not exist today, unless it is in `never-present.json`.

## Decided: drive mode's data is loose for now

A strict field that fails its model stops the data release (ADR-0011). Drive mode is reached
only with `?drive=1`, and it already fails with a message when a value it needs is missing. So
its 291 fields are not strict; they can be made so later (ADR-0010, G-0010-5).
