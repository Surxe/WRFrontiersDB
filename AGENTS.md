# WRFrontiersDB

The War Robots Frontiers data pipeline and everything that shows its data. Each app has its
own README; an app's `AGENTS.md`, where it has one, holds what an agent must know there.

`AGENTS.md` is the one source of instructions. Each `CLAUDE.md` is a link to the `AGENTS.md`
beside it; edit only the latter. Skills are in `.claude/skills/`, for every app.

## Layout

| Path                   | What it is                                                                      |
| ---------------------- | ------------------------------------------------------------------------------- |
| `apps/exporter`        | Downloads the game and exports its files to JSON, meshes and maps               |
| `apps/mapper`          | Launches the game once to write the mapping file the export needs               |
| `apps/parser`          | Turns the export into the objects the Data repository publishes                 |
| `apps/orchestrator`    | Runs the pipeline on the server, patch day included (`PATCH_DAY.md`)            |
| `apps/db-build`        | Builds the SQLite database of a data release; not used yet                      |
| `apps/textures`        | Converts the images, and uploads images, models and maps; not used yet          |
| `apps/site`            | wrf-db.info, a static Astro site                                                |
| `apps/bot`             | The Discord bot                                                                 |
| `apps/news-scraper`    | Reads the game's news for the discount weeks; standard library only             |
| `packages/build-codes` | Build codes, in Python and TypeScript                                           |
| `packages/common`      | Settings, secrets, log redaction, slugs, names, state, storage, the database    |
| `packages/models`      | Models of the Parser's objects, page routes, data release id                    |
| `packages/types`       | TypeScript types and OpenAPI, generated from the models; not used yet           |
| `deploy/`              | Each environment's settings, without secrets; only the new pipeline reads them  |
| `dvc.yaml`, `params.yaml` | The stages of the new pipeline; not used yet (`apps/orchestrator/README.md`) |
| `docs/`                | Decision records and the plan. What is being done now: `docs/migration-plan.md` |

Only `apps/db-build`, `apps/textures` and the new pipeline in `apps/orchestrator` use the packages yet; the
other apps switch during the migration.

The published data is a repository of its own, WRFrontiersDB-Data, cloned beside this one
(`$REPOS_DIR/WRFrontiersDB-Data`). Only the pipeline writes its `current/`.

## Working here

- `tools/setup.sh [app ...]` makes a clone or worktree ready to work in, and refreshes one
  after a pull. Each Python app gets its own `.venv`, from `uv.lock` (needs uv).
- Checks, from the root (CI runs them all, versions pinned in `.github/workflows/ci.yaml`):

  ```bash
  uvx ruff@0.17.8 check && uvx ruff@0.17.8 format --check
  uv sync --all-packages --all-extras && uvx pyright@1.1.414
  npm run lint && npm run format:check
  ```

- Tests: `.venv/bin/python -m unittest discover -s tests -p "test_*.py"` in a Python app
  (the bot uses `.venv/bin/python -m pytest`), `npm run vitest` in the Site.
- Merged work reaches the server by a sync of its checkout, which runs every app. The
  checkout must be on a clean `main` when a pipeline run starts.
- No secrets in the repository; only where they live. A hook runs gitleaks on each commit.

## Python standards

- **Names of paths:** `*_dir` for a folder, `*_cmd` for an executable, `*_file` for any other
  file. Avoid the vague `*_path`.
- **Private methods** (they use `self` and are not for outside use) start with `_`.
- **Options** come from `optionsconfig`: an argument (`--log-level`) wins over a parameter
  (`LOG_LEVEL` in `.env`), which wins over the default. They are declared in
  `src/wrfdb_<app>/options_schema.py`; after editing it, run the app's `build/docs.py`,
  which regenerates `.env.example` and the README's options block.
- **Logging:** passwords and tokens are masked as `***HIDDEN***`. The Parser's rules for
  choosing a level are in `apps/parser/AGENTS.md`.
- **Tests:** `test_<module>.py`, class `Test<ClassName>`, method
  `test_<functionality>_<scenario>`. Mocks are named `mock_*`.
- **Files:** `snake_case`; documents are `ALLCAPS.md`, except under `docs/`.
