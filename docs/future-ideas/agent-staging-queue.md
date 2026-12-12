# Agent builders, a staging queue and a gated merge

| | |
|---|---|
| Recorded | 2026-12-10 |
| State | Idea; an additional feature, not planned for the migration |
| Related | ADR-0004 (CI, no self-hosted runner), ADR-0007 (deployment from inside), ADR-0008 (staging: G-0008-7, G-0008-9, G-0008-12), ADR-0014 (gate report), ADR-0016 (Docker socket, G-0016-2), ADR-0022 (secrets) |

## The idea

```
local builders (parallel agents in worktrees, on the workstation)
   -> push a branch, open a pull request (Surxe-dev)
   -> CI in the cloud: lint, unit tests, builds against a real database, branch images
   -> cloud review by a small model (Haiku): only branches it passes go on
   -> staging queue: the home server polls GitHub, deploys the branch to staging,
      posts the gate result back to the pull request
   -> the maintainer merges (Surxe-dev cannot merge to main; unchanged)
```

Builders work locally because the game installation and its exports are local; most
end-to-end work has to analyse them. Builders without game data (Site, API, bot, docs)
could run in the cloud against production's database, if given read access (ADR-0028,
G-0028-2).

## Two lanes

- **Cloud lane:** a pull request that changes only the Site, the API or the bot. CI
  against production's database and a Site preview are enough.
- **Home lane:** a pull request that changes the export, the parse or the database build.
  It needs the staging queue on the home server: the export needs the 15 GB of game files,
  Proton and the GPU, and the later stages need the export and the DVC cache. Hosted
  runners have about 14 GB of disk and no GPU.

CI's path filters already know which lane a pull request is in.

## Decided when recorded (2026-12-10)

- **Review before staging.** The cloud review runs first, on a minimal model (Haiku) for
  cost; only branches it passes enter the staging queue.
- **Only branches of this repository, by Surxe or Surxe-dev, never forks**, enter the
  queue.
- **No separate staging guest for now.** Staging shares the guest with production
  (ADR-0008, decision 2), and its pipeline container holds the Docker socket (ADR-0016,
  G-0016-2), so a branch in staging has root over production's guest. Review before
  staging and the branch rule are the mitigation; a separate guest is the answer if
  staging ever runs unattended at volume.
- **Patch day jumps the queue.** A production run must never wait behind queued staging
  runs; this is a business requirement. The machine-wide lock (ADR-0008, decision 7)
  serialises runs but has no priority yet.

## No self-hosted runner needed

The home server polls GitHub for queued pull requests and posts results back: every
connection is outbound, so ADR-0004 (decision 6) and ADR-0007 (decision 10) hold. In
spirit it is still home hardware running branch code automatically, which is why review
comes first.

## What it would change in the current plan

1. **G-0008-12:** the queue needs per-pull-request staging outputs (option 2) so a result
   survives the next deploy; the resolution orders Site-only previews first.
2. **G-0008-7:** staging's GitHub token (workflows only) would also need commit-status
   write. Anyone with that token on the server could post a false "passed"; the
   maintainer's merge stays the real gate.
3. **G-0008-9:** builders need game data or exports on the workstation.
4. **G-0028-2:** cloud builders need read access to a database. Fixtures were rejected
   (G-0004-2).
5. **G-0019-3:** a cloud-lane Site preview against production data would need read access
   from GitHub without the server, which favours a GitHub-held read-only token over
   server-made links.
6. **The lock** needs a priority for production runs (above); now a gap in the current
   plan, ADR-0008, G-0008-13.

## To research before building

- GitHub's merge queue: availability for a personal (not organisation-owned) public
  repository. Without it, a tested branch's result goes stale when another branch
  merges; the choice is accepting that (the maintainer judges) or requiring branches to
  be up to date (a re-test after each merge, costly with one staging slot).
- Queue throughput with one slot: Exporter branches cost an export (about 8 minutes),
  Parser branches a parse and what follows; Site, API and bot branches are cache hits.
- How a cloud review agent reads the staging gate report.
