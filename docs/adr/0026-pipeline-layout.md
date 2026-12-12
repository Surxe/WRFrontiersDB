# ADR-0026: Pipeline layout: workspaces, where DVC runs, and code releases

| | |
|---|---|
| Status | Accepted |
| Decided | 2026-12-10 |
| Record state | Reviewed |
| Decided by | The maintainer. Analysis and drafting by Claude (AI assistant). |
| Related | ADR-0005 (releases), ADR-0006 (hosting), ADR-0007 (containers), ADR-0008 (environments), ADR-0012 (state), ADR-0014 (swap gate), ADR-0016 (stage caching), ADR-0022 (secrets), ADR-0025 (migration, G-0025-4) |

## Context

ADR-0025, G-0025-4 collected the gaps the pipeline could not be laid out without, to be
decided together in one sitting. By 2026-12-10 three of them were already closed:
accumulated state moved out of git into object-storage snapshots (ADR-0012, G-0012-1),
assets are named by content hash (ADR-0020, G-0020-1; ADR-0014, G-0014-1), and the Site
is built once (ADR-0014, G-0014-2). The rest were decided on 2026-12-10 and are recorded
as Resolved notes under their gaps; this record states them in one place.

Facts relied on (`docs/research/external-facts.md`): DVC caches only outputs inside its
project directory, but tracks dependencies outside it; with a shared cache, `dvc gc` in
one project breaks the others' links unless they are named with `--projects`. The guest
is an unprivileged LXC container that runs only WRF (ADR-0006, decision 2). The
Exporter needs its own image (ADR-0007, decision 4).

## Decision

1. **Each environment has a DVC workspace on the data volume, with no git in it**
   (`dvc init --no-scm`): `work/production`, `work/staging`, `work/dev`, all sharing
   one cache. A workspace holds `.dvc/config`, `dvc.yaml`, `params.yaml`, the stage
   outputs and `dvc.lock`, and no source code. (ADR-0016, G-0016-1; ADR-0007, G-0007-1; ADR-0003, G-0003-7.)
2. **The stage definitions come from the image.** The pipeline image's entrypoint
   copies `dvc.yaml`, `params.yaml` and (added 2026-12-11; ADR-0016, G-0016-9)
   `.dvc/config` into the workspace at the start of every run.
   Code dependencies are absolute paths inside the image (`/app/apps/<stage>/src`).
   Production keeps no working copy (ADR-0007, decision 6, without an exception).
3. **Cache clean-up names every workspace** (`dvc gc --projects`).
4. **DVC runs in the pipeline container, which gets the guest's Docker socket**, and
   starts stages that live in other images (the Exporter) with
   `docker compose run --rm`. No other container gets the socket. (ADR-0016, G-0016-2;
   ADR-0007, G-0007-2.)
5. **A stage's runtime base image digest is a parameter of that stage**: the
   operating-system packages, Proton and WRFrontiersDB-CUE4Parse, not this repository's
   code. The release image's own digest is not used, because it changes on every
   release.
6. **A code release is deployed as a data release**: pipeline run at the new tag, swap
   gate, promotion. Services keep the previous images until promotion, which deploys
   the Site version, repoints `current`, restarts the services on the new images and
   purges the API cache. A gate failure leaves everything as it was. A service that
   finds an unexpected schema version fails its health check and does not start.
   (ADR-0005, G-0005-3.)
7. **Staging storage is two buckets of its own** (assets, databases), each with its own
   token, plus a read-only token for production's database bucket. (ADR-0008,
   G-0008-2.)
8. **Staging gets a GitHub token limited to starting workflows on this repository**,
   because each staging gate run uploads its own Site version through the deploy
   workflow. (ADR-0008, G-0008-7.)

## Alternatives considered

- **A managed git checkout on the data volume.** Rejected: a second copy of the code to
  keep in step with the image, and an exception to ADR-0007, decision 6.
- **DVC installed on the guest**, each stage a `docker compose run`. Rejected: tools
  and a checkout outside any image, against ADR-0007.
- **One large pipeline image including the Exporter's runtime.** Rejected: every run
  loads a multi-gigabyte image.
- **A shared bucket with a staging prefix.** Rejected: tokens and public access are per
  bucket, so staging could overwrite production.

## Consequences

- The Docker socket makes the pipeline container root-equivalent on the guest. Accepted
  because the guest is unprivileged and WRF-only; it is not root on the host.
- DVC's revision-based commands are unavailable in the workspaces; the `dvc.lock`
  uploaded next to each database (ADR-0015) is the record.
- A code release can take as long as an export (8 to 30 minutes) to go live.
- The secrets list in ADR-0022 gains staging's workflow-only GitHub token.

## Gaps and open questions

None of its own. Implementation details (the entrypoint, the workspace paths, the
parameter names for base image digests) are settled when the pipeline is wired in
phase 2.

## References

- ADR-0025, G-0025-4
- `docs/research/external-facts.md`, DVC section
