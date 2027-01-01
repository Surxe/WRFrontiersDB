# Parser

Parses the Exporter's JSON dump of War Robots Frontiers into the objects that
WRFrontiersDB-Data publishes and the Site (`apps/site`) renders. In the pipeline it
runs as the PARSE/PUSH stage of the **Orchestrator** (`apps/orchestrator`) after every
game patch. Nearly every patch adds data the parser has not seen, so this is the
one app that changes on every patch; the human process for that is
`apps/orchestrator/PATCH_DAY.md`, and the agent process is the
`patch-warnings` skill (`.claude/skills/patch-warnings/` at the root). Paths here are
relative to `apps/parser`; shared standards are in the root `AGENTS.md`.

## Layout

- `src/wrfdb_parser/run.py` - `python -m wrfdb_parser`; options from args > `.env` > defaults (`src/wrfdb_parser/options_schema.py`, see README).
- `src/wrfdb_parser/parse/parse.py` - parse order, then `to_file()` for every object type.
- `src/wrfdb_parser/parse/parsers/<type>.py` - one parser per object type. Each builds a
  `key_to_parser_function` map and hands it to `process_key_to_parser_function`.
- `src/wrfdb_parser/utils.py` - `process_key_to_parser_function`, path/asset helpers.
- `src/wrfdb_parser/parse/analysis.py`, `src/wrfdb_parser/parse/enrichment.py` - derived data after parsing.
- `src/wrfdb_parser/parse/maps/` - the 3D maps (`SHOULD_PARSE_MAPS`): `ueformat.py` (the one `.uemodel`
  reader, also used by `parsers/model.py`), `scene.py` / `bake.py` / `objectives.py` (the map
  export as mesh library + instances, and its gameplay objects), `collision_profiles.py` /
  `collision.py` (what a robot collides with, `Maps/<Map>.collision.bin`), `cook.py` (the GLBs,
  collision + pins under `Maps/`). The map list is `parsers/map.py`.
- `src/wrfdb_parser/parse/parsers/rig.py` - the legged chassis' Control Rigs (`Rigs/<rig_id>.json`), the bytecode programs the
  Site runs to pose the legs. An "uses functions the Site does not implement" error needs a Site change first; then add
  the function to `KNOWN_FUNCTIONS`.
- `src/wrfdb_parser/push/push.py` - push to the data repo (the pipeline does this; you never do).
- `tools/` - `patch_day.sh`, `warning_report.py`, `asset-viewer/`.

## Key maps: parse or skip

Every property of a parsed struct must appear in its map, or it logs an
unknown-property warning. Map values (full syntax in the
`process_key_to_parser_function` docstring):

- `"value"` - store as-is (snake_case attribute by default).
- a function (`p_actor_class`, `parse_colon_colon`, ...) - parse via that function.
- `(function, "name")` or a config dict - custom target / `DICT_ENTRY` placement.
- `None` - **deliberately skipped. Always add a `# reason` comment** (`# vfx`,
  `# audio`, `# voice line`, `# dupe data`, ...). These comments are the record of
  every past skip decision.

Decision rules, as established in past patch PRs:

- FX, VFX, sound/Wwise events, voice lines, meshes, materials, UI/targeting
  markers -> `None` with a reason.
- Gameplay scalars (damage, radius, duration, multipliers, counts, flags that
  change behaviour) -> `"value"`.
- References to buffs/actors (`*BuffClass`, `*ActorClass`, `WeaponModule`, ...)
  -> the matching parser (`p_actor_class` etc.), so their gameplay data is
  followed. Follow the reference in the export before deciding; an "FX-only"
  buff or an empty generic asset is a skip.
- Parameter names that only feed a VFX/material (`...Param` strings) -> `None`.
- When a new struct carries gameplay data under a new key, add a sub-parser
  next to its siblings rather than storing the raw dict.
- Unsure -> investigate in the export and ask; do not guess.

## Logging levels

The pipeline publishes whatever a completed parse produces; only an exception
stops it, and the data push with it. The run-report email counts lines per level,
so the level is how a problem gets noticed. Pick it by what the problem means for
the published data:

- **`raise`** - continuing would publish wrong data, or cannot continue at all.
- **`logger.error`** - the output is knowingly wrong or missing something that
  matters (a stat dropped for every module of a type, a computed value that fell
  back to a placeholder).
- **`logger.warning`** - something was not handled but the output is otherwise
  sound (an absent optional reference, a single odd record skipped).
- **`UNKNOWN_PROPERTY`** (custom, no 31, just above WARNING's 30) - only the
  unknown-property message of `utils.process_key_to_parser_function`: new game data
  neither parsed nor skipped yet. Counted apart from warnings.
- **`logger.info` / `debug` / `trace`** - progress and detail, never something a
  human needs to act on.

When a warning turns out to hide real data loss (it fires for many objects, or the
Site shows a gap), change that call to `logger.error` as part of the fix.

The unknown-property message names the owning object and the parser code that
owns the key map:

```
UNKNOWN_PROPERTY | utils:process_key_to_parser_function:470 - Ability BP_Module_Angler_Torso.1 has unknown property: 'ActorsType' of value '1' in ConfirmationAction [parser: src/wrfdb_parser/parse/parsers/ability.py:520 _p_targeting_action]
```

Module-level `p_*` helpers have no object of their own; the owner is then the
innermost `ParseObject` being parsed (tracked by `utils.parse_context`), or
`(no parse object)`. `tools/warning_report.py` parses this format - change both
together (tests: `tests/test_utils/test_process_key_to_parser_function.py`).

## Patch-day tools

Paths below are under `$WRF_ROOT` (see `tools/patch_day.sh`).

```bash
tools/patch_day.sh resolve [version] # "<version> <run-dir>" of the latest completed run; validates a given version
tools/patch_day.sh init <version>    # point the loop at a patch (writes .env, resets review repo)
tools/patch_day.sh parse             # scratch parse -> $WRF_ROOT/dev/parsed, sync review repo, write report
tools/patch_day.sh report            # grouped warnings for the latest scratch parse -> reports/latest.md
tools/patch_day.sh checkpoint "msg"  # accept a step: commit parser code (patch/<version>) + review repo, linked
tools/patch_day.sh status            # checkpoints + total diff vs pipeline baseline
tools/patch_day.sh viewer            # asset viewer for the patch's export, http://127.0.0.1:8765/

.venv/bin/python tools/warning_report.py [LOG|RUN_DIR]   # default: latest pipeline run; --stdout to print
```

- The **review repo** `$WRF_ROOT/dev/parsed-review` is a scratch git repo:
  commit `baseline` = the pipeline's parse of the patch, working tree = the latest
  scratch parse. `git -C $WRF_ROOT/dev/parsed-review diff` (or VS Code Source
  Control with the folder in the workspace) shows exactly what a parser change
  did to the output.
- `warning_report.py` groups a log into `error` / `warning` / `unknown-property`
  groups with counts, example values, the parser location, the export files to
  open, and viewer links. It marks groups NEW vs. the previous completed pipeline
  parse when one exists. It writes markdown to `reports/<name>.md` (gitignored;
  `pipeline_<run>.md` or `parse-<version>-<stamp>.md`) and copies it to
  `reports/latest.md` - the user keeps that open in VS Code's preview, and its links
  open the parser line and the export JSON. Read the file (it's small) rather than
  re-running with `--stdout`, so you and the user look at the same report.
- **Decisions** live in `$WRF_ROOT/decisions/<version>.json`, shared by every
  checkout and worktree - **outside the repository, which is public; never commit
  or push them** (the user may back them up separately). The report
  keeps the file in sync: each group (stable id `u-`/`w-`/`e-` + 8 hex) gets an
  entry, new ones as `undecided`; `proposal` / `reason` / `confidence` / `status`
  are written by you or the user (`proposed` -> `approved` | `deferred`), and the
  script moves `approved` -> `done` once a newer completed parse no longer has the
  group. Earlier versions' decisions for the same id show as `previous`. The
  report renders status + proposal per group, so `reports/latest.md` is also the
  patch's progress tracker. `--no-decisions` skips all of it.
- Pipeline exports live at `$WRF_ROOT/data/exports/<version>/WRFrontiers/Content/...`
  and its parsed output at `$WRF_ROOT/data/parsed/<version>/`; the pipeline keeps
  the 2 newest versions of both, so the previous patch's export and parsed output
  are there for comparison (except after the pipeline's first run on a machine).
  An object id `Foo.1` is element `[1]` of `Foo.json`.

## Rules

- **Read logs and exports in slices** - `warning_report.py`, `grep -n`, `jq`,
  `sed -n`. A parse log is ~5 MB and export files can be large; never read one whole.
- Scratch parses only (`tools/patch_day.sh parse`). Never run with
  `--should-push-data true`; publishing is the pipeline's job.
- Tests: `.venv/bin/python -m unittest discover -s tests -p "test_*.py"`. The
  suite passes clean on `main`; any failure is a regression. A new test directory
  needs an `__init__.py` or discover skips it.
- Name data by what it holds: `currency_id` (`DA_Module_AmmoFabricator.0`) and
  `currencies_ids` for a list; `currency_ref`
  (`OBJID_Currency::DA_Module_AmmoFabricator.0`) and `currencies_refs`. A dictionary
  that contains refs is named for the thing (`character_module_mounts`), with
  `*_ref` keys inside.
- Branch per patch: `patch/<version>`; PR body covering the properties
  handled, what was skipped and why, fixes, how it was verified.
