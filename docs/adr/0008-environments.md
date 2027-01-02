# ADR-0008: Environments: local, staging and production

| | |
|---|---|
| Status | Accepted |
| Decided | 2026-10-08 (test bot, configurable sinks), 2026-10-09 (staging), 2026-10-10 (staging through the deploy script, same gate) |
| Record state | Reviewed |
| Decided by | The maintainer. Analysis and drafting by Claude (AI assistant). |
| Related | ADR-0006 (hosting), ADR-0007 (deployment), ADR-0014 (swap gate), ADR-0016 (DVC), ADR-0019 (Cloudflare), ADR-0022 (secrets) |

## Context

Today there is one environment: production. The pipeline's outputs are hard-wired to
public places. `PUSH` and `INDEX` commit to the live Data repository (the remote is
fixed in the code), `SITE-DEPLOY` publishes the live site, the discount run dispatches
the live DV workflow, and the one bot token belongs to the live bot. Trying a change
end to end means either doing it in production or switching stages off by hand with
`SHOULD_*` flags and hoping the right ones were chosen.

The maintainer first asked whether a complete local end-to-end run would remove the
need for a test environment. It cannot, for a reason specific to this project: the
workstation's game data is stale. Patches are only downloaded and processed on the
server, so pipeline work and end-to-end testing have to happen there.

The maintainer then asked for a test environment "with minimal differences from
production".

## Decision

1. **A staging environment exists, and differs from production only in three things:**
   where outputs go, which credentials it uses, and its ports and hostnames. Same
   images, same Compose file, same pipeline, same deploy script.
2. **It runs on the same guest as production**, as a separate Compose project, and it
   is complete end to end: staging pipeline, staging database, staging object storage,
   staging API, a test Discord bot, and the Site built against the staging database and
   served at a staging hostname behind a login (ADR-0019).
3. **It is always deployed with the deploy script** (`deploy --env staging <ref>`),
   never started by hand, so every staging run also exercises the deployment path
   (ADR-0007).
4. **It reuses production's downloaded game files read-only.** Staging never downloads
   the game and so needs no Steam login (ADR-0016).
5. **Every output destination in the pipeline is configuration** ("configurable
   sinks"), with named profiles. Nothing a non-production profile does can touch
   anything public.
6. **A second Discord bot identity** (its own token, a private test server) is used
   outside production.
7. **One lock is shared by every pipeline run on the machine.** Production and staging
   pipelines never run at the same time, so the guest's memory limit holds (ADR-0006).
   During the migration the old host pipeline takes the same lock (ADR-0025).
8. **Staging runs the same swap gate as production**, with the same thresholds,
   comparing its candidate database against production's current one. Its gate report
   therefore doubles as a description of what a branch would change (ADR-0014).
9. **Staging data is short-lived**: its published databases expire after 14 days
   (ADR-0015).
10. **Per-pull-request preview sites are not staging and are not built now**
    (ADR-0004). A preview would show Site code against production data; staging shows
    the whole chain.

## Alternatives considered

- **No staging; rely on unit tests and careful releases.** Rejected: most of the risk
  in this system is in the joins between stages and in real game data, which unit tests
  with fixtures do not reach.
- **A full local end-to-end environment on the workstation instead.** Rejected: stale
  data, as above. Local remains useful for unit tests and for working on one app.
- **Staging on a separate guest or machine.** Better isolation, and it was part of a
  proposed security design (ADR-0022). Rejected with that design: more to manage, and
  the machine has no memory to spare for a second copy of anything.
- **Staging only for the Site** (preview deployments). Rejected as insufficient: the
  Site is the part least likely to break silently.
- **A staging pipeline with its own download of the game.** Rejected: 15 GB more disk,
  a second Steam login, and nothing learned from it.

## Consequences

- A change to any stage can be run through the whole chain, on real current data,
  without anything public changing.
- The deploy script and the swap gate are exercised often, not only on release day.
- Staging shares a machine, a memory limit, a Docker daemon and a data volume with
  production. It is production-like, not isolated: a staging run delays a production
  run that arrives while it holds the lock, and a mistake in staging's configuration
  could in principle write to a production path.
- Staging needs its own set of external resources: buckets, a tunnel, a hostname, a
  bot, tokens. Each has to be created once (ADR-0022).
- The pipeline code has to be reworked so that no destination is hard-wired. This is a
  precondition for everything else here.

## Gaps and open questions

### G-0008-1. Is "dev" on the server a third environment

- **Kind:** decision
- **Needed by:** phase 3

The decisions describe two things on the server besides production: a Compose project
run from a working copy (`-p wrfdb-dev --profile dev`), and staging, deployed by
script from CI-built images. The original staging decision placed staging "on the same
guest as the dev Compose project", which can be read as either "they are the same" or
"they sit side by side".

**Proposed default:** treat them as two environments with different purposes.

| | Code comes from | Started by | For |
|---|---|---|---|
| Local | working copy on the workstation | hand | unit tests, one app at a time |
| Dev | working copy on the server | hand | iterating on pipeline code against real data |
| Staging | CI-built image, any commit | deploy script | end-to-end proof before a release |
| Production | CI-built image, release tag | deploy script | users |

If that is right, dev and staging need separate project names, output locations and
lock handling, and "dev" needs its own rule about what it may write to.

**Defaulted 2026-12-08:** The proposed default is adopted: local, dev, staging and
production are four environments, as in the table, with separate Compose project names,
output locations and lock handling for dev and staging. Dev may write only to its own
output folder and never to object storage.

### G-0008-2. Staging storage: a prefix or separate buckets

- **Kind:** decision
- **Needed by:** phase 3

The decisions say staging writes to "a dev prefix" in object storage and that its
databases live under "its own prefix". The storage provider's access tokens can be
limited to whole buckets but not to a prefix inside a bucket
(`docs/research/external-facts.md`). With a shared bucket, staging's token could
therefore overwrite production's objects, and public access (granted per bucket) could
not differ between the two. Separate staging buckets were proposed during the secrets
discussion as part of a design that was rejected as a whole; this point was not decided
on its own.

**Proposed default:** separate staging buckets, one for assets and one for databases,
each with its own token.

**Defaulted 2026-12-08:** The proposed default is adopted: separate staging buckets, one
for assets and one for databases, each with its own token, so a staging token cannot
reach production's objects.

**Resolved 2026-12-10:** Confirmed: separate staging buckets, one for assets and one
for databases, each with its own token. ADR-0012 (decision 10) and ADR-0020 depend on
it: staging writes its snapshots to its own expiring database bucket, and its asset
bucket is public on its own terms. Staging also holds a third token, read-only on
production's database bucket, to read production's latest snapshot and to compare with
production in the gate. It can read everything in that bucket but write nothing, so a
staging token still cannot change production's objects.

### G-0008-3. What staging does with accumulated state

- **Kind:** design
- **Needed by:** phase 2

The production pipeline reads `state/`, updates it and commits it (ADR-0012). Staging
must read the same state to produce a comparable database, but must never push its
changes to the shared history. The log says staging's lockfile "stays in the dev
workspace"; state was not addressed. Staging also has to start from production's
current state, which only exists in git after production's last commit.

**Resolved 2026-12-09:** State is no longer in git (ADR-0012). Each staging run loads
production's latest state snapshot with a read-only credential for production's
database bucket, and writes its own snapshots to staging's database bucket, where they
expire after 14 days. Staging never starts from its own earlier snapshot, and never
reads the state of the commit it is deploying.

### G-0008-4. The scheduled jobs in staging

- **Kind:** decision
- **Needed by:** phase 3

Should staging run the update probe and the discount watch on a timer, or only when
asked? If on a timer, a new patch would be processed twice, once per environment, with
the two runs queueing on the lock. If only on request, staging does not test the
scheduled path.

**Proposed default:** no timers in staging; the same commands are run by hand or by the
deploy script when a staging run is wanted.

**Defaulted 2026-12-08:** The proposed default is adopted: no timers in staging. The
same commands run by hand or from the deploy script when a staging run is wanted.

### G-0008-5. Staging's shared write access to the stage cache

- **Kind:** verification
- **Needed by:** phase 2

Staging and production share one DVC cache so that staging can reuse production's
stage outputs (ADR-0016). Staging can therefore add entries that production may later
reuse (a staging run with production-identical inputs is, by design, interchangeable),
and a cache clean-up run from one environment can delete entries the other still needs
unless told about it (`docs/research/external-facts.md`). The clean-up procedure must
name every workspace. See G-0016-3.

### G-0008-6. Data release ids in staging

- **Kind:** design
- **Needed by:** phase 2

A data release id is the game version plus a counter (ADR-0015). If staging counts
independently, a staging database and a production database can carry the same id with
different contents. Staging ids need to be visibly different (for example a suffix),
and the gate's "not older than production" check has to cope with that.

**Defaulted 2026-12-08:** Staging ids carry a suffix: `<game version>.<n>-staging`, with
`n` counted separately in staging's own bucket. The gate's "not older than production"
check compares the game version and `n` and ignores the suffix.

*Extended 2027-01-01:* dev's ids end in `-dev`, for the same reason: dev counts in its own folder,
so with staging's suffix the two could give one id to different databases.

*Changed 2027-01-01:* outside production the gate compares the game version only, not `n`. Since
staging counts on its own, its first build of a game version would otherwise count as older than
production's second, and be blocked.

### G-0008-7. Credentials that staging shares with production

- **Kind:** decision
- **Needed by:** phase 3

Staging has its own bot token and tunnel. Not yet decided for staging: the email
sender for run reports (same account with a marked subject line, or no email), the Jev
classifier key used for discount mapping (ADR-0017), the GitHub token, and read access
to production's database bucket (needed for the gate comparison in decision 8).

**Defaulted 2026-12-08:** Staging run reports use the same sender with a `[staging]`
subject prefix (also G-0024-4). Staging uses the same Jev classifier key, since it is a
paid API key whose misuse costs only money. Staging gets no GitHub token, because it
never pushes state. Staging gets a read-only token for production's database bucket, for
the gate comparison.

**Resolved 2026-12-10:** The default is confirmed except for the GitHub token. Each
staging gate run uploads its own Site version through the deploy workflow (ADR-0014,
G-0014-2), and starting that workflow needs a token, so staging gets a GitHub token of
its own, limited to this repository and to starting workflows (Actions: read and
write), with no content write. The rest stands: same email sender with a `[staging]`
subject prefix, same Jev classifier key, and a read-only token for production's
database bucket, used to read production's latest snapshot (ADR-0012, decision 10) and
for the gate comparison.

### G-0008-8. How the staging Site gets built and deployed

- **Kind:** design
- **Needed by:** phase 4

The production Site is deployed by a GitHub Actions workflow at a release tag
(ADR-0019). The staging Site must be built from an arbitrary commit against the staging
database and deployed to the staging hostname. That needs a variant of the workflow
that takes a commit and an environment, and a way for the guest to trigger it. An
earlier wording described this as a "preview deploy"; the later decision (a named
staging environment behind a login) replaces it.

**Defaulted 2026-12-11:** The deploy workflow takes two inputs, the ref and the
environment. The guest's deploy script starts it with `staging` and the ref being
deployed, passing a one-hour link to staging's candidate database (ADR-0019, G-0019-3).
It uploads a version and then deploys it to the staging Worker, the same two steps as
production (ADR-0014, G-0014-2). The `staging` environment accepts any branch (ADR-0004,
G-0004-8).

**Resolved 2026-12-11:** Confirmed, with one correction. A production deploy is started
**on the release tag itself** (the tag is the ref of the `workflow_dispatch` call), not
on `main` with the tag as an input: the `production` environment accepts only tags, and
GitHub tests the ref the workflow runs on (ADR-0004, G-0004-9). For production the
workflow builds the ref it runs on and fails if the ref input names another. A staging
run is started on a branch, with the commit to build as the input.

### G-0008-9. What can be done on the workstation

- **Kind:** design
- **Needed by:** phase 2

"Local" is where most editing happens, and its data is stale. It needs a defined way
to get a database to work against: download the current production database (which
needs a credential on the workstation, since the bucket is private), or build a small
one from fixtures. This is the same question as ADR-0004, G-0004-2, and should have the
same answer.

**Defaulted 2026-12-11:** Same answer as ADR-0004, G-0004-2: the workstation works
against production's current database, downloaded with a read-only token of its own that
is kept outside any repository (ADR-0022). Agents on the workstation run stages locally
against local exports when they work on the Parser or the Exporter.

### G-0008-10. Protection against a staging run writing to production

- **Kind:** design
- **Needed by:** phase 2

Decision 5 depends on configuration being right. A second line of defence would be for
each profile's credentials to be unable to write to the other's destinations (which
G-0008-2 and ADR-0022 partly provide) and for the pipeline to refuse to start if its
profile name and its destinations disagree.

**Defaulted 2026-12-08:** Both lines are adopted. At start-up the pipeline checks that
every destination bucket and folder in its settings belongs to its profile (by name),
and refuses to run otherwise. Credentials are separated by G-0008-2.

*Implemented 2027-01-01* (`wrfdb_common.profiles`). The destinations are in
`deploy/<environment>/settings.env` (ADR-0007, G-0007-9), and the environment is named on the
command line, so the two can disagree. "By name" means:

- a bucket is called exactly `wrfdb-<environment>-databases` or `wrfdb-<environment>-assets`;
- a folder's path, with links followed, ends in `databases/<environment>` or
  `assets/<environment>`;
- what it holds is part of the name because the asset bucket is public and the databases are not;
- the store that staging and dev read production's state from must be production's;
- dev's own destinations must be folders (G-0008-1).

The workspace, the cache and the local state copies are not settings: their places follow from
`WRF_ROOT` and the environment's name. A new kind of destination joins the check when it is built.

### G-0008-11. Can dev run the bot

- **Kind:** decision
- **Needed by:** phase 3

If G-0008-1 makes dev a third environment, it runs from a working copy on the server.
That is the arrangement ADR-0007 rejects for production: today the production bot
runs from a clone on the host, and has run an uncommitted branch because of it. Nothing
yet says whether the dev Compose project may start the bot at all, or with which
token. ADR-0022 assigns the test bot token to staging only.

Open: may dev run the bot; if so, is it limited to the test bot token, and what stops
the production token from being mounted into the dev project (for example, the
production token file being readable only by the production Compose project)?

**Defaulted 2026-12-08:** Dev may run the bot, with the test bot token only, and only
while staging's bot is stopped, since one token can only sensibly run once. The dev
Compose project never mounts the production token, and the bot refuses to start when the
application id of its token does not match the one configured for its profile.

### G-0008-12. Testing more than one pull request at a time

- **Kind:** decision
- **Needed by:** phase 3

Staging is a single slot: one Compose project, one hostname and tunnel, one test bot,
one staging Site. `deploy --env staging <ref>` replaces whatever was deployed, so only
one pull request can be tested end to end at a time. Pipeline runs are serialised by
the machine-wide lock (decision 7) in any case; what cannot be multiplied cheaply is the
always-running part (API, bot, hostname) on a guest with about 2.5 GiB (ADR-0006).

Ways to test more than one, cheapest first:

1. Site-only preview deployments per pull request (ADR-0019, decision 8): Site code
   against production data, no pipeline.
2. Per-pull-request staging outputs: staging names its databases and gate reports per
   pull request in the staging bucket, so a result survives the next deploy. The
   "live in staging" slot stays single.
3. Full per-pull-request environments. Not affordable on this machine.

**Resolved 2026-12-09:** One end-to-end staging slot for now. Site-only previews (1) are
the next step when wanted; per-pull-request environments (2) come after them, not
before.

### G-0008-13. A production run waits behind staging

- **Kind:** design
- **Needed by:** phase 3

Decision 7 serialises every pipeline run on one lock, with no priority. A patch that
lands while a staging (or dev) run holds the lock waits for that run to finish, which
can include an export. A production run must never wait behind a non-production run:
this is a business requirement (maintainer, 2026-12-10).

**Proposed default:** production pre-empts. When a production run finds the lock held
by a non-production run, it stops that run (its pipeline container), waits for the lock
and takes it; the stopped run is reported as pre-empted and can be run again. This is
safe because a non-production run writes nothing production uses before its own
snapshot upload (ADR-0012, decision 10), a stopped stage is simply re-run by DVC, and a
staging promotion stopped part-way is retried (ADR-0014, G-0014-2). To verify: that
DVC writes cache entries atomically, so a run stopped mid-write cannot leave a partial
entry in the cache that production shares (decision 4 of ADR-0016). The lock records
which environment holds it, so the waiting run can tell production from the rest.

**Resolved 2026-12-10:** Production pre-empts staging and dev, with two corrections to the
default:

- **The lock records its holder.** Once taken, the lock file records the holder's
  environment and Compose project.
- **Only `staging` and `dev` are pre-empted.** A production run that finds the lock held
  by either stops that project's one-off run containers, which are the pipeline and any
  stage container it started, such as the Exporter, chosen by Compose label. These are
  siblings started through the Docker socket (ADR-0016, G-0016-2), not children, so
  stopping the pipeline alone would leave the Exporter running the game. The project's
  always-running API and bot are left alone. The production run then takes the lock with
  a blocking call; `flock` releases it when the holder's process dies. The stopped run is
  reported as pre-empted (ADR-0024) and is re-run by hand.
- **If the holder is production, or the record cannot be read, the run waits.** This
  covers the old host pipeline during the migration (ADR-0025), which is production, and
  the moment between taking the lock and writing the record.

Verified on 2026-12-10 by reading dvc-objects 5.3.1 and dvc-data 3.18.3: a cache entry is
added by a single hard link (`os.link`) or by a copy to a temporary name followed by a
rename, and directory manifests are written the same way after their files. A run
stopped mid-write leaves at most a stray temporary file or unreferenced objects, which
cache clean-up removes, and never a partial entry. Stage outputs enter the cache only
after the stage's command finishes. A non-production run writes nothing production uses
before its own snapshot upload (ADR-0012, decision 10). A staging promotion stopped part
way is retried (ADR-0014, G-0014-2), and a Site version uploaded by its workflow serves
no traffic.

## References

- `docs/research/2026-10-baseline.md`, section 2.
- ADR-0014 for the gate that staging shares.
