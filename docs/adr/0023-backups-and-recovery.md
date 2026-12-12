# ADR-0023: Backups and recovery

| | |
|---|---|
| Status | Accepted |
| Decided | 2026-10-10 (backups), 2026-10-12 (settings document instead of Terraform) |
| Record state | Reviewed |
| Decided by | The maintainer. Analysis and drafting by Claude (AI assistant). |
| Related | ADR-0006 (hosting), ADR-0012 (state), ADR-0015 (database archive), ADR-0016 (DVC), ADR-0019 (Cloudflare), ADR-0022 (secrets) |

## Context

What is backed up on the server today (baseline, section 3):

- an encrypted file-level backup of the host's configuration, its secret files, the
  Proxmox configuration and a few small stores, to a USB stick, twice a day;
- a daily whole-machine dump of the Valheim VM to the same stick, 22.6 GB each, six
  kept.

Nothing backs up WRF. That has been tolerable because everything irreplaceable was in
git: the published data and its accumulated index in the Data repository, the mapped
discount weeks in the DV repository.

After the migration the things that exist are these:

| Thing | Where it lives | Can it be rebuilt? |
|---|---|---|
| Code | GitHub, plus a clone on each machine | not needed |
| Accumulated state (snapshots) | the private database bucket, the guest dump, and B2 | no; it is the record (ADR-0012) |
| Published databases | a private storage bucket | yes, slowly, from game files plus state (ADR-0015) |
| Images and models | a public storage bucket, plus the stage cache | yes, by the pipeline |
| Working data: game download, exports, the stage cache | the data volume on the server | yes: one download and one export |
| The guest: installed units, Compose set-up, secret files, operational state, logs | the WRF container guest | mostly, from this repository; secrets and operational state are the exceptions |
| Cloudflare settings | Cloudflare's dashboard | only from memory, unless written down |

## Decision

1. **Nothing irreplaceable lives only on the server.** Code is in git, on GitHub and in
   a clone on each machine. Accumulated state snapshots are in the private database
   bucket, the guest dump and B2 (ADR-0012, decision 8). Databases are in object storage.
2. **The WRF guest is dumped daily to the USB stick, keeping three**, by a host
   systemd timer that runs after the Valheim dump.
   - Left out of the dump: the data volume (it is a mount, not part of the guest's
     disk); Docker's own storage (images are pulled again from the registry; exclude
     it with `--exclude-path '/var/lib/docker/?*' --exclude-path '/var/lib/containerd/?*'`,
     tested 2026-10-23 in ADR-0006, G-0006-5); the local copies of databases
     (downloaded again from storage).
   - Operational state (the update probe's and discount watch's state files, logs)
     therefore lives in a plain directory in the guest, not in a Docker-managed
     volume, so that the dump includes it.
   - Expected size: well under 1 GB per dump.
   - To restore: restore the dump, then run the deploy script, which pulls the images.
3. **No off-site copy of the guest.** The stick is attached to the same machine, so a
   fire or theft takes both; but everything irreplaceable is already elsewhere
   (decision 1). The one off-site copy WRF makes is of its state snapshots, to B2, by
   the pipeline itself (ADR-0012), because object storage became their primary home on
   2026-12-09. The off-site copy of the WRF secrets is the maintainer's password manager; the
   tokens and accounts can also be re-created.
4. **The data volume and the stage cache are not backed up.** Losing them costs one
   download and one export.
5. **Published databases have no second copy** (ADR-0015).
6. **One restore drill at migration**: restore the first dump to a spare guest id,
   confirm that the deploy script brings the stack up, then delete it.
7. **Backup failures are reported by email**, the same way as other failures
   (ADR-0024).
8. **The backup timer is host-level configuration and lives in the `home-server`
   repository**, as the Valheim one lives in that server's own repository (ADR-0006).
9. **Cloudflare settings are recorded in a checked-in document** (`docs/cloudflare.md`,
   ADR-0019), not managed as code. Terraform was deferred.

## Alternatives considered

- **No backup of the guest; rebuild from the repository.** Everything in the guest
  except secrets and operational state can be recreated from `deploy/` and
  `home-server`. Rejected as the only path: it is slower, and it relies on the
  creation scripts being complete, which is only known after trying. The dump is cheap
  and makes recovery one command. The drill tests both.
- **File-level backup of the few paths that matter**, with the existing encrypted tool,
  instead of a whole-guest dump. Smaller and encrypted. Not chosen: the dump is
  Proxmox's standard mechanism and matches how Valheim is handled. See G-0023-2,
  which reopens this for the secrets directory.
- **Off-site copies of the guest** (the existing backup provider). Declined: nothing
  irreplaceable would be in them. State snapshots, which are irreplaceable, are copied
  there separately (ADR-0012).
- **Backing up the data volume.** 25 GB and growing, all of it reproducible. Rejected.
- **Terraform for Cloudflare.** Deferred (ADR-0019).

## Consequences

- After a disk failure, recovery is: restore the guest, deploy, and let the pipeline
  rebuild its working data on the next run. Hours, mostly unattended.
- After losing the whole machine and the stick: rebuild the host from its repository,
  recreate the guest, re-enter secrets from the password manager, deploy. Longer, and
  never rehearsed.
- Accumulated state has two remote homes (the database bucket and B2) and a local one
  (the guest dump). One storage account is the only home of the database archive; that
  was accepted.
- The backup's value depends on the dump actually containing what is needed, which
  only the restore drill shows.

## Gaps and open questions

### G-0023-1. What the dump includes and excludes, exactly

- **Kind:** verification
- **Needed by:** phase 3

Decision 2 assumes three things about Proxmox's dump tool that were not confirmed in
its documentation (the relevant page was only partly read;
`docs/research/external-facts.md`): that a bind-mounted host directory is never
included; that a path inside the guest (Docker's storage) can be excluded; and that a
snapshot-style dump works for a container on this storage while Docker is running in
it. The first dump should be listed and its size checked against "well under 1 GB".

### G-0023-2. Secrets in an unencrypted dump

- **Kind:** decision
- **Needed by:** phase 3

Same as ADR-0022, G-0022-4. The dump includes the guest's secret files and is not
encrypted, while the host's secret files go through an encrypted backup on the same
stick. Excluding the secrets directory from the dump makes a restore need one more
manual step (re-entering secrets), which the drill would then cover.

**Defaulted 2026-12-08:** Same answer as ADR-0022, G-0022-4: the secrets directory is
excluded from the dump, and the drill covers re-entering secrets.

**Resolved 2026-12-11:** The default is confirmed.

### G-0023-3. A backup that silently stops

- **Kind:** decision
- **Needed by:** after cutover

Decision 7 reports failures. It cannot report a timer that never fires, a stick that
is unmounted, or a job that hangs. The existing backup script refuses to run when the
stick is not mounted, which produces a failure email only if that mechanism is wired
for the new timer too. Nothing checks that a recent dump exists. See ADR-0024.

**Defaulted 2026-12-08:** The weekly backup job also checks that the newest dump on the
stick is less than eight days old, and the pipeline's run report says the age of the
newest dump, so a timer that never fires is noticed at the next patch at the latest.

**Resolved 2026-12-11:** The default is confirmed.

### G-0023-4. The drill covers one failure, not the worst one

- **Kind:** decision
- **Needed by:** not scheduled

The drill restores a dump onto the same working host. The harder case, losing the
machine, depends on the host's own rebuild instructions, on the guest-creation script,
and on every secret being in the password manager. That path is documented in the
`home-server` repository for the host; the WRF part of it has never been walked. Once
after cutover would be enough to know.

**Defaulted 2026-12-08:** Walk the machine-loss path once, within three months after
cutover, following only the written instructions, and fix them where they fall short.

**Resolved 2026-12-11:** The default is confirmed.

### G-0023-5. Where operational state lives

- **Kind:** design
- **Needed by:** phase 3

Decision 2 says "a plain directory in the guest". The path, its ownership, and which
containers mount it are not fixed. What counts as operational state also needs
listing: the update probe's state and registry, the discount watch's state, run logs,
and DepotDownloader's remembered login (ADR-0022, G-0022-2), which is both
operational state and a secret.

**Defaulted 2026-12-08:** `/srv/wrfdb/ops` in the guest, owned by uid 1000, mounted by
the pipeline and the watch. It holds the probe's state and registry, the watch's state
and the run logs. DepotDownloader's remembered login is kept apart, in a root-only
folder next to the secrets, because it is a secret.

### G-0023-6. `docs/cloudflare.md` does not exist yet

- **Kind:** action
- **Needed by:** phase 0 (it should be started with the DNS move)

The document is the only record of settings made in a dashboard. It is most useful if
it is written as each setting is made, beginning with the list of DNS records that the
move in ADR-0019 needs anyway.

**Approach agreed 2026-12-11** (still to be done): The first draft is written from public
DNS, then completed from Namecheap's own record list, because a lookup only finds names
one already knows to ask for. Public DNS on 2026-12-11 showed:

- four `A` records at the apex pointing at GitHub Pages, and `www` as an alias of the
  apex: to be recreated, DNS only (ADR-0019, G-0019-2);
- the `MX` and SPF records of Namecheap's forwarding, unused: not carried over
  (ADR-0019, G-0019-1);
- no `AAAA` or `CAA` record at the apex, and no `DS` record, so DNSSEC is not active.

## References

- `docs/research/2026-10-baseline.md`, section 3.
- The `home-server` repository's backup scripts and restore runbook.
