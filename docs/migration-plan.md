# Migration plan

**TL;DR:** the migration combines the nine separate WRF repositories (Exporter, Parser,
Orchestrator, Data, Site, Discount Visualizer, Discord bot, Design and News-Scraper)
into this one, and moves the system from a JSON data repository, host units and GitHub
Pages to a database, containers in a guest, Cloudflare and one combined site. It
switches over in a single cutover. Until then the current pipeline keeps serving patches
and discount weeks, from this repository once its code has moved here (phase 1a).

The working plan for moving the WRF ecosystem into this repository. It is a living
document: edit it as work proceeds. The strategy behind it, and the alternatives that
were rejected, are in [ADR-0025](adr/0025-migration-strategy.md).

**State (2026-12-12):** the order of work was agreed on 2026-10-11; on 2026-12-12 the
pipeline was planned to switch on the same day as the code. Phase -1 is in
progress. Phase 5, the cutover itself, is not yet designed.

Each task lists the gaps that must be closed to do it, by id. The ids resolve in
[`open-questions.md`](open-questions.md).

## Ground rules

1. **One cutover.** The old system serves users until the new one is complete.
2. **The current pipeline keeps running, from here.** It moves with the code in phase 1a
   and runs until cutover. Patch fixes and features are made once, in this repository.
3. **The old and new pipelines never run at the same time.** One lock on the host,
   shared into the guest.
4. **Pipe first, reshape later.** Prove the whole new system on today's data shapes.
   Reshape object types after cutover, one at a time.
5. **The state import is re-runnable**, and runs a final time at cutover.

## Before phase -1: learning

The maintainer worked through the technology the plan depends on: Linux containers
(LXC), rented servers against local virtual machines, uv, DVC, and how services at home
are reached. Completed 2026-10-12.

## Phase -1: decision records

- [x] Research baseline and external facts (`docs/research/`).
- [x] ADR-0001 to ADR-0025.
- [x] `docs/architecture.md`, `docs/schema.md`, this plan, the generated question list.
- [ ] Maintainer review of every ADR (G-0001-2), including what the public repository
      reveals (G-0002-7).
- [x] Decide the design questions that block phase 2, together (G-0025-4). Done
      2026-12-10: ADR-0026.
- [ ] Decide the cutover procedure, at least in outline (G-0025-1).
- [ ] Rough sizes per phase (G-0025-8).

**Done when:** the ADRs are reviewed and merged, and the blocking questions have
answers recorded as new ADRs.

## Phase 0: preparation

Independent of each other and of everything else, except that account security comes
before the DNS move. When the open items here are done is decided with the cutover
(G-0025-1).

- [ ] **Agent secrets guard** in the shared machine-configuration repository
      (ADR-0022; G-0022-1). Protects the current server at once.
- [ ] **Account security**: two-factor authentication and recovery codes for every
      account on the list in G-0019-8.
- [ ] **DNS move** to Cloudflare (ADR-0019). Email forwarding checked: none in use
      (G-0019-1, resolved); write the record list and the way back (G-0019-2); start
      `docs/cloudflare.md` (G-0023-6).
- [x] **Pipeline memory investigation** (G-0006-3). Done 2026-10-21: fits 2.5 GiB
      with 1.5 GiB of swap; the peak is the Parser's model step (G-0006-11, fixed
      in Parser PR #136: the guest is now 2 GiB with 0.5 GiB of swap)
      (`docs/research/2026-10-pipeline-memory.md`).
- [x] Parser fixes for dangling currency references and a missing localization key
      (done in the old Parser repository, 2026-10-10).
- [x] Valheim VM reduced to 3.5 GiB, not the planned 3 GiB (done outside this project;
      the WRF budget is now about 2.5 GiB; G-0006-8).

## Phase 1: repository skeleton

Code moves. Behaviour does not change. Two parts: 1a moves
everything as it is, 1b restructures it.

### 1a: merge and switch

- [ ] First, in the separate repositories: finish the `mvp` branches and merge them to
      `main`, with the movement simulator switched off for the public (runbook, step 1).
- [ ] Follow [`runbooks/repo-merge-switch.md`](runbooks/repo-merge-switch.md): import the
      Exporter, Parser, Orchestrator, Site, bot and News-Scraper into `apps/`, wire them
      up, and run production from here. Data, the Discount Visualizer and Design stay out.

**Done when:** a patch and a feature can both be published to production from a clone of
this repository. The patch was proved on 2026-12-13 (runbook step 6.7); the feature is
proved on the server, from its feature-work worktree (runbook section 7).

### 1b: structure

The movement simulator's 1.0 work happens on `main` too (maintainer, 2026-12-30); its
`movement-v1` branch is merged and gone. The simulator stays hidden from the public behind
`?drive=1`.

- [x] Decide: licence (G-0002-2). Apache-2.0; `LICENSE` and `NOTICE` at the root.
- [x] Decide: Python version (G-0003-1: 3.13); agent instruction files (G-0003-9:
      `AGENTS.md`, with `CLAUDE.md` a link to it).
- [x] Import the Data repository's `tools/` and `tests/` history (ADR-0002). Done with
      `apps/db-build` (phase 2). What the live pipeline still runs stays in Data until cutover.
- The Exporter moves whole into `apps/exporter`, mapper included, and keeps downloading a
  published `WRFrontiersDB-CUE4Parse` release. **Not in this phase:** splitting out
  `apps/mapper` (phase 2) and moving in `apps/cue4parse` (phase 6); see ADR-0027.
- [x] Convert loose `src/` modules into `src/wrfdb_<app>/` packages (ADR-0003). Done: bot,
      Exporter, Parser, Orchestrator. The News-Scraper is not packaged: it folds into the
      Orchestrator in phase 2, and its `scripts/` stay where they are until then.
- [x] uv workspace with exact pins. Every machine's venvs come from `uv.lock`
      (`tools/setup.sh`), and the apps start as modules (`python -m wrfdb_<app>`). `packages/design`
      replaces the submodule when the Discount Visualizer merges into the Site (phase 4).
- [x] Drop the Exporter's Windows-only code.
- [x] Root lint configuration for Python (ruff, bug-finding rules only), checked in CI.
- [x] The Python mass reformat (ruff format, line length 120), checked in CI.
- [x] pyright for Python (standard mode), checked in CI.
- [x] npm workspaces with exact pins; eslint and prettier at the root. The style lint keeps
      `apps/site/.wrf-lint.json` until Design becomes `packages/design` (phase 4): the linter
      is in that submodule, and the Discount Visualizer uses it too.
- [x] CI: path-scoped jobs and one aggregate check, `ci` (ADR-0004; G-0004-1); inventory
      of tests that cannot run on a hosted runner (G-0004-4: none); `gitleaks`. There is no
      check of the generated question list (G-0004-7).
- [x] GitHub settings: `ci` is a required check in `protect-core`, and push protection for
      secrets is on (2026-12-29). The other settings of G-0004-9 come before phase 3.
- [x] Consolidate agent skills and instructions (G-0002-4): `AGENTS.md` at the root and per
      app, skills in the root `.claude/skills/`. `PATCH_DAY.md` describes the current
      pipeline until it is rewritten for the new one (phase 5, G-0014-9).

**Done when:** every existing test that can run on a hosted runner passes in CI, and
the rest are marked.

## Phase 2: the data path

The design questions that blocked it (G-0025-4) were answered in ADR-0026.

- [x] `packages/models`: models mirroring today's Parser output, strict for the fields
      consumers read (G-0010-5; the inventory was made 2026-12-30:
      `docs/research/2026-12-field-inventory.md`; generation method: G-0010-6;
      the models were drafted 2026-12-30: `docs/research/2026-12-model-draft.md`). `misc`
      is renamed `detail` everywhere. The route table (`routes.py`) and the data
      release id (`release.py`) were added 2026-12-31.
- [x] Parser: robot ids from the chassis (`VB_Inquisitor`; ADR-0013, decision 5), behind
      the option `ROBOT_IDS=chassis`. The default stays the name (`purifier`) until cutover:
      the current Site makes its robot pages from the id, and Data its slugs and release
      dates. Done 2026-12-31.
- [x] `packages/common`: settings and secret loading (G-0003-2), log redaction
      (G-0022-8), slug rules, the shared name matcher (G-0010-4, G-0017-2). Done
      2026-12-31. Storage settings are added with the first stage that uploads, and secret
      expiry dates (G-0022-7) with the first token that has one.
- [x] `packages/build-codes`: Python and TypeScript codec with one test-vector file. Done
      2026-12-31. Building the registry goes to `apps/db-build`, with the other checks.
- [x] `packages/types`: generated TypeScript types and OpenAPI (G-0003-4). Done 2026-12-31.
- [x] State import script, re-runnable with a merge rule per file (G-0012-5,
      G-0025-7), seeding slug history from today's slug map (G-0013-5). Done 2026-12-31:
      `tools/migration/import_state.py`, with the tables in `packages/models` and the
      snapshot format in `packages/common`.
- [x] `apps/db-build`: the tables in `docs/schema.md`; the checks it owns (G-0014-3), with the
      canary list; the predictions step; the shoulder profiles, so that the Parser can stop
      writing its Analysis files at the cutover. Done 2026-12-31.
- [x] `apps/textures`: WebP and resized copies (G-0020-5, G-0020-6); upload
      (G-0020-9; content-hashed names, G-0020-1). Done 2026-12-31, with the `textures` and `files`
      tables. The upload was tried against a local S3 server only: there is no bucket until
      phase 3.
- [x] DVC: stage definitions (G-0016-7), workspaces (G-0016-1), shared cache and its clean-up
      (G-0016-3), determinism check (G-0016-5), tool set-up (G-0016-9). Done 2027-01-01:
      `dvc.yaml`, and `wrfdb_orchestrator.workspace` to run it. Starting the stages that have an
      image of their own (G-0016-2) comes with the Dockerfiles (phase 3).
- [x] Split the mapper out of `apps/exporter` into `apps/mapper`, runnable on its own
      (ADR-0027). It gets its own image (G-0027-1). Until the cutover the Exporter still
      calls it, and still downloads UE4SS for it. Its DVC stage is in the item above.
- [x] Exporter: stop passing the Steam password on a command line; decide where the
      remembered login is kept (G-0022-2). Done 2027-01-01, for the update probe
      too (G-0022-11).
- [ ] Orchestrator: profiles and configurable sinks (ADR-0008; G-0008-10); release ids
      (G-0015-2); the gate (ADR-0014; G-0014-4, G-0014-5, G-0014-6); promotion
      (G-0014-2); state snapshots: load, dump, copies and the empty-state guard (ADR-0012,
      G-0012-4, G-0012-6, G-0012-9); the new run report
      (G-0024-2); the discount watch and mapping (G-0017-1, G-0017-3, G-0017-4,
      G-0017-7, G-0017-9). Done so far, 2027-01-01: release ids, and loading and storing state
      snapshots with the local copies and the empty-state guard (`release_state.py`); profiles
      and the check of their destinations, for databases, state and assets
      (`wrfdb_common.profiles`, `deploy/`); the gate, with the
      superset check of the grow-only tables (`gate.py`), without the Site build; the run
      report, sent by `workspace release` (`release_report.py`); 2027-01-02: promotion
      (`promotion.py`), without the Site's deployment (phase 4) and the services' reload (phase 3).
      The copy to B2 waits for phase 3.
- [ ] Fold the News-Scraper into the Orchestrator as its discount watch (ADR-0003): the
      code of its `scripts/`, not its post archive, which goes into the state snapshot
      (ADR-0012).
- [ ] Classify every existing error-level log call as blocking or not (G-0011-1). One such
      error is known: the control rig `CR_Mercury_Chassis` uses `ArrayMake`, which the Site
      does not implement. It is left open on purpose, to be the first real case handled with
      the new patch-day pipeline.

**Done when:** the pipeline, run on the server, produces a database that passes the
gate, with assets in staging storage.

## Phase 3: infrastructure and deployment

Mostly in parallel with phase 2. **The three spikes come first** (G-0025-3).

- [x] **Spike 1:** create the guest; run a Docker container in it (G-0006-1). Done
      2026-10-21: Docker and Compose work in an unprivileged container with nesting,
      AppArmor left on; the reported breakage does not occur on these versions.
- [x] **Spike 2:** run the Exporter's mapper inside it (G-0006-2). Done 2026-10-21:
      works in Docker in the guest with the GPU passed in and a seccomp profile that
      allows namespaces; output matches production.
- [ ] **Spike 3:** run the pipeline under the memory limit (G-0006-3).
- [ ] In the `home-server` repository: the guest (unprivileged, memory limit, start on
      boot: G-0006-7), GPU access, the shared data volume and its ownership mapping
      (G-0006-4), disk sizing (G-0006-5), the shared lock (G-0025-6), the daily dump
      timer (ADR-0023; G-0023-1, G-0023-2).
- [ ] Decide: environments on the server (G-0008-1); staging storage (G-0008-2);
      how the guest is reached (G-0007-6); whether images are public (G-0007-7).
- [ ] Here: Dockerfiles; `deploy/compose.yml`; per-environment settings (G-0007-9);
      secret files and their permissions (G-0022-3, G-0022-5); logs (G-0007-8,
      G-0024-3); the deploy script, written to a specification (G-0007-5, G-0007-4,
      G-0005-3, G-0005-4); scheduled-job units; `wrf release` (G-0003-8, G-0005-1,
      G-0005-2); image builds in CI (G-0004-3, G-0004-8).
- [ ] Placeholder API with `/v1/meta` (ADR-0018; G-0018-1, G-0018-2); database pickup
      (G-0009-4, G-0018-3); the tunnel.
- [ ] Cloudflare: storage buckets and lifecycle rules (G-0015-1, G-0015-5), asset
      hostname and cross-origin access (G-0019-5), staging login, `docs/cloudflare.md`.
- [ ] GitHub settings, by a checked-in script the maintainer runs (G-0004-9).
- [ ] Backblaze B2: the state snapshot bucket and its upload-only key (G-0012-9).

**Done when:** `deploy --env staging <commit>` brings up the staging stack and
`/v1/meta` answers through the staging tunnel. Then the restore drill (ADR-0023).

## Phase 4: consumers

- [ ] Site: upgrade to Astro 6 (G-0003-3); reads the database
      at build; the files it generates under `/data/` (G-0009-6, G-0021-4, G-0020-3,
      G-0010-7); discount pages under `/discounts/`; kebab-case routes; generated
      redirects (G-0013-1, G-0013-2, G-0013-3, G-0021-8); trailing slashes; the image
      component; legal pages (G-0021-5); sitemap and robots file (G-0021-7);
      staging-only test pages (G-0021-6).
- [ ] Site deployment workflow for production and staging (G-0019-3, G-0019-4,
      G-0008-8); a database for CI builds: production's by default
      (G-0004-2), or a staging database the pull request names (ADR-0028, G-0028-1);
      cloud agents' access to one (G-0028-2).
- [ ] Bot: reads the database; the shared route table; image addresses; the test bot.
- [ ] The old DV redirect page, prepared and not deployed.
- [ ] Everything on the staging checklist (G-0019-6, G-0021-1, G-0013-6, G-0020-4,
      G-0020-7, G-0020-8).
- [ ] A parity check of the new site and bot against the old (G-0025-2).

**Done when:** a full staging run works from the deploy script: pipeline, database,
staging site, test bot; and the parity check has been read.

## Phase 5: cutover

Not designed. See G-0025-1 for what the runbook must settle. Items already collected
for it:

- final state import (G-0025-7);
- move the bot (G-0025-9);
- deploy the old DV redirect page, then archive (G-0002-5, G-0019-7);
- update the Discord developer portal's links (G-0021-5);
- `www` and canonical host (G-0019-10);
- retire old secrets and tokens (G-0022-6);
- close or move open issues; archive the repositories still separate (Data, the
  Discount Visualizer, Design, and the old API repository; G-0002-3, G-0002-6);
- drop the Parser's `ROBOT_IDS` option, leaving the chassis ids;
- rewrite the patch-day runbook (G-0014-9).

## Phase 6: after cutover

Nothing here blocks the switch.

- Three-tier reshaping, one type per pull request (ADR-0011; G-0011-2 to G-0011-4).
- Move `WRFrontiersDB-CUE4Parse` in as `apps/cue4parse`, replace its release tag as the
  export stage's dependency, then archive the old repository (ADR-0027, G-0027-2).
- API waves 2 and 3 (ADR-0018; G-0018-4).
- Housekeeping decisions deferred until the system is running: dependency updates
  (G-0004-6), token rotation (G-0022-7), upgrade policy for the host (G-0006-10),
  asset clean-up (G-0020-2), silent-failure monitoring (G-0024-1).
- Parked ideas, tracked outside this repository: a binary format for models; an
  observability service; Terraform for Cloudflare; evaluating Dagster.
