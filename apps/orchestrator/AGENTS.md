# Orchestrator

Runs the pipeline: export, parse, push to Data, index, build and deploy the Site. See
`README.md` for the stages and options, and `PATCH_DAY.md` for the human process around it.
Shared standards are in the root `AGENTS.md`.

## Options

- `SHOULD_*` flags gate stages; `FORCE_*` flags override the skip and idempotency guards.
- If every `SHOULD_*` option resolves to false, all are treated as true: running with no
  flags runs the whole pipeline.

## Paths

- **Every stage path derives from `WRF_ROOT`** (`src/wrfdb_orchestrator/repos.py`). Never
  point an app at a hand-written path: the derivation is what keeps the Exporter's output
  and the Parser's input the same folder.

## Secrets

- The real file is `~dev/.config/wrf-orchestrator/secrets.env` (`chmod 600`, maintained by
  hand); the repository has only `secrets.env.example`.
- Secrets reach the apps through the subprocess **environment**, never as arguments, so they
  don't show in `ps`. Other values are passed as explicit arguments.

## The gate

- Never run `workspace release` or `workspace gate` with `--accept`: only the maintainer applies an override (ADR-0014,
  G-0014-7). Explain the failed check and hand over the command, which a blocked run prints.

## Logging

- Every stage's child process is streamed to the console **and** to
  `LOG_DIR/<run-timestamp>/<NN-stage>.log`. Children run with `PYTHONUNBUFFERED=1`, so block
  buffering never hides output.
- `src/wrfdb_orchestrator/report.py` counts the Parser's custom `UNKNOWN_PROPERTY` level
  (no 31, between WARNING and ERROR) apart from warnings.
