# Runbook: merge the repositories and switch the pipeline to this one

**Goal.** From a clone of this repository on our own machines, both of these work and
publish to production:

- **the patch pipeline**: a new game build is exported, parsed, pushed to the Data
  repository and deployed to https://wrf-db.info/;
- **the feature pipeline**: a change to the Parser, Site or bot is merged here and
  published.

**Order** (maintainer, 2026-12-12): finish the `mvp` branches and merge them to `main` in
the separate repositories first, with the movement simulator switched off for the public;
then merge the repositories.

Nothing users see changes in the switch. This is phase 1a of the [migration plan](../migration-plan.md);
the database, containers and Cloudflare come later.

| Moves into `apps/` | Stays in its own repository |
|---|---|
| Exporter, Parser, Orchestrator, Site, Discord bot (`bot`), News-Scraper (`news-scraper`) | Data, Discount Visualizer, Design (submodule of the Site), WRFrontiersDB-CUE4Parse (release) |

Kept as it is: each Python app's own `.venv`, its loose `src/` modules and its
`requirements.txt`. The server is the one machine with timers and the bot; the
workstation can run the pipeline by hand.

**Who.** [M] = the maintainer (admin rights, sudo as `ethan`, DNS). Everything else can be
done by an agent.

## What was rehearsed (2026-12-12, scratch clones on the workstation)

- Import of all six repositories: 5 seconds, 474 commits, repository 5.9 MB. Files are
  byte-identical to the sources except the Site's `.gitmodules` (moved to the root) and
  `Dumper-7.dll` (dropped: only the Windows mapper uses it, ADR-0002 decision 6).
- Re-running the import changes nothing, so it can be merged early and topped up later.
- Every Python suite passes from its new folder, and so do the Site's lint, tests and build.
- This was with `main` as it was before `mvp`. **Repeated on 2026-12-13, after step 1:**
  478 commits in 5 seconds; files byte-identical as above. Exporter 210, Parser 410,
  Orchestrator 105 (unittest), bot 108 and News-Scraper 5 (unittest) tests pass. So do the
  Site's lint, `lint:styles`, `format:check`, `astro check`, 1,468 vitest tests and build:
  685 pages, `dist` 775 MB measured as CI measures it (without `.git`).
- Run the bot's tests from a venv that installs *its own* `apps/bot`. The old clone's venv
  holds an editable install of the old clone's `src/`, so tests run in `apps/bot` import the
  old code, and fail whenever that clone is behind. `tools/setup.sh` has to install every
  app into a new venv, not reuse the old ones.
- **Not rehearsed:** anything on the server, the GitHub workflows, the Pages domain move,
  and the workstation launcher.

## 1. Merge `mvp` to `main` in the separate repositories

The movement simulator is on `mvp` branches of CUE4Parse (3 commits), the Exporter (1),
the Parser (6) and the Site (33), as of 2026-12-12. Site #179 is open into `mvp`.

### The toggle

Drive mode is already hidden, but not off: anyone who adds `?drive=1` to a `/maps` address
gets it. Everything goes through one function, `isDriveRequested` in
`apps/site/src/scripts/map_viewer/drive/options.ts` (`src/...` in the old repository), so
the toggle belongs there:

- a build-time setting, `PUBLIC_DRIVE_MODE`: **off unless set to `true`**, and on in
  `astro dev`. The deploy workflow never sets it;
- when off, `?drive=1` does nothing and shows no error;
- a test for each state; the README says how to turn it on for a local production build.

The toggle hides the feature, not the rest of `mvp`. These become public: the movement and
collision data files (about 36 MB more), the Firing Range's mode label, and changes to the
shared map and fullscreen code. [M] Look through `/maps` without `?drive=1` before merging.

### Order

Each step needs the one before it. `mvp`'s Site reads files only `mvp`'s Parser writes, and
that Parser reads collision data only `mvp`'s CUE4Parse exports.

1. **CUE4Parse:** merge to `main` and cut a release. The latest, `v2.0.0`, is older than
   `mvp`. Check the new one exports within the server's memory limit
   (`BATCH_EXPORT_MEMORY_MAX`, 1536M): it now writes Blueprint bytecode and collision too.
2. **Exporter**, then **Parser:** merge to `main` and update the server's clones.
3. **Re-export and publish the live version.** `/republish` alone is not enough: it reuses
   the existing export and the installed CUE4Parse. The run needs
   `--force-download-dependencies true --force-export true`. Check that Data's `main` now
   has `current/Objects/Character.json` and `current/Maps/*.collision.bin`.
4. **Site:** merge to `main`; it deploys by itself. Merged before step 3, its tests fail and
   nothing deploys: against the data published on 2026-12-12 the build passes but 322 of
   1,202 tests fail.
5. Check that `https://wrf-db.info/maps?drive=1` shows the ordinary map viewer, and that
   `npm run dev` still opens drive mode. The site was 730 MB before this; the deploy warns
   at 900 MB and fails at 1,000 MB.
6. Delete the `mvp` branches once nothing is left on them.

**Done when:** no repository has an `mvp` branch with unmerged work, production has
published from `main`, and drive mode is off in public.

**Done 2026-12-13.** No `mvp` branch is left. CUE4Parse is at `v2.1.0`, Data `main` has
`current/Objects/Character.json`, and the Site deployed from `main`.

## 2. Import (any day after step 1; no effect on production)

Nothing runs from `apps/` yet, so this can land well before the switch.

1. [M] In the repository settings, **allow merge commits** (today only squash is allowed).
   A squashed import would lose the old repositories' history (ADR-0002). Turn it off again
   after the switch day's top-up.
2. Import and open a pull request:
   ```bash
   git switch -c import origin/main
   tools/migration/import_repos.sh --work <empty scratch dir>
   git push -u origin import
   ```
3. [M] Merge it with **"Create a merge commit"**. Check:
   `git log --oneline -- apps/parser/src/run.py` on `main` shows the Parser's history.

Only `main` is imported. Unpushed and unmerged branches are not. On the workstation on
2026-12-12:

| Branch | Repositories | Outcome |
|---|---|---|
| `feat/robot-materials` | Exporter, Parser, Site, CUE4Parse | **Reference only, left behind on purpose** (maintainer, 2026-12-12): a concept, to be redone from scratch after the merge. Pushed to GitHub. |
| `feat/log-import` | Site | **Reference only**, same decision: a prototype of reading builds from the game log. Pushed to GitHub. |
| `dps-calcs` | Parser | **Reference only**, same decision: weapon DPS calculations from 2025. On GitHub. |
| `module-fields` | Site | **Reference only**, same decision: notes on which fields to show per module group. On GitHub. |
| `object-page-json` | Site | Deleted, with its stash: the same fix is on `main` (Site #116). |
| `fix/titan-shoulder-keyless-name`, `fix/model-bones-from-mesh`, `index-aliases-abbreviations`, `fix/titan-shoulder-site-owned-name`, `abbreviations` | Parser, Orchestrator, Site, bot | Nothing to carry over: already merged by pull request. |
| `measure-memory` | Orchestrator | **Not imported** (found 2026-12-13, on GitHub only): `bin/measure-memory`, the cgroup sampler behind the [pipeline memory research](../research/2026-10-pipeline-memory.md). Its PR (#46) was closed unmerged; branch deleted (maintainer, 2026-12-13). The commit stays reachable through the closed PR. |
| `discount-pipeline`, `docs-orchestrator-run`, `gitignore-archive`, `watch-skip-published` | News-Scraper | Nothing to carry over: merged by pull request (#2 to #5), 0 commits ahead. |

The server's clones were checked the same day: all clean, no stashes, and no commits that
exist only there. What exists only there is ignored files (the table in step 5).

**Done 2026-12-13** (#24, merge commit `d5a166b`). `backup/pre-import` marks `main` just
before it. Merge commits stay allowed until the switch day's top-up (step 6.3).

## 3. Wiring pull request (any day; no effect until the switch)

| Where | Change |
|---|---|
| `apps/orchestrator/src/repos.py` | The exporter, parser, site and news-scraper folders come from this checkout (`apps/`), found from the file's own path. Only `data_dir` still uses `REPOS_DIR`. A worktree then runs its own code. |
| `apps/orchestrator/src/deploy_record.py`, `stages/site_deploy.py` | Site repository `Surxe/WRFrontiersDB`, workflow `site.yaml`. |
| `apps/orchestrator/bin/republish-prep` | One checkout in place of four. List only commits that touch `apps/parser` as `NEW:`. Commits published before the switch are not in this history, so the first run needs `--force`. |
| `apps/parser/src/push/push.py` | The "uncommitted changes" check covers `apps/parser` only (`git status --porcelain -- .`). Otherwise an edit to any app blocks publishing. `test_dirty_tree.py` asserts the exact command: update it. |
| `apps/parser/tools/patch_day.sh` | `checkpoint` joins `git status --porcelain` paths to the app folder, but git prints them from the repository root. The "changed since the last parse" check would then pass without checking anything. Resolve them from the root. |
| `.github/workflows/site.yaml` | From the Site's `ci.yaml` and its composite actions: run in `apps/site`; npm cache path; data at `apps/site/WRFrontiersDB-Data`; upload `apps/site/dist`. Trigger on `apps/site/**` and by hand. Keep the `deploy-record` artifact name. |
| `.github/workflows/python-tests.yaml` | The Parser's and Exporter's tests as today, plus the Orchestrator's, bot's and News-Scraper's. |
| `apps/*/.github/` | Delete: GitHub ignores workflows that are not at the root. |
| `tools/setup.sh` (new) | Fresh clone to working: a `.venv` per Python app, the Design submodule, `npm ci`, the two Data symlinks in `apps/site`, the slug map. Both machines, `/merged` and cloud sessions use it. |
| Skills, `CLAUDE.md`, `PATCH_DAY.md`, tests | Replace old repository names and paths. `grep -rn 'WRFrontiers-Exporter\|WRFrontiersDB-\(Parser\|Orchestrator\|Site\|Discord-Bot\)\|News-Scraper' apps` finds them; leave GitHub links to old pull requests. |

Do **not** reformat, rename `src/` into packages or merge lockfiles here: that is phase 1b,
and a top-up import (step 6.3) would conflict with it.

**Done 2026-12-13** (#25). Beyond the table: `republish-prep` also prints an `ALSO:` line
for each commit in another app that its pull deploys, since every app now runs from the
one checkout; it refreshes the pipeline's venvs with `tools/setup.sh`, which takes an app
list. Names used as identity in output (log lines the warning report matches, report
titles, User-Agents) keep the old repository names.

## 4. Machine repositories (prepare the pull requests; merge on the day)

| Repository | Change |
|---|---|
| `home-server` | The four units (`wrf-orchestrator@`, `hs-wrf-update-probe`, `hs-wrf-discount-watch`, `hs-wrf-discord-bot`): `WorkingDirectory`, `ExecStart`, `ConditionPathExists`, the bot's `SITE_DEPLOY_STATE`. `wrf-pipeline`, `wrf-probe` and `wrf-discord-bot` `install.sh`: call `tools/setup.sh`. Their `[ -d "$CLONE/.git" ]` guards test an app folder that no longer has a `.git`, and would skip silently. |
| `dev-env` | `skills/merged/sync-box.sh`: add `WRFrontiersDB` (server; pipeline guard on; submodule `apps/site/vendor/wrf-design`; install = `tools/setup.sh` and the bot's installer). It syncs only a root `.venv` today. |
| `my-system` | `users/ethan/localbin/wrf-orchestrator`: the `REPO` path. |

Secrets do not move. `GH_DATA_REPO_PAT` is for the Data repository, and the Site deploy
uses `dev`'s `gh` login.

**Prepared 2026-12-13** as draft pull requests: home-server #86, dev-env #36, my-system
#151. **Merge none of them before step 6.6.** home-server's server blueprint also moves
feature work to a `WRFrontiersDB-dev` worktree (replacing `WRFrontiersDB-Parser-dev`),
because the main checkout now runs the pipeline, probe, discount watch and bot at once.

## 5. Rehearse on the server (a day or more before)

Production keeps running from the old clones throughout.

**Never start the pipeline without flags.** With no `--should-*` flag it turns every stage
on and publishes.

1. Update `/srv/dev/repos/WRFrontiersDB` (on 2026-12-13 it was a clean, docs-only clone on
   `main`) and run `tools/setup.sh`. Add the feature-work worktree,
   `git worktree add /srv/dev/repos/WRFrontiersDB-dev origin/main --detach`, and run its
   own `tools/setup.sh`.
2. Copy the untracked state (table below).
3. **Parser parity.** Run it in the feature-work worktree, `/srv/dev/repos/WRFrontiersDB-dev`,
   never in the main clone: `patch_day.sh init` writes `.env` into the checkout it runs in.
   With no patch work in progress (this resets `$WRF_ROOT/dev`):
   ```bash
   cd /srv/dev/repos/WRFrontiersDB-dev/apps/parser && tools/patch_day.sh init <live version> && tools/patch_day.sh parse
   ```
   It never pushes. **Expect 0 files different** from the production parse. If the old
   Parser has newer commits than that parse, explain each difference.
4. **Site.** `cd apps/orchestrator && bin/run-pipeline --game-version <live version>
   --should-build-site true`. Only SITE may run; the log must say every other stage was
   skipped.
5. **Site deploy.** [M] Settings > Pages > Source: GitHub Actions. Then
   `gh workflow run site.yaml -R Surxe/WRFrontiersDB --ref main`. Expect
   `https://surxe.github.io/WRFrontiersDB/deploy.json` to name the current Data commit. The
   pages look broken there, because the build expects to be at the root of a domain.
6. **Probe and discount watch:** `src/probe.py --state <copy of the state file>` without
   `--on-patch-cmd`. For the discount side, run the News-Scraper's scripts directly
   (`apps/news-scraper/scripts/archive.py` for the scrape, `watch_discount.py` for the watch),
   **not** `src/discount.py`: even without `WRF_DISPATCH` it emails a report on any run that
   is not quiet. None of these can publish.
7. [M] **Verify `wrf-db.info`** in the GitHub account settings (Pages, a DNS TXT record).
   It is not verified today, so while the domain is between repositories someone else
   could claim it.

**Results (2026-12-13, on the server).**

- 5.3 Parity: 490 of 490 files compared, **0 different** from the production parse.
- 5.4 Site-only build: COMPLETE, every other stage skipped; `dist` 778 MB.
- 5.5 Test deploy to `https://surxe.github.io/WRFrontiersDB/` succeeded; its `deploy.json`
  named the current Data commit.
- 5.6 The probe (on a copy of the state file) and the watch and scrape scripts passed.

### Untracked state to copy

Copy with `cp -a` from each old clone. Copy again on the day, because it changes.

| From | What | If it is missed |
|---|---|---|
| Orchestrator | `data/update_probe_state.json` | the first poll counts as a new baseline: **a patch released meanwhile is skipped without an error** |
| Orchestrator | `data/version_registry.json` | a build can be given a different version id |
| Orchestrator | `data/site_deploy_state.json` | the bot keeps old embed text until the next deploy |
| News-Scraper | `data/`, `archive/` | a discount week may be processed again |
| Parser | `build/gltfpack/`, `build/map_cook_cache/` | slower first run |
| Parser (on the server: `WRFrontiersDB-Parser-dev`), to `WRFrontiersDB-dev/apps/parser/` | `decisions/` | patch triage decisions are lost |
| Discord bot, CUE4Parse (server) | `personal/` | design and benchmark notes are lost. Ignored through `.git/info/exclude`, so a new clone would not ignore them |
| Exporter | `src/steam/DepotDownloader/`, `src/batch_export/WRFrontiersDB-CUE4Parse/`, `src/mapper/ue4ss/` | downloaded again |
| each app | `.env`, if present | defaults apply: the Orchestrator's `TARGET_BRANCH` is `dev`, not `main` |

## 6. Switch day

Choose a day just after a patch has been published and the week's discount is out. Expect
a few hours, mostly checking.

1. **Stop.** `sudo systemctl stop hs-wrf-update-probe.timer hs-wrf-discount-watch.timer`.
   Check that no `wrf-orchestrator@*` run is active. The bot keeps running.
2. **Freeze.** No more merges to the six old repositories. Every old clone on the server is
   clean and on its default branch; anything else is live code that would be lost.
3. **Top up.** Re-run the import on a branch. If it merged anything, merge that pull
   request with a merge commit.
4. **Update the server.** Pull, run `tools/setup.sh`, copy the state again. **Compare
   before copying**: only copy a file the old clone has changed since step 5.2. Never
   overwrite the dev worktree's `apps/parser/decisions/` with an older copy (triage during
   the rehearsal adds decisions there that the old clone does not have).
5. **Move the domain.** [M] Old Site repository: remove the custom domain. This one: add
   `wrf-db.info`. Dispatch `site.yaml`. DNS does not change. **The site can be down or show
   a certificate warning from here until the deploy finishes and GitHub has issued the
   certificate**; how long was not measured.
   Check: `https://wrf-db.info/deploy.json` has `"app": "WRFrontiersDB"`.
6. **Switch the services.** Merge and install the `home-server`, `dev-env` and `my-system`
   pull requests (my-system: `users/install.sh` as ethan). The home-server installers
   `enable --now` the probe and discount timers and restart the bot, so the timers are
   armed again from here. Check with `systemctl cat` that no unit names an old clone, and
   that the bot restarted and answers `[[Alpha]]` and `/about`.
7. **Publish once for real.** `bin/republish-prep --force`, then
   `sudo systemctl start --no-block wrf-orchestrator@<live version>.service`. It must end
   COMPLETE, and Data's new commit must carry a `Parser-Commit:` that exists here.
   **If the parse is identical to what Data has, Data gets no commit** ("No changes to
   commit" in the parse log). The run is still a pass; the `Parser-Commit:` check is then
   proved at the first real Data commit (the next patch, or a Parser change through
   `/republish`). Until then Data's last commit names a commit of the old Parser repository,
   so `bin/republish-prep` needs `--force`.
8. **Watch the timers** (step 6 re-armed them): one run of each.

**Results (2026-12-13).**

- 6.1 Timers stopped; no `wrf-orchestrator@` run was active.
- 6.2 Old clones clean and on their default branches; freeze in force.
- 6.3 Top-up: all six already merged (Site #187 was in the import), so no pull request.
- 6.4 Clone on `main` (6ce1122), `tools/setup.sh` ran. Only the probe state had changed and
  was copied. `decisions/` was not copied: the dev worktree's copy was newer (step 5.3 added
  `e-46080500`).
- 6.5 `wrf-db.info` moved, certificate issued, Enforce HTTPS on. Site run 49170844341:
  `deploy.json` has `"app": "WRFrontiersDB"` and Data cd4a5d0.
- 6.6 home-server #86, dev-env #36 and my-system #151 merged and installed. Every `hs-wrf-*`
  unit and `wrf-orchestrator@.service` runs from `/srv/dev/repos/WRFrontiersDB/apps/orchestrator`.
  The bot restarted; `[[Alpha]]` and `/about` work.
- 6.7 `republish-prep --force 2026-12-01`, then `wrf-orchestrator@2026-12-01`: 16:31 to
  16:41 CST, COMPLETE, exit 0. Every stage ran from the new clone. The parse was identical
  to Data, so there was **nothing to commit**: Data stays at cd4a5d0, whose
  `Parser-Commit: 6b06dee` is from the old Parser repository. The commit would have named
  6ce1122, which exists here. Site run 49173429234 deployed; `deploy.json` served it from
  16:44, on Data cd4a5d0. Parse warnings: 1 (the known `e-46080500`), 0 new.
- 6.8 Probe: polls at 16:41, 17:00, 17:21 and 17:40 all "no change", gid
  5201536607974914215 (as before the switch). Discount watch, 18:00:00 to 18:00:05 CST,
  exit 0, from `/srv/dev/repos/WRFrontiersDB/apps/news-scraper`: SCRAPE fetched 3 posts with
  0 errors (the network failure of 2026-11-26 is gone), WATCH found no discount post. Quiet
  run: no email, nothing dispatched.

## 7. Done when

- [x] **Patch:** step 6.7 completed from the new clone, and the probe's next poll reports
      no change. Full proof is the next real patch. (2026-12-13; Data got no commit, so the
      `Parser-Commit:` check waits for the first real Data commit, see 6.7.)
- [x] **Patch from the workstation:** `wrf-orchestrator --game-version <live version>
      --should-build-site true` runs from the new clone. Pass every other `--should-*`
      as `false` too, and `--assume-manifest-confirmed true` to skip the manifest-date
      prompt. (2026-12-13, 2026-12-01: only SITE ran, 685 pages, COMPLETE.)
- [x] **Parser feature:** a small merged change reaches Data through `/republish`.
      (2026-12-13: #30, power-up `capture_message`, merged as 1c70793.
      `republish-prep --force 2026-12-01`, then `wrf-orchestrator@2026-12-01`, 20:36 to
      20:48 CST, COMPLETE, 0 new parse warnings. Data e2431ae changes only
      `Objects/Powerup.json`, and its `Parser-Commit: 1c70793` exists here: this is also
      the `Parser-Commit:` proof step 6.7 could not give. From now on `republish-prep`
      needs no `--force`. The run's own Site deploy, run 49200228667, serves e2431ae.)
- [x] **Site feature:** a merge touching `apps/site` deploys by itself.
      (2026-12-13: #31, power-up capture messages on `/maps` pin labels, merged as
      d411cb2. `site.yaml` ran on the push, run 49196803698, with no dispatch;
      `deploy.json` named d411cb2 with `"trigger": "push"`. After the Parser publish,
      `/maps` on CrashSite, Elimination+ shows e.g. Team Shield "Shield restored".)
- [x] **Bot feature:** a merged change is live after `/merged`.
      (2026-12-13: #33, the module group on `[[name]]` cards, merged as e996727 at 23:17
      CST. `/merged` pulled the main clone to e996727 but, by design, only pulls: on the
      server it prints "no-sync (WRFrontiersDB deploys only to this box)" and restarts
      nothing, and the bot has no self-restart for code (only Data refreshes itself). So
      the restart is still manual: `sudo /srv/dev/repos/home-server/wrf-discord-bot/install.sh`,
      bot up at 23:33:42 CST, "Logged in as wrf-db#1514" at 23:33:46. Ethan's
      `[[reflector]]` in Discord then showed "Cycle Gear" above the title.)

The three feature items are proved **on the server**: the change is made in the
feature-work worktree (`/srv/dev/repos/WRFrontiersDB-dev`), merged, and published from
there, because the server is the machine that runs the pipeline, `/republish` and the bot.
- [ ] **Discount:** a quiet poll succeeds, then the next real week is dispatched. (Quiet
      poll passed 2026-12-13 18:00; the real week is still to come.)
- [x] `bin/wrf-deployed` shows the Site on Data's latest commit. (2026-12-13, cd4a5d0.)

**Feature work on the server uses a separate worktree** with its own `tools/setup.sh`. The
pipeline runs whatever its own clone has checked out, and that is now every app at once.

### Going back

Keep the old clones and repositories untouched until a real patch **and** a real discount
week have gone through. Until then: stop the timers, copy the state files back, revert the
three machine pull requests and install them, and move the domain back. Data is shared, so
nothing needs undoing there. Changes merged here since the switch have to be carried back
by hand.

Afterwards: archive the six old repositories with a README pointing here, remove the old
clones, and update the repository lists on both machines.

## 8. Fallback: `mvp` is not ready in time

If the repositories have to merge first, `mvp` can come along as one branch:

```bash
git switch -c mvp origin/main
tools/migration/import_repos.sh --branch mvp --work <empty scratch dir>
```

It then has to be merged **before** phase 1b, and only works if the import was merged with
a merge commit. Conflicted files when merging it into simulated versions of `main`
(2026-12-12):

| On `main` first | Conflicted files |
|---|---|
| nothing, or edits like those in step 3 | 0 |
| Site: kebab-case pages, data access rewritten, Astro major version | 0 |
| Site lockfile and eslint config moved to the root | 2 |
| Parser `src/` turned into a package, imports rewritten | 5 |
| Python formatter run over the Parser | 10 |
| the import was squash-merged | 29 |

The toggle and the order in step 1 still apply: CUE4Parse's `mvp` is not imported, and the
data has to be published before the Site deploys.
