# Database build

Makes the SQLite database of a data release from what the Parser wrote and the latest state
snapshot. No pipeline runs it yet: it is part of the migration (`docs/migration-plan.md`,
phase 2). The tables are explained in `docs/schema.md`.

```bash
uv sync --all-packages --all-extras   # once, at the root
.venv/bin/python -m wrfdb_db_build \
    --parsed <the Parser's OUTPUT_DIR> --assets <assets.json of apps/textures> \
    --state <snapshot>.tar.gz \
    --release 2026-12-22.1 --manifest-id <Steam manifest id> --code-version <tag or commit> \
    --out <folder>
```

The Parser must have run with `ROBOT_IDS=chassis` and with the maps.

| Written to `--out`              | What it is                                                     |
| ------------------------------- | -------------------------------------------------------------- |
| `wrfdb-<release>.sqlite`        | the database                                                   |
| `state/<time>-<release>.tar.gz` | the new state, for the gate to upload if this release passes   |
| `report.json`                   | failed checks, notes, object counts, what changed in the state |

**A failed check does not fail the command.** It still writes the database and exits with 0; the
gate reads `failed` in the report (ADR-0014, G-0014-3). It exits with 1, and writes nothing, when
no sound database can be made: two objects with one id or one address, or a change that would break
published build codes.

## Where things are

| Module         | What it does                                                        |
| -------------- | ------------------------------------------------------------------- |
| `build`        | The whole build: reads, checks, writes, and checks what was written |
| `schema.sql`   | The tables                                                          |
| `refs`         | Finds the references between objects                                |
| `texts`        | Finds the strings that the objects use and that do not exist        |
| `images`       | Finds the images that the objects use and that have no file         |
| `names`        | Names, aliases and nicknames for the search index                   |
| `build_codes`  | Adds new modules to the build-code registry                         |
| `slug_history` | Keeps the slugs an object had before                                |
| `releases`     | Records new robots and the Steam build                              |
| `predictions`  | Predicts the next discount week and grades the past ones            |
| `shoulders`    | The stats behind the Site's shoulder comparison                     |

`build_codes`, `names` and `releases` come from the Data repository's `tools/wrfdb_data`, and
`predictions` from the Discount Visualizer. The live pipeline still runs those, so until the
cutover a change of a rule there belongs here too.

## Tests

`tools/ci/test_app.sh db-build` from the root. `test_published.py` builds a whole database from the
published data and compares it with the slugs, registry, names and shoulder profiles published
beside it. It needs the Data clone (`WRFDB_DATA_DIR` if it is not beside this repository).
