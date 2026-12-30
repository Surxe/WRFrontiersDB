# ADR-0004: Continuous integration and required checks

| | |
|---|---|
| Status | Accepted |
| Decided | 2026-10-09 (CI builds images, no self-hosted runner), 2026-10-10 (scoping, secret scanning) |
| Record state | Reviewed |
| Decided by | The maintainer. Analysis and drafting by Claude (AI assistant). |
| Related | ADR-0002, ADR-0003, ADR-0005 (releases), ADR-0007 (deployment), ADR-0019 (site deploys), ADR-0022 (secrets) |

## Context

Today five of the nine repositories have GitHub Actions workflows and four have none
(baseline, section 1). The existing ones were written separately: the Parser runs
`unittest` on pull requests; the Site lints, tests, builds and deploys; the DV has six
workflows that also carry its weekly data flow. No repository requires a check to pass
before merging, and no check crosses a repository boundary.

One repository changes what CI has to do:

- Running every app's checks on every change would be slow and wasteful. The Site's
  tests and build have nothing to say about a Parser change.
- But "only run what changed" collides with GitHub's required checks: a required job
  that is skipped never reports, and the pull request waits forever.
- CI also becomes part of the release path: images are built there and pulled by the
  server (ADR-0007), and the Site is deployed from there (ADR-0019).

The server is at home behind the router and cannot be reached from GitHub.

## Decision

1. **One CI configuration, written once, with required checks.** The maintainer's
   stated aim is to invest in real CI/CD once, in one repository.
2. **Jobs are scoped by path** with `dorny/paths-filter` (or equivalent): a change under
   `apps/bot/` runs the bot's jobs; a change under `packages/` runs every job that
   depends on that package.
3. **One aggregate job is the only required check.** It runs always, after the others,
   and fails if any job that ran has failed. Branch protection requires that one job, so
   skipped jobs never block a merge.
4. **No monorepo build system** (Nx, Turborepo). Judged overkill at this size.
5. **CI builds the container images** and pushes them to GitHub's container registry.
   The server only pulls. Nothing is built on the server.
6. **No self-hosted runner.** Reasons given: the maintenance it needs, and the risk of
   attaching a machine on the home network to a public repository's workflows.
7. **GitHub never connects into the home network.** Deployments to the server are
   started from inside it (ADR-0007).
8. **Secrets are kept out of the repository by two checks:** a `gitleaks` pre-commit
   hook, and GitHub's push protection.
9. **`main` is protected:** the aggregate check is required and force-pushes are
   blocked (which also protects the rule that ADR history is permanent).
10. **Generated files are checked for staleness:** the TypeScript types in
    `packages/types/` (ADR-0003) fail CI when they do not match the models.
11. **The local check for the Site is a real build** (`npm run build && npm run
    preview`), not the development server, because the development server hides
    build-time failures.
12. **Per-pull-request preview deployments of the Site are not built now.** They can be
    added later without infrastructure changes (ADR-0019).

## Alternatives considered

- **Run everything on every change.** Simple and always correct. Rejected for cost in
  time: the Site alone lints, runs 55 test files and builds about 700 pages.
- **A separate workflow file per app, each with its own `paths:` trigger.** This is
  the common first attempt. Rejected because of the required-check problem described
  above: a workflow that does not trigger cannot satisfy a required check.
- **A build system that works out affected projects** (Nx, Turborepo). It would also
  cache task outputs. Rejected as overkill for now; path filters are a few lines.
- **A self-hosted runner on the server.** It would let CI deploy directly and build
  with the game data to hand. Rejected (decision 6). The cost is that deployment needs
  a command run from home (ADR-0007).
- **Building images on the server.** Rejected: the server is a small laptop whose
  memory is the tightest constraint in the system (ADR-0006).

## Consequences

- A pull request runs only the jobs its paths call for, and one green check means
  "everything relevant passed".
- The path filter map is itself a thing to keep correct. A missing entry means a change
  goes untested without anyone noticing. This is the main risk of the approach.
- Images exist for every commit CI builds, which is what lets staging run any commit
  (ADR-0008).
- Releasing depends on GitHub Actions being up.
- Because deployments are started from home, releasing is impossible while away. This
  was accepted (ADR-0007).

## Gaps and open questions

### G-0004-1. The dependency map between paths and jobs

- **Kind:** design
- **Needed by:** phase 1

The filter map has to encode which app depends on which package, and that `uv.lock`,
`package-lock.json`, the root lint configuration and the workflow files themselves
affect everything. Written by hand it will drift from the real dependency graph in
`pyproject.toml` and `package.json`. Options: generate the map from the workspace
metadata, or add a test that compares the two.

**Defaulted 2026-12-08:** The filter map stays hand-written, for readability, and a unit
test derives the dependency graph from `pyproject.toml` and `package.json` and fails
when the map disagrees. Generating the map adds a build step for a file that changes
rarely. Built 2026-12-29: `.github/path-filters.yaml`, checked by
`tools/ci/test_path_filters.py`.

### G-0004-2. The Site cannot be built in CI without data

- **Kind:** decision
- **Needed by:** phase 4, and earlier for any pull request touching the Site

Today the Site's CI checks out the public Data repository. Under ADR-0009 the data is a
SQLite file in a private bucket and there is no public dataset. A pull-request build of
the Site therefore needs a database from somewhere. Options:

- a small **fixture database** built in CI from fixture JSON committed to the
  repository: needs no secret and works for forks, but tests a toy data set;
- **the real database**, fetched with a read-only token stored as a GitHub secret:
  realistic, but exposes that token to workflow code and is unavailable to forks;
- both: fixtures on pull requests, the real database on `main` and at release.

The same question applies to the bot's tests and to `tests/e2e/`. It also decides
whether a contributor without credentials can build the Site at all.

**Resolved 2026-12-10:** The real database, through a read-only key. One R2 token, limited
to reading production's database bucket, is stored as a repository secret and used only
by pull-request and `main` CI: the job downloads production's current database and builds
the Site, runs the bot's tests and `tests/e2e/` against it. Fixtures were considered and
rejected: references fan out so far that a closed slice of 1 to 3 objects per type is 66
to 81% of all objects (measured 2026-12-10), and a committed full parse or database file
is a copy of the data to keep current. Consequences, accepted:

- CI tests the branch's code against production's current data, not against the
  branch's own database build; changes to the database build are first tested on real
  data in staging or at the gate.
- The key is long-lived and held outside the server (ADR-0022): it is rotated under
  G-0022-7 and can read everything in that bucket, state snapshots included, but write
  nothing. Anyone with push access, the agent's account included, could read it through
  a workflow; that is deliberate access, not accidental (ADR-0022's goal). A leak exposes
  data that is not kept secret (ADR-0009, G-0009-7).
- Forks get no secrets, so their pull requests skip the jobs that need data. Someone
  without credentials cannot build the Site with data.
- Release builds do not use this key; they get a one-hour link from the server
  (ADR-0019, G-0019-3).

**Resolved 2026-12-12:** Extended by ADR-0028: a pull request can name a staging database,
built from its own branch, for CI to use in place of production's. This removes the first
consequence above for pull requests that change the data's shape.

### G-0004-3. When images are built

- **Kind:** decision
- **Needed by:** phase 3

Staging deploys "any commit" by its hash (ADR-0008), so an image must exist for that
commit. Building on every push to every branch is simple but builds many images nobody
uses; building on demand (a manually triggered workflow) adds a wait before each
staging deploy. Related: container packages are private when first pushed and have to
be made public once by hand, and commit-tagged images accumulate without a clean-up
rule.

**Defaulted 2026-12-08:** Images are built on every push to `main` and on every release
tag. A branch commit gets images from a manually triggered workflow when it is wanted on
staging. A scheduled clean-up deletes commit-tagged images older than 30 days unless
they also carry a release tag. Making each package public is a one-time step in the
phase 3 checklist.

### G-0004-4. Tests that need real game data or a GPU

- **Kind:** verification
- **Needed by:** phase 1

The exit condition for phase 1 is "every existing test passes in CI". Some existing
tests may depend on game exports, a Data checkout, Proton or a GPU (the Site has a
`HEAVY_TESTS` switch; the Exporter has 21 test files around a step that launches the
game). Which tests can run on a hosted runner has not been inventoried. Those that
cannot need a marker and a place to run (staging).

**Resolved 2026-12-29:** Every existing test can run on a hosted runner, given the public
Data checkout, and none needs a game export, Proton or a GPU: the tests around those
steps use fakes. Counted in the first run of `ci.yaml`:

| App | Run | Not run |
|---|---|---|
| Bot | 119 | 0 |
| Exporter | 212 | 2, Windows only (since removed with the Exporter's Windows code) |
| News-Scraper | 5 | 0 |
| Orchestrator | 120 | 0 |
| Parser | 418 | 0 |
| Site | 1485 | 4, cases of a recording test that do not apply to that recording |

The Site's `*.heavy.ts` (every chassis on every map) is left out for its length, not its
needs: run it by hand with `npm run vitest:heavy`. The steps that the fakes stand in for
(Steam download, mapper, publishing) are covered only by a run on the server.

### G-0004-5. Pipeline commits against a protected branch

- **Kind:** decision
- **Needed by:** phase 2

The pipeline commits accumulated state on every data release (ADR-0012). If those
commits go to `main`, they must either bypass branch protection or go through it, and
each one would trigger CI. ADR-0012, gap G-0012-1, covers the options; the CI side
(what a state-only commit should run) follows from that choice.

**Resolved 2026-12-09:** The pipeline makes no commits. State is stored as snapshots in
object storage (ADR-0012, G-0012-1), so branch protection on `main` has no exception and
CI never runs because of data.

### G-0004-6. Keeping exactly pinned dependencies current

- **Kind:** decision
- **Needed by:** after cutover

Every dependency is pinned exactly (ADR-0003). Nothing updates them unless someone
does. An automated updater (Dependabot or Renovate) would propose upgrades; note that a
Python dependency change re-runs the long export stage on the next pipeline run
(ADR-0016, G-0016-6). No routine is defined.

**Defaulted 2026-12-08:** Dependabot, monthly, with one grouped pull request per
ecosystem (Python, JavaScript, GitHub Actions). Grouping means the export re-runs at
most once a month for Python upgrades (G-0016-6). Dependabot needs no extra app on a
GitHub repository.

### G-0004-7. Checks for the documents themselves

- **Kind:** design
- **Needed by:** phase 1

`docs/open-questions.md` is generated from the ADRs (ADR-0001). A CI step should
regenerate it and fail on any difference. Broken links between documents could be
checked the same way.

**Defaulted 2026-12-08:** No CI check, in line with the maintainer's answer to G-0001-4:
the generated files are regenerated with `tools/docs/build_docs.py` in the same change
as the edit, and its `--check` mode stays available to run by hand. A link check is not
added.

### G-0004-8. Workflow security on a public repository

- **Kind:** verification
- **Needed by:** phase 3 (before any deploy secret is stored)

The repository will hold secrets for Cloudflare and possibly for the data bucket. The
workflows need the usual hardening: least-privilege `permissions`, no secret-bearing
jobs on pull requests from forks, deploy jobs limited to release tags through a
protected environment, and third-party actions pinned to commit hashes. None of this
is written down yet.

**Resolved 2026-12-11:** The rules are judged by what a mistake can reach, not by what a
leaked token could do (maintainer). They must not stop a clean patch from going to
production overnight without the maintainer: a data release runs at the already-deployed
tag (ADR-0005), and every workflow the server starts for it (the gate's Site upload and
the promotion deploy) runs on that existing tag. So no rule may require a person at
release time; in particular the `production` environment has no required reviewers. The
rules:

1. **Tags are created, moved and deleted only by the maintainer.** A tag ruleset on this
   repository allows only `Surxe` to bypass it, so only the maintainer can cut a release
   (`wrf release`, ADR-0005) and a pushed tag is never moved (G-0005-2). The agent account
   (`Surxe-dev`) keeps write access to branches. This restriction applies to this
   repository only; the agent's release rights on other repositories are unchanged unless
   stated there.
2. **Release images are deployed by digest.** Any branch workflow can request package
   write access and push an image under an existing tag, so the deploy records each
   image's digest at release and the server pulls by digest.
3. **One Cloudflare token per Worker.** The production token is limited to the production
   Worker and held in a `production` environment usable only from tags; the staging token
   is limited to the staging Worker and held in a `staging` environment usable from any
   branch (staging deploys arbitrary commits, ADR-0008, G-0008-8). Cloudflare has offered
   tokens limited to specified Workers since 2026-09-15 (recorded in
   `docs/research/external-facts.md`).
4. **Workflow hygiene, enforced by a required check.** The default `GITHUB_TOKEN` is
   read-only and every job declares its `permissions:`; allowed triggers are
   `pull_request`, `push` and `workflow_dispatch` (never `pull_request_target`, and never
   `workflow_run` acting on pull-request output with secrets); third-party actions are
   pinned to full commit hashes and kept current by Dependabot; untrusted values (pull
   request titles, branch names, workflow inputs such as the one-hour link of ADR-0019,
   G-0019-3) reach `run:` only through `env`, and the link is masked before any step can
   log it. `zizmor` and `actionlint` run as a required check, added to the `protect-core`
   ruleset once CI exists (decision 9).
5. **Pull requests from forks need approval before their workflows run.**

Accepted: the read-only database key (G-0004-2) and the staging token are reachable from
any branch. The settings only the maintainer can apply are G-0004-9.

### G-0004-9. Apply the workflow hardening settings

- **Kind:** action
- **Needed by:** phase 3, before the first secret is stored in GitHub

The agent's account cannot read or change the repository's Actions settings or rulesets,
so the maintainer applies and checks these (G-0004-8):

- a tag ruleset on all tags, bypass `Surxe` only, blocking creation, update and deletion;
- default workflow permissions set to read-only;
- approval required before workflows run for pull requests from forks;
- environments `production` (deployment rule: tags only; no required reviewers) and
  `staging` (any branch);
- the two Cloudflare tokens created as account-owned tokens scoped to their specified
  Worker, and stored in their environments;
- once CI exists, the `zizmor`/`actionlint` check and the aggregate check added as
  required status checks in `protect-core`.

**Approach agreed 2026-12-11** (still to be done):

- **Two parts.** The tag ruleset, the read-only default token, the fork approval and the
  two environments depend on nothing and can be applied at any time. The Cloudflare
  tokens wait until the Workers exist, and the required checks until CI exists.
- **Applied by a checked-in script** with a `--check` mode that reports differences and
  changes nothing. The maintainer runs it, because it needs administrator rights.
- **The tag ruleset's bypass is the "Repository admin" role.** GitHub's documentation
  describes bypass for roles, teams and apps, not for a named user. The maintainer is
  expected to be this repository's only administrator; the script checks that.
- **The `production` environment's tags-only rule is tested against the ref the workflow
  runs on**, not against an input. See ADR-0008, G-0008-8, for what that requires of the
  deploy workflow.

State on 2026-12-11, as far as the agent's account can see: `protect-core` is active on
`main`; there is no tag ruleset and no environment. The Actions settings are not
readable by that account.

## References

- `docs/research/2026-10-baseline.md`, section 1.
- `dorny/paths-filter`: https://github.com/dorny/paths-filter
