# Data schema: working specification

This is a living specification of two things: the shape of a parsed game object, and
the tables of the database built from those objects. It is edited as the design is
filled in. The reasons for its shape are in the ADRs and are not repeated here:

- object shape: [ADR-0011](adr/0011-object-shape-three-tiers.md)
- tables: [ADR-0010](adr/0010-database-schema.md)
- the file itself: [ADR-0009](adr/0009-data-store.md)

**State of this document (2026-12-31):** part 1 was agreed on 2026-10-10. Part 2 describes
what `apps/db-build` makes.

## Part 1. The shape of an object

### 1.1 Background

The Parser's current output mixes stable fields with raw game data. Example: `Ability`
(177 objects).

- The top level is small and stable: `id`, `name`, `description`, `cooldown`,
  `icon_path`, `targeting`, `ai`, `projectile_types`.
- `misc` holds 131 distinct raw Unreal property names, nested up to 10 levels, with
  separately parsed sub-structures mixed in.
- References are lifted out of the raw data by one-off code (for example
  `weapon_char_module_ref`, lifted from
  `misc.spawn_actor_action.ActorClass.WeaponInfos`), so whether a value sits at depth 1
  or depth 4 depends on whether someone wrote a special case.

### 1.2 The three tiers

| Tier | What goes there | Typing in the models | Storage |
|---|---|---|---|
| **1. Core** | Identity (`id`, name and description localization keys, icon and image paths); references to other objects; every value the Site, API or bot reads directly (`cooldown`, rarity, faction, class, ...) | Strict: fixed field names, real types | In the document; promoted to a column only when a real query needs it |
| **2. Open maps** | Containers with a stable shape but a changing key set, such as per-level stat maps (stat name to value) and scalar tables | Typed containers: `dict[str, float]`, `list[dict[str, float]]`, ... | JSON only. Possibly, later, a generic `object_stats(object_id, level, stat, value)` table if queries across objects (sort modules by damage) are wanted |
| **3. Detail** | Raw game-mechanic data: raw Unreal keys at any depth | `dict[str, Any]`: no promises | JSON only; never queried; at most shown in a "raw data" panel |

### 1.3 Rules

1. **Position depends on meaning, not on where the game put it.** A reference, or any
   value consumers read, is tier 1 and sits at the top level (or in a declared, shallow
   sub-object), however deep it was in the source. Lifting is a declared mapping from
   source path to output name, per field, extending the Parser's key maps. It is never
   one-off code.
2. **Every type has the same outline:**
   `{id, type, ...tier 1 fields..., <tier 2 maps>, detail: {...}}`.
   `misc` is renamed `detail` everywhere, and every type has one.
3. **Relationships do not depend on lifting.** The `refs` table is built by scanning
   the whole document for `OBJID_<Type>::<id>` strings at any depth, so a reference
   buried in `detail` still gets the dangling-reference check and reverse lookups.
4. **Shared sub-structures become their own objects.** A sub-structure (an actor or
   buff class, a curve, ...) that several objects share, or that a page would show or
   link to on its own, gets an id and its own type. Otherwise it stays inline in
   `detail`.

### 1.4 Validation and failure policy

A data release is stopped by an ERROR or CRITICAL log line, or by a failed gate check
([ADR-0014](adr/0014-swap-gate.md)).

| Change | Severity | Effect on a data release |
|---|---|---|
| Unknown raw key in the source | WARNING; the key passes into `detail` | does not block |
| Tier 1 field missing, wrong type, or otherwise failing its model | ERROR, automatic | blocks |
| Tier 2 container shape or value type wrong (a map becomes a list; a non-number where a number is expected) | ERROR, automatic | blocks |
| Tier 2 key set changes (a stat key appears or disappears inside an open map) | WARNING | does not block |
| Tier 3 (`detail`) changes of any kind | none, at most INFO | does not block |

Open points:

- The split for tier 2 (shape and type errors block; key-set changes warn) is an
  interpretation of "to an extent" and is unconfirmed (ADR-0011, G-0011-2).
- The Parser's `UNKNOWN_PROPERTY` log level is numbered above WARNING, and today no log
  level blocks a release. The rule must be stated as "ERROR and above", and existing
  error-level log calls classified, before it is switched on (ADR-0011, G-0011-1).

Validation runs at the end of parsing and again when the database is built.

### 1.5 Where the reshaping happens

- In the **Parser**, which already chooses output names. The Pydantic models
  (`packages/models`) are the shape the Parser must produce.
- The database build stays simple: it loads validated documents, extracts references
  and localizations, and fills promoted columns.
- Approving a new key changes meaning. Tier 1 and 2 changes are deliberate (a model
  change plus a Parser mapping). Tier 3 changes are parsing matters only, never
  contract changes.

### 1.6 Order of work

- **During the migration:** the models mirror today's output. Fields that consumers
  read are strict; `misc` is renamed `detail` and typed `dict[str, Any]`. Nothing else
  is reshaped. The fields consumers read are listed in
  [the inventory of 2026-12-30](research/2026-12-field-inventory.md); those that only the
  Site's drive mode reads stay loose for now and can be made strict later (ADR-0010,
  G-0010-5).
- **Module's stat maps are mixed today:** `module_scalars.levels.constants` and
  `levels.variables[]` hold numbers beside strings, lists, booleans and references. Their
  models declare `upgrade_cost_ref` and `scrap_rewards_refs` as fields and leave the other
  values untyped, not `dict[str, float]`, until Module is reshaped.
- **`misc` is named `detail`** in the Parser, the models, the published Data and drive mode
  since 2026-12-31.
- **After cutover:** one type per pull request (model, Parser mapping, consumers,
  promoted columns), ordered by consumer use: Module; then robots and presets; then
  Pilot and talents; then the rest. `Ability` is reshaped as module pages need it.

## Part 2. Database tables

A single SQLite file, rebuilt from scratch for every data release and opened read-only.
**The definitions are `apps/db-build/src/wrfdb_db_build/schema.sql`**; this part says what
they mean. Every table is `STRICT`. JSON is stored as text (ADR-0009, G-0009-2).

A reader opens the file with `open_database()` in `packages/common`, which refuses one that is
only partly written or has another schema version. After a change that a reader can notice, raise
`SCHEMA_VERSION` there.

### 2.1 `objects`

One row per parsed object.

| Column | Notes |
|---|---|
| `id` | the primary key, whatever the type: the build stops if two types share an id (ADR-0010, G-0010-2) |
| `type` | the object type name (for example `Module`, `VirtualBot`) |
| `slug` | the last part of the page's address; null for an object without a page. Unique within a type |
| `data` | the whole document as JSON |
| promoted columns | 2.8 |

### 2.2 `refs`

One row per reference, from every `OBJID_<Type>::<id>` at any depth in `data`: `source`,
`path`, `target_type`, `target`. `path` is a JSON path that SQLite reads
(`$.sockets[0].socket_type_ref`), so `data ->> path` gives the reference back. Where a
reference is itself the name of a field (`ShopCard.backgrounds`), the path is the field's, with
`#key` after it.

The target is not a foreign key: the build's reference check reports a target that does not
exist, or that is of another type.

### 2.3 `localizations`

`(namespace, key, lang, text)`. Twelve languages, 86 namespaces, about 96,000 rows.
Documents keep their keys; readers join in the language they want.

### 2.4 `search`

A full-text index (FTS5, trigram) over the names of every object that has a page:
`name`, `kind`, `lang`, `object_id`.

- `kind` is `name` (every language with a translation), `alias` or `nickname` (both English).
  An alias is another complete name (`Alpha Chassis`), and the first is the one to show; a
  nickname (`Marcus`) counts only when no object has that exact name.
- It finds candidates. The rules for choosing one are `NameIndex` in `packages/common`, as are the
  abbreviations (G-0010-4).
- Trigrams need three characters: a shorter query, as many Chinese and Japanese names are, needs
  `LIKE`.

### 2.5 `textures` and `files`

One row per image: `path` as the objects carry it, `width` and `height` of the full size, `hash`,
and `copy_128` and `copy_512`, 1 if that resized copy exists
([ADR-0020](adr/0020-assets-images-and-models.md)). An image's files in storage share the one hash:

| File | Name in storage |
|---|---|
| WebP | `textures<path>.<hash>.webp` |
| its copies | `textures<path>.<hash>.128.webp`, `textures<path>.<hash>.512.webp` |
| the PNG | `textures<path>.<hash>.png` |

`files` holds everything else in public storage, as `(path, hash)`: models, maps and Control Rigs,
by their path in the Parser's output. `Models/BP_Weapon_Alpha.0.json` is stored as
`Models/BP_Weapon_Alpha.0.<hash>.json`.

The Python code that makes these names is `assets.py` in `packages/models`.

### 2.6 State tables

Loaded on every build from the latest state snapshot in private object storage, an
archive with one JSON file per state table ([ADR-0012](adr/0012-accumulated-state.md)).
Nothing here is checked into the repository, and the database is never their only home. The
snapshot's own shape is `state.py` in `packages/models`.

| Table | What it holds |
|---|---|
| `build_code_registry` | one row, the registry as `packages/build-codes` reads it |
| `patch_manifests` | the Steam builds, by manifest id |
| `robot_releases` | when each robot came out, and with which build. A robot that left the game stays |
| `previous_slugs` | `(object_id, slug)`: the slugs an object had before, for the redirects ([ADR-0013](adr/0013-slugs-and-link-stability.md)). Only of objects that still have a page |
| `discount_weeks` | `week` is the day it starts; `announced` is the announcement's names, null for an imported week ([ADR-0017](adr/0017-discount-data.md)) |
| `discount_items` | `(week, object_id)`: the discounted modules |
| `predictions` | one document per week: the past ones with their result (`graded` = 1), and the next one |
| `prediction_accuracy` | one document per week predicted: how good the formula was at the time |

The news posts and the canary list stay in the snapshot.

### 2.7 `meta`

Key and value pairs: `schema_version`, `release`, `game_version`, `manifest_id`,
`code_version`, `built_at`, `min_sqlite_version`, and `complete`, which is written last.

### 2.8 Promoted columns

Added only when a list page, the API or the bot must filter or sort on a field. They are
stored generated columns, computed from `data` (G-0010-9). A reference is given as the id
alone, ready to join. So far: `character_type`, `faction`, `module_rarity`, `module_type`,
`module_group`, `pilot_class`, `pilot_type`, `personality`.

A robot's document has no faction: take that of its chassis, through `refs`. Many-to-many links
(module to tags, pilot to talents) come from `refs` too.

### 2.9 `shoulder_profiles`

One row per shoulder: its weight, light and heavy slots, and its stats at levels 1 to 13. The Site
groups shoulders with the same weight and slots. It replaces
`Analysis/shoulder_profiles.json`, the only thing the Site reads from the Parser's Analysis stage.

## Part 3. Files derived from the database

Some consumers do not query the database but read files generated from it. These are
not designed yet and are listed so that the list exists somewhere
(ADR-0009, G-0009-6; ADR-0021, G-0021-4):

- files the browser loads at run time, under `/data/` on the Site: the selected
  language's strings, the object tables the robot builder needs, the build-code
  registry, the slug map, the deploy record;
- the redirect file generated from slug history and the route table;
- TypeScript types and the OpenAPI description generated from the models
  (`packages/types`).
