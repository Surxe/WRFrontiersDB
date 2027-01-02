# Open questions

Every gap named in the ADRs, in one place. **This file is generated** by
`tools/docs/build_docs.py` from the "Gaps and open questions" section of
each ADR. Do not edit it; edit the ADR and regenerate.

A gap is one of four kinds:

- **decision**: the maintainer has to choose;
- **verification**: a fact has to be checked or measured;
- **design**: something has to be worked out and written down;
- **action**: something has to be done.

A gap is in one of three states:

- **open**: still to be closed;
- **defaulted**: a minor decision or design gap that an agent closed by adopting
  its recommendation, without maintainer review. It stands unless the maintainer
  reopens it (by deleting the `Defaulted` note) or confirms it (with a `Resolved`
  note);
- **resolved**: settled by the maintainer.

Open: 45. Defaulted: 84. Resolved: 90.

## Counts

| Kind | Open | Defaulted |
|---|---|---|
| decision | 4 | 31 |
| verification | 25 | 0 |
| design | 5 | 53 |
| action | 11 | 0 |

## By ADR

### ADR-0002: One repository for all WRF code

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0002-5](adr/0002-one-repository.md) | action | phase 5 (cutover) | Order of archiving against the old DV redirect page |

### ADR-0003: Repository layout and workspaces

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0003-6](adr/0003-repository-layout.md) | verification | phase 4 | The published codec file is used from outside |

### ADR-0004: Continuous integration and required checks

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0004-9](adr/0004-continuous-integration.md) | action | phase 3, before the first secret is stored in GitHub | Apply the workflow hardening settings |

### ADR-0005: Versioning and release model

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0005-4](adr/0005-versioning-and-releases.md) | design | phase 3 | Rolling back |
| [G-0005-5](adr/0005-versioning-and-releases.md) | design | phase 3 | How the pipeline knows which release is deployed |

### ADR-0007: Containers, images and deployment

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0007-5](adr/0007-containers-and-deployment.md) | design | phase 3 | The deploy script is unspecified |
| [G-0007-10](adr/0007-containers-and-deployment.md) | verification | phase 3 | Image size and pull time |

### ADR-0008: Environments: local, staging and production

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0008-5](adr/0008-environments.md) | verification | phase 2 | Staging's shared write access to the stage cache |

### ADR-0009: Data store: a SQLite file, rebuilt and swapped

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0009-9](adr/0009-data-store.md) | action | phase 4 | The list of run-time data files |

### ADR-0011: Object shape: three tiers

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0011-5](adr/0011-object-shape-three-tiers.md) | verification | the API phase | How much `detail` weighs, and who can see it |

### ADR-0012: Accumulated state lives in versioned snapshots in object storage

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0012-9](adr/0012-accumulated-state.md) | action | phase 3 | B2 retention and credential |

### ADR-0013: Slugs and link stability

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0013-2](adr/0013-slugs-and-link-stability.md) | verification | phase 4 | The redirect limit |
| [G-0013-6](adr/0013-slugs-and-link-stability.md) | verification | phase 4 (on staging) | Redirect sources and trailing slashes |
| [G-0013-8](adr/0013-slugs-and-link-stability.md) | verification | not scheduled | The evidence window is short |

### ADR-0014: The swap gate

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0014-9](adr/0014-swap-gate.md) | action | phase 5 (cutover) | The patch-day runbook |

### ADR-0015: Data release ids and the database archive

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0015-3](adr/0015-data-releases-and-db-archive.md) | design | phase 3 | What a rollback restores |
| [G-0015-4](adr/0015-data-releases-and-db-archive.md) | verification | not scheduled | The claim that a patch database can be rebuilt |
| [G-0015-5](adr/0015-data-releases-and-db-archive.md) | verification | phase 3 | Storage rules to confirm at set-up |

### ADR-0016: Pipeline stage caching with DVC

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0016-4](adr/0016-pipeline-stage-caching.md) | verification | phase 2 | How fast the cache grows |
| [G-0016-5](adr/0016-pipeline-stage-caching.md) | verification | phase 2 | Whether stages are deterministic |

### ADR-0017: Discount data

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0017-3](adr/0017-discount-data.md) | verification | phase 2 | What exactly `manual_mapping.json` does |
| [G-0017-7](adr/0017-discount-data.md) | verification | phase 2 | Detection depends on a third party's page |

### ADR-0018: API rollout in waves

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0018-4](adr/0018-api-rollout.md) | decision | not scheduled | What triggers waves 2 and 3 |
| [G-0018-7](adr/0018-api-rollout.md) | decision | before wave 3 is designed | How much of the Site the API serves |

### ADR-0019: Cloudflare for DNS, site hosting and the tunnel

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0019-6](adr/0019-cloudflare-dns-hosting-tunnel.md) | verification | phase 4 | Things to confirm on staging |
| [G-0019-7](adr/0019-cloudflare-dns-hosting-tunnel.md) | verification | phase 5 | The old DV stub and archiving |
| [G-0019-8](adr/0019-cloudflare-dns-hosting-tunnel.md) | action | phase 0 | Account security |
| [G-0019-9](adr/0019-cloudflare-dns-hosting-tunnel.md) | verification | phase 4 | Limits to keep in view |

### ADR-0020: Assets: object storage, image formats and models

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0020-4](adr/0020-assets-images-and-models.md) | verification | phase 4 (on staging) | Model files: caching, compression and cross-origin access |
| [G-0020-6](adr/0020-assets-images-and-models.md) | verification | phase 2 | The encoder is an input to the hash |
| [G-0020-7](adr/0020-assets-images-and-models.md) | verification | phase 4 | Quality was judged on one kind of image |
| [G-0020-8](adr/0020-assets-images-and-models.md) | verification | phase 4 | WebP in Discord embeds |

### ADR-0021: URL structure of the merged site

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0021-1](adr/0021-site-url-structure.md) | verification | phase 4 (on staging) | Redirects, real pages and trailing slashes on the host |
| [G-0021-3](adr/0021-site-url-structure.md) | verification | phase 4 | Outside users of files that are moving |
| [G-0021-5](adr/0021-site-url-structure.md) | action | phase 5 (cutover) | Legal pages and the Discord application |
| [G-0021-7](adr/0021-site-url-structure.md) | action | phase 4 | Sitemap and robots file |
| [G-0021-8](adr/0021-site-url-structure.md) | verification | phase 4 | `/shoulder_profiles` and other existing redirects |

### ADR-0022: Secrets and the AI agent's access

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0022-1](adr/0022-secrets-and-agent-access.md) | action | phase 0 | The guard does not exist yet |
| [G-0022-10](adr/0022-secrets-and-agent-access.md) | verification | with G-0022-1 | A guard for the second agent harness |
| [G-0022-11](adr/0022-secrets-and-agent-access.md) | decision | phase 3 | An expired Steam login stops the update probe |

### ADR-0023: Backups and recovery

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0023-1](adr/0023-backups-and-recovery.md) | verification | phase 3 | What the dump includes and excludes, exactly |
| [G-0023-6](adr/0023-backups-and-recovery.md) | action | phase 0 (it should be started with the DNS move) | `docs/cloudflare.md` does not exist yet |

### ADR-0025: Migration strategy

| Gap | Kind | Needed by | Question |
|---|---|---|---|
| [G-0025-1](adr/0025-migration-strategy.md) | decision | before phase 5; ideally sketched before phase 3, since it shapes the deploy script | The cutover procedure and rollback are not decided |
| [G-0025-8](adr/0025-migration-strategy.md) | action | phase -1 | No estimate |
| [G-0025-9](adr/0025-migration-strategy.md) | design | phase 5 | Moving the bot |

## Defaulted

Closed on an agent's recommendation and not reviewed by the maintainer. The
note under each gap says what was adopted.

| Gap | Kind | Defaulted | Question |
|---|---|---|---|
| [G-0003-8](adr/0003-repository-layout.md) | design | 2026-12-08 | The `wrf` command |
| [G-0003-9](adr/0003-repository-layout.md) | decision | 2026-12-08 | Agent instruction files |
| [G-0003-10](adr/0003-repository-layout.md) | design | 2026-12-08 | End-to-end tests are named but not designed |
| [G-0004-1](adr/0004-continuous-integration.md) | design | 2026-12-08 | The dependency map between paths and jobs |
| [G-0004-3](adr/0004-continuous-integration.md) | decision | 2026-12-08 | When images are built |
| [G-0004-6](adr/0004-continuous-integration.md) | decision | 2026-12-08 | Keeping exactly pinned dependencies current |
| [G-0004-7](adr/0004-continuous-integration.md) | design | 2026-12-08 | Checks for the documents themselves |
| [G-0005-1](adr/0005-versioning-and-releases.md) | decision | 2026-12-08 | The exact form of the version string |
| [G-0005-2](adr/0005-versioning-and-releases.md) | decision | 2026-12-08 | A tag whose build fails |
| [G-0005-6](adr/0005-versioning-and-releases.md) | design | 2026-12-08 | Schema and API version rules |
| [G-0005-7](adr/0005-versioning-and-releases.md) | decision | 2026-12-08 | Urgent fixes |
| [G-0006-10](adr/0006-hosting-topology.md) | decision | 2026-12-08 | Host upgrades |
| [G-0007-3](adr/0007-containers-and-deployment.md) | decision | 2026-12-08 | Three environments, two names |
| [G-0007-4](adr/0007-containers-and-deployment.md) | decision | 2026-12-08 | How selective a deployment must be |
| [G-0007-6](adr/0007-containers-and-deployment.md) | decision | 2026-12-08 | How `wrf release` reaches the guest |
| [G-0007-7](adr/0007-containers-and-deployment.md) | decision | 2026-12-08 | Are the images public |
| [G-0007-8](adr/0007-containers-and-deployment.md) | design | 2026-12-08 | Logs |
| [G-0008-1](adr/0008-environments.md) | decision | 2026-12-08 | Is "dev" on the server a third environment |
| [G-0008-4](adr/0008-environments.md) | decision | 2026-12-08 | The scheduled jobs in staging |
| [G-0008-6](adr/0008-environments.md) | design | 2026-12-08 | Data release ids in staging |
| [G-0008-9](adr/0008-environments.md) | design | 2026-12-11 | What can be done on the workstation |
| [G-0008-10](adr/0008-environments.md) | design | 2026-12-08 | Protection against a staging run writing to production |
| [G-0008-11](adr/0008-environments.md) | decision | 2026-12-08 | Can dev run the bot |
| [G-0010-1](adr/0010-database-schema.md) | design | 2026-12-11 | The actual table definitions |
| [G-0010-3](adr/0010-database-schema.md) | design | 2026-12-08 | What a `refs` row contains |
| [G-0010-4](adr/0010-database-schema.md) | design | 2026-12-11 | Text search does not cover what the bot does today |
| [G-0010-6](adr/0010-database-schema.md) | design | 2026-12-08 | Generating models from current JSON |
| [G-0010-7](adr/0010-database-schema.md) | design | 2026-12-08 | How localization is exposed |
| [G-0010-8](adr/0010-database-schema.md) | design | 2026-12-08 | The contents of `meta` |
| [G-0010-9](adr/0010-database-schema.md) | decision | 2026-12-08 | Whether promoted columns duplicate or replace document fields |
| [G-0011-3](adr/0011-object-shape-three-tiers.md) | design | 2026-12-11 | The format of the lifting map |
| [G-0011-4](adr/0011-object-shape-three-tiers.md) | design | 2026-12-11 | When a sub-structure deserves to be an object |
| [G-0011-6](adr/0011-object-shape-three-tiers.md) | design | 2026-12-08 | Validating twice |
| [G-0012-7](adr/0012-accumulated-state.md) | decision | 2026-12-08 | Reviewing what the pipeline commits |
| [G-0012-8](adr/0012-accumulated-state.md) | design | 2026-12-08 | The probe marks a patch handled when the run starts |
| [G-0013-1](adr/0013-slugs-and-link-stability.md) | design | 2026-12-08 | On Cloudflare, a redirect wins over a real page |
| [G-0013-3](adr/0013-slugs-and-link-stability.md) | design | 2026-12-08 | Chains and loops |
| [G-0013-4](adr/0013-slugs-and-link-stability.md) | decision | 2026-12-08 | A reused name silently points somewhere else |
| [G-0013-5](adr/0013-slugs-and-link-stability.md) | design | 2026-12-08 | Seeding the history at migration |
| [G-0013-7](adr/0013-slugs-and-link-stability.md) | decision | 2026-12-08 | An object that changes type |
| [G-0014-3](adr/0014-swap-gate.md) | design | 2026-12-08 | Where the gate's code lives and what runs it |
| [G-0014-4](adr/0014-swap-gate.md) | design | 2026-12-08 | The count threshold on small types |
| [G-0014-5](adr/0014-swap-gate.md) | design | 2026-12-08 | Canaries that name game objects |
| [G-0014-6](adr/0014-swap-gate.md) | design | 2026-12-08 | Which localization keys are checked |
| [G-0014-8](adr/0014-swap-gate.md) | design | 2026-12-08 | What exactly the discount-week release re-checks |
| [G-0015-1](adr/0015-data-releases-and-db-archive.md) | design | 2026-12-08 | A quiet period can lose a patch database |
| [G-0015-2](adr/0015-data-releases-and-db-archive.md) | design | 2026-12-08 | Where the counter `n` comes from |
| [G-0015-7](adr/0015-data-releases-and-db-archive.md) | design | 2026-12-08 | Local copies and the stage cache |
| [G-0016-3](adr/0016-pipeline-stage-caching.md) | design | 2026-12-11 | Cleaning a cache that several workspaces share |
| [G-0016-6](adr/0016-pipeline-stage-caching.md) | decision | 2026-12-08 | Every dependency upgrade re-runs the export |
| [G-0017-2](adr/0017-discount-data.md) | design | 2026-12-11 | The matcher, and Jev's place in it |
| [G-0017-4](adr/0017-discount-data.md) | design | 2026-12-08 | Robot expansion and what a discount item is |
| [G-0017-5](adr/0017-discount-data.md) | decision | 2026-12-08 | Prediction history as state |
| [G-0017-6](adr/0017-discount-data.md) | design | 2026-12-08 | The link-preview screenshot |
| [G-0017-8](adr/0017-discount-data.md) | decision | 2026-12-08 | How often the watch runs and when it reports |
| [G-0018-1](adr/0018-api-rollout.md) | decision | 2026-12-08 | A hostname is needed now |
| [G-0018-2](adr/0018-api-rollout.md) | decision | 2026-12-08 | Who can reach the placeholder |
| [G-0018-5](adr/0018-api-rollout.md) | design | 2026-12-11 | The bot's query rules as an API |
| [G-0018-6](adr/0018-api-rollout.md) | design | 2026-12-08 | Versioning the API |
| [G-0018-8](adr/0018-api-rollout.md) | design | 2026-12-11 | Purging the API cache, and its token |
| [G-0019-2](adr/0019-cloudflare-dns-hosting-tunnel.md) | design | 2026-12-11 | The DNS move, step by step |
| [G-0019-4](adr/0019-cloudflare-dns-hosting-tunnel.md) | design | 2026-12-08 | Two things can deploy the Site |
| [G-0019-5](adr/0019-cloudflare-dns-hosting-tunnel.md) | design | 2026-12-08 | Image and model domains, and cross-origin requests |
| [G-0019-10](adr/0019-cloudflare-dns-hosting-tunnel.md) | decision | 2026-12-08 | `www` and other names |
| [G-0020-2](adr/0020-assets-images-and-models.md) | decision | 2026-12-08 | Nothing deletes assets |
| [G-0020-3](adr/0020-assets-images-and-models.md) | design | 2026-12-08 | How code in the browser gets hashes and copies |
| [G-0020-5](adr/0020-assets-images-and-models.md) | design | 2026-12-08 | Details the encoding rule leaves open |
| [G-0020-9](adr/0020-assets-images-and-models.md) | design | 2026-12-08 | Upload mechanics |
| [G-0021-2](adr/0021-site-url-structure.md) | decision | 2026-12-08 | Which address is canonical for the latest week |
| [G-0021-6](adr/0021-site-url-structure.md) | design | 2026-12-08 | How staging-only pages are kept out of production |
| [G-0022-3](adr/0022-secrets-and-agent-access.md) | design | 2026-12-11 | File permissions for secrets inside containers |
| [G-0023-5](adr/0023-backups-and-recovery.md) | design | 2026-12-08 | Where operational state lives |
| [G-0024-1](adr/0024-observability.md) | decision | 2026-12-08 | Which silent failures are worth closing first |
| [G-0024-2](adr/0024-observability.md) | design | 2026-12-08 | What the new run report contains |
| [G-0024-3](adr/0024-observability.md) | design | 2026-12-08 | Logs: where they go and how long they are kept |
| [G-0024-4](adr/0024-observability.md) | decision | 2026-12-08 | Reports from staging |
| [G-0025-2](adr/0025-migration-strategy.md) | design | 2026-12-08 | How to know the new system matches the old one |
| [G-0025-5](adr/0025-migration-strategy.md) | decision | 2026-12-08 | Keeping the freeze honest |
| [G-0025-6](adr/0025-migration-strategy.md) | design | 2026-12-08 | The shared lock between the old and new pipelines |
| [G-0025-10](adr/0025-migration-strategy.md) | decision | 2026-12-08 | The live services run unreviewed working copies |
| [G-0027-1](adr/0027-mapper-and-cue4parse-apps.md) | design | 2026-12-12 | Whether the mapper has its own image |
| [G-0027-2](adr/0027-mapper-and-cue4parse-apps.md) | design | 2026-12-12 | How `apps/cue4parse` is built and tracked |
| [G-0028-1](adr/0028-ci-staging-database.md) | design | 2026-12-12 | How a pull request names its database, and what `main` uses after the merge |
| [G-0028-2](adr/0028-ci-staging-database.md) | decision | 2026-12-12 | Cloud agents' access to a database |

## Resolved

| Gap | Resolved | Question |
|---|---|---|
| [G-0001-1](adr/0001-record-architecture-decisions.md) | 2026-10-29 | How resolved gaps are recorded |
| [G-0001-2](adr/0001-record-architecture-decisions.md) | 2026-10-29 | Review and acceptance of this first set |
| [G-0001-3](adr/0001-record-architecture-decisions.md) | 2026-10-29 | Who may accept an ADR |
| [G-0001-4](adr/0001-record-architecture-decisions.md) | 2026-10-29 | Checking the generated question list in CI |
| [G-0002-1](adr/0002-one-repository.md) | 2026-10-19 | Commit messages will link to the wrong pull requests |
| [G-0002-2](adr/0002-one-repository.md) | 2026-10-19 | Licence |
| [G-0002-3](adr/0002-one-repository.md) | 2026-10-19 | The old `WRFrontiersDB-API` repository |
| [G-0002-4](adr/0002-one-repository.md) | 2026-10-19 | Agent skills and per-repository instructions |
| [G-0002-6](adr/0002-one-repository.md) | 2026-10-19 | Open issues and pull requests in the old repositories |
| [G-0002-7](adr/0002-one-repository.md) | 2026-12-11 | Review of what the public repository reveals |
| [G-0002-8](adr/0002-one-repository.md) | 2026-10-19 | Whether Design has other consumers |
| [G-0003-1](adr/0003-repository-layout.md) | 2026-10-29 | Which Python version |
| [G-0003-2](adr/0003-repository-layout.md) | 2026-10-30 | Two settings systems |
| [G-0003-3](adr/0003-repository-layout.md) | 2026-10-19 | One Astro version, one screenshot tool |
| [G-0003-4](adr/0003-repository-layout.md) | 2026-10-31 | How TypeScript types are generated from the models |
| [G-0003-5](adr/0003-repository-layout.md) | 2026-10-31 | Is DVC a workspace dependency or a separate tool |
| [G-0003-7](adr/0003-repository-layout.md) | 2026-12-10 | Where the pipeline's working data lives relative to the checkout |
| [G-0004-2](adr/0004-continuous-integration.md) | 2026-12-12 | The Site cannot be built in CI without data |
| [G-0004-4](adr/0004-continuous-integration.md) | 2026-12-29 | Tests that need real game data or a GPU |
| [G-0004-5](adr/0004-continuous-integration.md) | 2026-12-09 | Pipeline commits against a protected branch |
| [G-0004-8](adr/0004-continuous-integration.md) | 2026-12-11 | Workflow security on a public repository |
| [G-0005-3](adr/0005-versioning-and-releases.md) | 2026-12-10 | A code release that changes the data |
| [G-0006-1](adr/0006-hosting-topology.md) | 2026-10-21 | Docker inside an unprivileged container on this Proxmox version |
| [G-0006-2](adr/0006-hosting-topology.md) | 2026-10-21 | The Exporter's mapper inside Docker inside the guest |
| [G-0006-3](adr/0006-hosting-topology.md) | 2026-10-21 | Whether the pipeline fits in the limit |
| [G-0006-4](adr/0006-hosting-topology.md) | 2026-10-23 | File ownership across the container boundary |
| [G-0006-5](adr/0006-hosting-topology.md) | 2026-10-23 | Where the guest's disk lives and how big it is |
| [G-0006-6](adr/0006-hosting-topology.md) | 2026-10-24 | One mechanism for a service to get its database |
| [G-0006-7](adr/0006-hosting-topology.md) | 2026-10-29 | Starting again after a power cut |
| [G-0006-12](adr/0006-hosting-topology.md) | 2026-10-29 | When the battery runs out |
| [G-0006-8](adr/0006-hosting-topology.md) | 2026-10-21 | Valheim's memory under load |
| [G-0006-9](adr/0006-hosting-topology.md) | 2026-10-29 | When to move the API and bot to a rented server |
| [G-0006-11](adr/0006-hosting-topology.md) | 2026-10-21 | The Parser's model step holds every model in memory |
| [G-0007-1](adr/0007-containers-and-deployment.md) | 2026-12-10 | "No code checkout" against what the pipeline needs |
| [G-0007-2](adr/0007-containers-and-deployment.md) | 2026-12-10 | Stages that live in different images |
| [G-0007-9](adr/0007-containers-and-deployment.md) | 2026-10-30 | Non-secret configuration per environment |
| [G-0008-2](adr/0008-environments.md) | 2026-12-10 | Staging storage: a prefix or separate buckets |
| [G-0008-3](adr/0008-environments.md) | 2026-12-09 | What staging does with accumulated state |
| [G-0008-7](adr/0008-environments.md) | 2026-12-10 | Credentials that staging shares with production |
| [G-0008-8](adr/0008-environments.md) | 2026-12-11 | How the staging Site gets built and deployed |
| [G-0008-12](adr/0008-environments.md) | 2026-12-09 | Testing more than one pull request at a time |
| [G-0008-13](adr/0008-environments.md) | 2026-12-10 | A production run waits behind staging |
| [G-0009-1](adr/0009-data-store.md) | 2026-10-20 | Which SQLite versions must be supported |
| [G-0009-2](adr/0009-data-store.md) | 2026-10-20 | Binary JSON or text JSON for stored documents |
| [G-0009-3](adr/0009-data-store.md) | 2026-10-20 | What `sqldiff` can and cannot show |
| [G-0009-4](adr/0009-data-store.md) | 2026-10-20 | How the swap works, and how readers notice |
| [G-0009-5](adr/0009-data-store.md) | 2026-10-20 | The swap is not atomic across consumers |
| [G-0009-6](adr/0009-data-store.md) | 2026-10-20 | Data the browser fetches at run time |
| [G-0009-7](adr/0009-data-store.md) | 2026-10-20 | What "no public dataset" means |
| [G-0009-8](adr/0009-data-store.md) | 2026-10-20 | How long the intermediate JSON is kept |
| [G-0010-2](adr/0010-database-schema.md) | 2026-12-10 | What identifies an object |
| [G-0010-5](adr/0010-database-schema.md) | 2026-12-30 | Which fields the models must get right first |
| [G-0011-1](adr/0011-object-shape-three-tiers.md) | 2026-12-11 | "Above WARNING blocks" is new behaviour, and one level sits in between |
| [G-0011-2](adr/0011-object-shape-three-tiers.md) | 2026-12-11 | The tier 2 split was the assistant's reading |
| [G-0012-1](adr/0012-accumulated-state.md) | 2026-12-09 | Which branch the pipeline commits to, and which state it reads |
| [G-0012-2](adr/0012-accumulated-state.md) | 2026-12-09 | What a committed `dvc.lock` means |
| [G-0012-3](adr/0012-accumulated-state.md) | 2026-12-09 | Two writers |
| [G-0012-4](adr/0012-accumulated-state.md) | 2026-12-09 | State written by one release and read by another |
| [G-0012-5](adr/0012-accumulated-state.md) | 2026-12-31 | Which existing files are state |
| [G-0012-6](adr/0012-accumulated-state.md) | 2026-10-20 | Committed state that never went live |
| [G-0014-1](adr/0014-swap-gate.md) | 2026-12-09 | Assets are uploaded before the gate has passed |
| [G-0014-2](adr/0014-swap-gate.md) | 2026-10-20 | Promotion is several steps, and the Site is built twice |
| [G-0014-7](adr/0014-swap-gate.md) | 2026-12-10 | The override when nobody is awake |
| [G-0015-6](adr/0015-data-releases-and-db-archive.md) | 2026-10-20 | Comparing two archived databases |
| [G-0016-1](adr/0016-pipeline-stage-caching.md) | 2026-12-10 | Where DVC's project directory is, and what is checked out in it |
| [G-0016-2](adr/0016-pipeline-stage-caching.md) | 2026-12-10 | Where DVC runs relative to the containers |
| [G-0016-7](adr/0016-pipeline-stage-caching.md) | 2026-12-12 | Stage boundaries |
| [G-0016-8](adr/0016-pipeline-stage-caching.md) | 2027-01-01 | A failed stage leaves its output missing |
| [G-0016-9](adr/0016-pipeline-stage-caching.md) | 2027-01-01 | Tool housekeeping |
| [G-0017-1](adr/0017-discount-data.md) | 2026-12-11 | What happens when an announced item cannot be mapped |
| [G-0017-9](adr/0017-discount-data.md) | 2026-12-10 | The Discord scheduled event as a second announcement source |
| [G-0018-3](adr/0018-api-rollout.md) | 2026-10-20 | Picking up a new database |
| [G-0019-1](adr/0019-cloudflare-dns-hosting-tunnel.md) | 2026-10-19 | The domain has email forwarding records |
| [G-0019-3](adr/0019-cloudflare-dns-hosting-tunnel.md) | 2026-12-10 | How the data bucket is read from GitHub Actions |
| [G-0020-1](adr/0020-assets-images-and-models.md) | 2026-12-09 | Stable names mean uploads overwrite live files |
| [G-0021-4](adr/0021-site-url-structure.md) | 2026-10-20 | What generates the files under `/data/` |
| [G-0022-2](adr/0022-secrets-and-agent-access.md) | 2026-12-11 | The Steam password is passed on a command line |
| [G-0022-4](adr/0022-secrets-and-agent-access.md) | 2026-12-11 | Secrets in backups |
| [G-0022-5](adr/0022-secrets-and-agent-access.md) | 2026-10-30 | The list of secrets |
| [G-0022-6](adr/0022-secrets-and-agent-access.md) | 2026-10-30 | Retiring the old secrets |
| [G-0022-7](adr/0022-secrets-and-agent-access.md) | 2026-10-30 | Rotation |
| [G-0022-8](adr/0022-secrets-and-agent-access.md) | 2026-12-31 | What the log filter cannot catch |
| [G-0022-9](adr/0022-secrets-and-agent-access.md) | 2026-12-11 | Account security outside the machines |
| [G-0023-2](adr/0023-backups-and-recovery.md) | 2026-12-11 | Secrets in an unencrypted dump |
| [G-0023-3](adr/0023-backups-and-recovery.md) | 2026-12-11 | A backup that silently stops |
| [G-0023-4](adr/0023-backups-and-recovery.md) | 2026-12-11 | The drill covers one failure, not the worst one |
| [G-0024-5](adr/0024-observability.md) | 2026-10-29 | Knowing how available the bot and API are |
| [G-0025-3](adr/0025-migration-strategy.md) | 2026-12-11 | The risky assumptions should be tested before the work that depends on them |
| [G-0025-4](adr/0025-migration-strategy.md) | 2026-12-10 | Design questions that block phase 2 |
| [G-0025-7](adr/0025-migration-strategy.md) | 2026-12-31 | The final state import |
