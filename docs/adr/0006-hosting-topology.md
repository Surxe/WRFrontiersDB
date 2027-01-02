# ADR-0006: Hosting topology

| | |
|---|---|
| Status | Accepted |
| Decided | 2026-10-09; boundary between repositories settled 2026-10-10; Valheim VM size as applied, 2026-10-11; WRF guest memory and swap from measurement, 2026-10-21; Docker in the container verified, 2026-10-21; the mapper in Docker in the container verified, 2026-10-21; data volume ownership tested, 2026-10-23; guest disk and data volume sized, 2026-10-23; database fetched from object storage at every site, 2026-10-24; restart after a power cut, 2026-10-29; a drained battery deferred, 2026-10-29; trigger for renting a server, 2026-10-29 |
| Record state | Reviewed |
| Decided by | The maintainer. Analysis and drafting by Claude (AI assistant). |
| Related | ADR-0007 (containers and deployment), ADR-0008 (environments), ADR-0019 (Cloudflare), ADR-0022 (secrets), ADR-0023 (backups) |

## Context

Everything except the websites already runs on one machine at home: an old laptop
running Proxmox (baseline, section 3). The pipeline, the update probe, the discount
watch and the bot run directly on the Proxmox host as systemd units, next to one
virtual machine that hosts a Valheim game server.

The constraints that shaped the decision:

- **Memory is the scarce resource.** The machine has 7.1 GiB. The Valheim VM holds a
  fixed share whether it uses it or not. The patch-day pipeline needed about 2.8 GiB of
  real (anonymous) memory at its peak, in one Parser step. Since that step was fixed
  (G-0006-11) every stage stays under about 1.45 GiB, the mapper being the largest
  (`docs/research/2026-10-pipeline-memory.md`). Today
  nothing limits it. If the host runs out, the kernel kills the largest process, which
  is the Valheim VM.
- **The pipeline needs a GPU.** The Exporter's mapper step launches the game under
  Proton and needs a working Vulkan driver (baseline, section 2.3). The laptop has one
  integrated GPU.
- **The pipeline is bursty.** It runs for minutes, about once a week. The bot and the
  API are tiny and always on.
- **Nothing at home can be reached from the internet.** The machine is behind the home
  router, and guests are a further layer in, behind the host. Everything that looks
  like "the internet reaching the server" must be the server connecting out
  (ADR-0019).
- **The workstation's copy of the game data is stale.** Patch processing only happens
  on the server now, so pipeline development has to happen there too.
- The maintainer wants to learn server and container technology through this project,
  and asked what renting capacity would cost.

A principle was agreed first, and used to settle several later questions:

> **Minimise the differences between local and production.** Any tool choice that makes
> local work differently from production needs a strong reason.

## Decision

1. **All WRF workloads move into one Proxmox guest**: the API, the bot, the pipeline and
   its scheduled jobs. The host becomes hypervisor and backups only.
2. **That guest is an unprivileged Linux container (LXC), not a virtual machine**,
   with a memory limit of 2 GiB and a swap allowance of 0.5 GiB (G-0006-3 and
   G-0006-11, measured 2026-10-21): a forced run under that hard limit used 43 MiB of
   swap. Before the Parser fix it needed 2.5 GiB with 1.5 GiB of swap.
3. **Inside the guest, the workloads run as Docker containers under Docker Compose**
   (ADR-0007), the same way they run on the workstation.
4. **The Valheim VM is reduced from 4 GiB to a fixed 3.5 GiB**, keeping its swap file.
   (Applied separately from this project. The plan was 3 GiB; 3.5 GiB is what was
   applied, on 2026-10-11.)
5. **The design must not depend on being at home or on Proxmox.** The same Compose file
   runs anywhere; the pipeline publishes each database to object storage, and every
   service fetches it from there, at home too (G-0006-6). A likely later split is: the pipeline stays at home, and
   the API and bot move to a small rented server.
6. **The home machine is never on the path of a page view.** Pages and images are
   served from Cloudflare (ADR-0019, ADR-0020). Once the API exists, some site features
   may depend on it; even then the laptop must not be needed to load a page or an icon.
7. **Order of arrival:** the API goes into the guest first; the bot and the pipeline
   move in at cutover. The Exporter's Proton step is to be trialled inside the guest
   before cutover.
8. **Which repository owns what:** `home-server` owns host-level configuration (creating
   the guest, the backup timer for it). This repository's `deploy/` owns everything
   inside the guest (the Compose file, the deploy script, the scheduled-job units).

Memory budget behind points 2 and 4: 7.1 GiB total, less 3.5 GiB for Valheim, less
about 1 GiB for the host, leaves about 2.5 GiB for WRF. (With the planned 3 GiB for
Valheim it was about 3 GiB.)

## Alternatives considered

- **A virtual machine for WRF.** Stronger isolation and the form Proxmox recommends
  for running Docker. Rejected on memory: a VM's memory belongs to the VM whether used
  or not, so fitting the pipeline's burst would mean reserving about 2.5 GiB around the
  clock on a 7 GiB machine. A container's limit is a cap, not a reservation; idle, the
  WRF guest is estimated to use a few hundred megabytes (the bot alone uses about
  65 MB today; the Docker daemon and the API are not yet measured).
- **Stay on the host as systemd units.** No new technology. Rejected: no memory
  limit protects Valheim, production differs completely from local development, and it
  cannot move to a rented server.
- **A privileged container.** Fewer problems with file ownership and devices.
  Rejected as the default: root inside a privileged container is root on the host.
- **Two guests, production and development.** Proposed during the secrets discussion so
  that the AI agent could have full access to one and none to the other. Rejected with
  the rest of that design as too much to manage at personal scale (ADR-0022).
- **Rent a server now for everything.** Removes the dependence on home power and wifi.
  Rejected for the pipeline: it needs about 3 GB of memory in bursts, tens of gigabytes
  of disk and a GPU, which is far beyond the cheapest tier. For the API and bot it is
  affordable (about 5 US dollars a month) but solves a problem nobody has yet reported.
- **Move the Valheim server out instead**, freeing the laptop for WRF. Discussed and
  not pursued.
- **Podman instead of Docker inside the guest.** See ADR-0007.

## Consequences

- A runaway pipeline is killed inside its own guest instead of taking down Valheim.
- Production and local development run the same containers from the same Compose file.
- The WRF guest can be backed up, restored and eventually moved as a unit (ADR-0023).
- Docker inside a container is a less-travelled path than Docker inside a VM. Proxmox's
  own guidance prefers the VM for isolation, and a reported breakage on this
  combination did not reproduce on the server's versions (G-0006-1), but could return
  with an update (G-0006-10).
- The Exporter, the hardest thing to containerise in the whole system, now has to run
  inside two layers of containers with GPU access. Its mapper was shown to work there,
  given a seccomp profile that lets Steam's runtime create namespaces (G-0006-2).
- Availability of the bot and the API is that of one laptop on home wifi. This was
  accepted; the websites do not share it.
- Guests cannot be reached directly from the workstation, only through the host. This
  shapes how deployments are started (ADR-0007).

## Gaps and open questions

### G-0006-1. Docker inside an unprivileged container on this Proxmox version

- **Kind:** verification
- **Needed by:** the start of phase 3; this is the first thing to try

Since about November 2025 there are reports that Docker fails to start containers
inside LXC guests on Proxmox 9, after a security fix in `containerd`
(`docs/research/external-facts.md`). The reported workarounds remove AppArmor
confinement from the guest, which weakens the isolation the unprivileged container was
chosen for. The server runs Proxmox 9.2. Whether it is affected, and whether a proper
fix has shipped since, is unknown.

A short spike decides it: create the guest, install Docker, run a container. If it
fails without the workaround, the choices are: accept the workaround; use a virtual
machine after all and solve memory differently (for example by starting the pipeline
VM only on demand); or run the services without Docker inside the guest, at the cost
of the "same as local" principle.

**Resolved 2026-10-21:** not affected. Spike on the server (pve-manager 9.2.2, kernel
7.0.2-6-pve, lxc-pve 7.0.0-2): a throwaway unprivileged Debian 13 container with
`nesting=1,keyctl=1` and no AppArmor or `lxc.*` overrides in its config, Docker from
Docker's own repository (docker-ce 29.9.2, containerd.io 2.4.2, runc 1.5.2, overlayfs,
cgroup v2). `hello-world`, an `alpine` container reading
`net.ipv4.ip_unprivileged_port_start` (the sysctl in the reported error), an `nginx`
container with a published port answering HTTP 200, and a one-service `docker compose
up` all worked. The container stayed confined by its generated AppArmor profile in
enforce mode, and the kernel logged no denials from it. (Inside it, Docker reports no
AppArmor support, so it does not give its own containers a profile; the outer profile is
the boundary, as intended.) So the workaround is not needed
and the unprivileged container stands. Not covered: GPU passthrough (G-0006-2), memory
under the real limit (spike 3), and future package updates, which can bring it back
(G-0006-10).

### G-0006-2. The Exporter's mapper inside Docker inside the guest

- **Kind:** verification
- **Needed by:** phase 3, before anything depends on the guest for patch days

The mapper needs `gamescope` in headless mode, a Vulkan driver for the integrated GPU,
32-bit libraries, `umu-launcher`, a custom Proton build, a persistent Wine prefix, GPU
group membership and a runtime directory (baseline, section 2.3). On the host this took
a dedicated install script to get right. Inside a Docker container inside an
unprivileged LXC, each of those is a separate thing that may not work: passing the GPU
device through two layers, mapping the `render` group's id through both, running a
nested compositor without a login session.

The decision already calls for a trial before cutover. It should be planned as a
risk, with fallbacks named in advance: run the Exporter directly in the guest (not in
Docker), or leave the Exporter on the host and let the rest of the pipeline run in the
guest. Either fallback changes ADR-0007 and ADR-0016.

**Resolved 2026-10-21:** it works, and neither fallback is needed. In a throwaway
unprivileged guest at the planned 2 GiB and 0.5 GiB swap, with the GPU's two device
nodes passed in (`dev0`/`dev1`, no raw LXC options), a Docker image mirroring
`home-server`'s `wrf-gpu/install.sh` ran the Exporter's mapper unchanged on a copy of
the 2026-10-20 game files (`docs/research/2026-10-mapper-in-container.md`):

1. RADV saw the integrated GPU through both layers, and gamescope's headless backend
   started without a login session.
2. Steam's runtime (`pressure-vessel`, through `bwrap`) needs user and mount namespaces,
   which Docker's default seccomp profile blocks. The container needs that profile plus
   `unshare`, `setns`, `mount`, `umount2`, `pivot_root` and `clone`. It does not need
   to be privileged, extra capabilities, or AppArmor turned off.
3. The mapper took 14 to 20 s (14 to 46 s on the host). The mapping file is not
   byte-identical between runs, on the host either, because UE4SS writes records in the
   engine's order. Decoded and re-keyed by name, all of it (including UE4SS's
   extensions) matched production. *Since 2027-01-01 the same game gives the same
   bytes:* the mapper sorts the file, and leaves out the Blueprint types, whose number
   depended on the moment of the dump (`docs/research/2027-01-usmap-bytes.md`).
4. Mesa is pinned to 26.1.6 from backports, the version the test ran on (the host has
   25.0.7 from main, which does not resolve with umu-launcher once gamescope comes
   from backports). Decided 2026-10-22.
5. Production needs `~/.local/share/umu` (Steam's runtime, 797 MB) on a persistent
   volume. That is a re-downloadable cache, so it belongs on the data volume like
   Proton and the Wine prefix (ADR-0007 decision 3, ADR-0023 decision 4). It must be
   mounted on its own, not as the whole home directory, which also holds
   DepotDownloader's remembered login, a secret (G-0022-2). Decided 2026-10-22. It must
   be filled at deploy time: with an empty cache, the download runs inside the mapper's
   120 s window and the mapper fails (found 2026-10-23, G-0006-4).

Not covered: the Steam download and the export inside the container, and the live data
volume's ownership mapping (G-0006-4).

### G-0006-3. Whether the pipeline fits in the limit

- **Kind:** verification
- **Needed by:** phase 3

The largest measured run used 4.2 GB plus 1.7 GB of swap, against a planned limit of
about 2.5 GiB. The measured figure includes file cache, which the kernel can give back,
so the true requirement is lower, but by how much is not known. An investigation was
handed off to a separate session and has not reported. Until it does, the limit, the
guest's swap allowance, and whether any stage needs rework are all open. If the
pipeline cannot fit, the options include raising the limit only while it runs, or
moving the heaviest stage to the workstation.

**Resolved 2026-10-21:** it fits, with swap. Measured on the server by re-running the
2026-10-20 patch with the mapper, the full export and all map cooking forced, Valheim
up, in a control group that also held the export's own scope
(`docs/research/2026-10-pipeline-memory.md`):

1. **Real need:** about 2.8 GiB of anonymous memory at the peak, from the Parser's
   model step (`parse_models`), which keeps every module's mesh as Python lists until
   it has extracted all of them. It is reached on every run, including a no-change
   re-run. Everything else stays under 1.4 GiB: the mapper about 1.4, the export about
   1.1 (inside its own 1.5 GiB cap), map cooking about 1.15, the Site build about 0.9.
2. **Under a 2.5 GiB cap** the run finished with identical output, no out-of-memory
   events, 0.9 GiB of swap, and the parse about a third slower (whole run +3%).
   **Under 2 GiB** it also finished, with 1.2 GiB of swap (whole run +9%).
3. **Limit:** 2.5 GiB with 1.5 GiB of swap for the code as measured; 2 GiB with
   0.5 GiB once the stage was reworked (decision 2, G-0006-11). Of the options above, the
   result points to **reworking that stage**, not raising the limit while the pipeline
   runs or moving a stage to the workstation (G-0006-11).
4. Not measured: the Steam download, Valheim with players (G-0006-8), Docker and the
   other services inside the guest, and Proxmox's own hard limit in place of the
   throttling limit used here. Spike 3 confirms the figure inside the real guest.

### G-0006-4. File ownership across the container boundary

- **Kind:** design
- **Needed by:** phase 3

In an unprivileged container, user ids are shifted on the host. The WRF data volume is
owned by an ordinary host account; mounted into the guest it would appear to belong to
nobody. Docker containers inside the guest add a third set of user ids. A mapping has
to be chosen so that the pipeline's containers, staging's containers and the old host
pipeline (which keeps running until cutover, ADR-0025) can all read and write what they
need on the same volume, and so that DVC's shared cache works with group permissions.

**Resolved 2026-10-23:** map id 1000 straight through, and run every writing container
as `1000:1000` (`docs/research/2026-10-volume-ownership.md`). Tested in a throwaway
guest with a test folder on the real volume bind-mounted in:

1. The volume belongs to host `dev` (uid and gid 1000), which also runs the old
   pipeline. With `root:1000:1` added to the host's `/etc/subuid` and `/etc/subgid` and
   six `lxc.idmap` lines in the guest's config, guest id 1000 is host id 1000 and every
   other id is shifted as usual. Files written by the guest user, by Docker containers
   running as `1000:1000`, and by host `dev` all show the same owner, and each side can
   change and delete the others' files.
2. A container left as root writes files the host sees as uid 100000. So the rule:
   every service that writes to the volume sets `user: "1000:1000"`, and its image
   defines that user. DVC refuses to run under a uid with no passwd entry.
3. DVC's shared cache (`cache.shared group`) worked between uid 1000 and 1001 sharing
   group 1000: checkout of each other's objects, and `dvc gc` removing the other's.
   Staging nevertheless uses the same uid as production (decided 2026-10-23). They are separated by Compose
   project, paths and secrets (ADR-0008), and a second uid adds little at this scale.
   The group modes already on the volume (setgid directories, `umask 002`) keep a
   second uid possible.
4. The GPU passthrough of G-0006-2 still works alongside the custom map.

This puts raw `lxc.*` lines in the guest's config, which only `root@pam` may set, in
the `home-server` scripts that create the guest (decision 8).

Follow-up tests the same day, in a guest built to this design with the real volume and
repositories bind-mounted:

5. Today's pipeline, forced, ran in a Docker container as `1000:1000` and completed. It
   wrote 78,271 files, every one owned by `dev`. Its parse output was byte-identical to
   the host pipeline's for the same game files.
6. A lock file on the volume excludes across host, guest and Docker container, both
   with `flock` and with POSIX locks (G-0025-6).
7. A snapshot `vzdump` leaves the bind mounts out, and `pct restore` keeps the raw
   `lxc.idmap` lines. The restored guest worked unchanged (ADR-0023).

Found along the way, outside this gap: the umu cache must be filled at deploy time (see
G-0006-2), and the Exporter's `systemd-run --user --scope` fails in a container. The
Exporter now has `BATCH_EXPORT_MEMORY_SCOPE`. The exporter image sets it to `none`, so
the container's own limit is the hard cap (WRFrontiers-Exporter PR #35, ADR-0007).

### G-0006-5. Where the guest's disk lives and how big it is

- **Kind:** design
- **Needed by:** phase 3

Not yet sized: the guest's root disk (Docker images, including a large Exporter image),
and the growth of the pipeline's cache on the 68 GB data volume, which has 39 GB free
today. Each patch adds whatever changed in the stage outputs: about 200 MB for the
export on the one pair of patches measured, with the other stages still unmeasured
(ADR-0016, G-0016-4).

**Resolved 2026-10-23:** both fit (`docs/research/2026-10-disk-sizing.md`).

1. **Guest root disk: 32 GB, thin-provisioned on `local-lvm`** (about 315 GB free).
   Stand-ins for the planned images came to 3.7 GB for one set. The exporter alone is
   2.5 GB (643 MB compressed) with Proton kept on the data volume. The worst case,
   with a build cache, a second image version and logs, is about 12 GB. After each
   deploy, keep the current and previous tag; cap the build cache.
2. **Data volume: the existing 68 GB.** After cutover it holds about 24 GB: the Steam
   download 15, the first fill of the DVC cache about 5.5, Proton, prefix and umu 2.9.
   In the Data repository's history a patch added 13 to 40 MB of parse output and
   textures. Parser changes that rewrote large outputs added up to 815 MB in one
   version. With about 0.2 GB of export per patch, the volume grows by roughly 10 to
   15 GB a year without clean-up: two years or more of headroom. It cannot grow in
   place (4 GB free in the volume group); if it must, move the data to a thin volume.
3. **The daily dump leaves out Docker's storage** with
   `--exclude-path '/var/lib/docker/?*' --exclude-path '/var/lib/containerd/?*'`
   (552 MB instead of about 3 GB). The restored guest started Docker without images
   and pulled again (ADR-0023).

### G-0006-6. One mechanism for a service to get its database

- **Kind:** decision
- **Needed by:** phase 3

Decision 5 says the API can fetch the database from object storage, so that it can run
anywhere. ADR-0014 describes promotion at home as flipping a local pointer to a file
already on the server's disk. Those are two mechanisms. Running one at home and the
other on a rented server later would mean the rented-server path is untested until the
day it is needed. Options: always fetch from object storage, even at home; or keep the
local pointer and accept that the remote path is future work.

**Resolved 2026-10-24:** always fetch from object storage, even at home. The fetch is
the one way a service gets a database; the pipeline's own copy at home is not a second
path (ADR-0009, ADR-0015).

- The pipeline uploads the candidate (ADR-0014 step 3). Promotion then tells each
  service host to download `wrfdb-<release>.sqlite` from the private bucket, verify
  its checksum against the one recorded in the release, place it in the releases
  directory and repoint `current`.
- Rollback is unchanged: the server keeps the current and previous two files on its
  own disk (ADR-0015 decision 6). A failed fetch leaves production on the previous file.
- Cost, measured: the server's uplink is about 86 Mbit/s, so a 30 MB file (ADR-0009's
  planning figure) takes about 3 seconds per release.
- Not tested yet: the bucket does not exist. The first real fetch becomes part of the
  bucket set-up (ADR-0015 G-0015-5). The fetch-verify-repoint sequence can be tested
  locally before then.

### G-0006-7. Starting again after a power cut

- **Kind:** design
- **Needed by:** phase 3

The guest and its containers must come back on their own after the laptop restarts:
guest start-on-boot, Docker restart policies, the scheduled jobs, and the tunnel. Not
specified. The host's wifi comes up through a custom service, which the guest's network
depends on.

**Resolved 2026-10-29** for a restart: each layer comes back on its own, given the
settings below (`docs/research/2026-10-power-restart.md`). A cut that empties the
battery is deferred to G-0006-12.

1. **Most power cuts are not restarts.** The server is a laptop with a battery of
   about 36 Wh (76% of design). A short cut takes the router down, not the host, so
   what has to work is reconnecting: wifi, the tunnel and the bot.
2. **The host layer was tested by a reboot on 2026-10-29** with Valheim idle. The
   firmware took 12 s and the whole boot 42 s. Wifi came up on the same address and
   the network was online at 13.9 s. The bot started at 13.9 s and logged in 5 s
   later. VM 100 started at 17.3 s, and Valheim's session was active about a minute
   after boot. There were no failed units. Guest 101 (`lxc-lab`) has no `onboot` and
   stayed stopped.
3. **The WRF guest:** `onboot: 1` and `startup: order=2` (after Valheim), set by the
   `home-server` script that creates it.
4. **Inside it:** `restart: unless-stopped` on every long-running Compose service (the
   API, the bot, `cloudflared`), as the Valheim stack already does. A service stopped
   on purpose, such as staging, stays stopped. Pipeline commands
   (`docker compose run --rm`) get no restart policy; their timers start them.
5. **Timers in `deploy/`** have `Persistent=true`,
   `Wants=`/`After=network-online.target` and `After=docker.service`. Starting the guest
   does not wait for the host's wifi, so a catch-up run at boot can fail. When it
   does, the next regular run picks the work up.
6. **Finding out:** the host sends one email per boot, saying whether the previous
   boot ended cleanly (`home-server` PR #80, `hs-boot-report`). The journal is kept on
   disk. The email arrived after the 2026-10-29 reboot and reported a clean shutdown.
   This partly covers the first row of ADR-0024's table.

Not covered: items 3 to 5 are checked when the guest is built (the phase 3 guest
task). A router-only outage, the host's DHCP lease changing, and `cloudflared`
staying connected are untested. A run cut off part-way can lose its patch (G-0012-8).

### G-0006-12. When the battery runs out

- **Kind:** decision
- **Needed by:** not scheduled

A cut longer than the battery lasts (3 to 6 hours estimated; not measured, and the
maintainer will not drain it on purpose) stops everything at once, uncleanly. No
source shows an option on this model (Acer SF314-42, Insyde BIOS V1.08) to power on
when mains returns, so the host probably stays off until someone presses the button.
Nothing shuts the host down on low battery. Options: a host timer or udev rule that
runs `systemctl poweroff` at about 10% while discharging; checking the BIOS for an AC
power-on setting; or accepting both as they are. Revisit if a long cut happens. The
boot email (G-0006-7) reports the unclean end when it does.

**Resolved 2026-10-29:** deferred. Both are accepted as they are: after a cut that
empties the battery, the host stops uncleanly and stays off until someone presses
the button. There is no low-battery shutdown, no BIOS check and no runtime
measurement for now. Reopen if a long cut happens; the boot email will report the
unclean end.

### G-0006-8. Valheim's memory under load

- **Kind:** verification
- **Needed by:** before the WRF guest's limit is finalised

The VM now has 3.5 GiB (decision 4). The planned 3 GiB rested on a measurement with
two players (about 2.0 GB peak). Six players was not measured. If Valheim needs more
than 3.5 GiB, the WRF budget shrinks further.

3 GiB was tried first, on 2026-10-10, and was too tight: within 11 hours the guest had
about 0.6 GiB in swap (no processes killed), and the game image's updater logged that
2.91 GiB was not enough memory every 15 minutes. 3.5 GiB was applied the next day.
Valheim's documented rollback is 4 GiB, which would cut the WRF budget to about
2 GiB. So the WRF budget is more likely to shrink than to grow (source:
`valheim-server` repository, pull requests #10 and #11).

**Resolved 2026-10-21:** two players is the most who play on the server today, so the
two-player measurement is the load to plan for, and six players is out of scope. The VM
stays at 3.5 GiB, and the WRF guest's 2 GiB (decision 2) fits the budget that leaves,
even if Valheim had to go back to 4 GiB. Revisit if the player count grows.

### G-0006-9. When to move the API and bot to a rented server

- **Kind:** decision
- **Needed by:** not scheduled

The later split is described as likely but has no trigger. A useful trigger would be a
stated tolerance, for example "the bot being unavailable for more than N hours in a
month". Without monitoring (ADR-0024) there is currently no way to know that number.

**Resolved 2026-10-29:** move the API and bot to a rented server when either one is down
for **more than 7 hours in each of two months running** (below about 99%), or after
**any single outage longer than 24 hours**. The number comes from the home server's
availability log and its monthly email (ADR-0024, G-0024-5). Discord's or Cloudflare's
own outages count, because users cannot tell them apart. Meeting the trigger reopens
the decision; it does not move anything by itself.

### G-0006-10. Host upgrades

- **Kind:** decision
- **Needed by:** after cutover

G-0006-1 exists because a routine package update changed behaviour. After cutover, a
Proxmox or Docker upgrade can break production. No policy says when upgrades are
applied or how they are tested first (staging runs in the same guest, so it shares the
same Docker).

**Defaulted 2026-12-08:** Upgrades are applied by hand, never unattended, for Proxmox
and Docker; security updates of other packages may stay automatic. A host or Docker
upgrade is done right after a patch-day run has finished, followed by a staging run
before the next expected patch, so a breaking change shows up with time to spare.

### G-0006-11. The Parser's model step holds every model in memory

- **Kind:** action
- **Needed by:** before the WRF guest drops below 2.5 GiB, or if Valheim needs 4 GiB
  (G-0006-8)

`parse_models` builds all 265 module models, with their vertex and index arrays
turned into Python lists, before writing any of them: 417 MB of JSON on disk, about
2.1 GiB in memory. It is the only step over 1.4 GiB (G-0006-3). Writing each model as
soon as it is extracted should bring the parse down to about 1 GiB and the whole run to
about 1.4 GiB; that is an estimate and has to be re-measured.

**Resolved 2026-10-21:** Parser PR #136 (merged) writes each model and drops it as it
is built. The parse's peak anon fell from 2,786 to 191 MiB,
with byte-identical output. A forced run under a hard 2 GiB limit (`MemoryMax=2048M`,
`MemorySwapMax=512M`, as the container would apply) finished in 679 s with 43 MiB of
swap and no out-of-memory events. The heaviest stage is now the mapper, about 1.45 GiB
anon. A cross-check with plain `systemd-run --wait` on the merged Parser (no-force,
Orchestrator README "Checking a run's memory") agreed: a 3.2G uncapped peak including
cache, as measured before, and success under the 2 GiB limit with no swap.

## References

- `docs/research/2026-10-baseline.md`, sections 2.3 and 3.
- `docs/research/2026-10-pipeline-memory.md` (G-0006-3).
- `docs/research/2026-10-mapper-in-container.md` and `docs/research/2027-01-usmap-bytes.md`
  (G-0006-2).
- `docs/research/2026-10-volume-ownership.md` (G-0006-4).
- `docs/research/2026-10-power-restart.md` (G-0006-7).
- `docs/research/external-facts.md`, "Proxmox, LXC and Docker".
- Proxmox container documentation: https://pve.proxmox.com/pve-docs/pct.1.html
