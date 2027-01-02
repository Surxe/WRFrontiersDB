# ADR-0012: Accumulated state lives in versioned snapshots in object storage

| | |
|---|---|
| Status | Accepted |
| Decided | 2026-10-08 (`state/` directory), 2026-10-10 (slug history, discounts, news, commit order), 2026-12-09 (state moved out of git into snapshots), 2026-12-11 (B2 copies kept indefinitely) |
| Record state | Reviewed |
| Decided by | The maintainer. Analysis and drafting by Claude (AI assistant). |
| Related | ADR-0009 (data store), ADR-0013 (slugs), ADR-0014 (swap gate), ADR-0015 (archive), ADR-0016 (DVC), ADR-0017 (discounts), ADR-0023 (backups) |

## Context

ADR-0009 rebuilds the database from scratch on every release. Most of what goes into
it can be rebuilt from the current game files. Some of it cannot: it has accumulated
over time, and the game files no longer contain it. If it were kept only in the
database, the first rebuild would erase it.

What accumulates today, and where it lives (baseline, sections 2 and 4):

| Data | Where today | Why it cannot be rebuilt |
|---|---|---|
| Build-code registry | Data repo `index/build_codes.json` | short build links stay valid only if the registry grows at the end and never reorders |
| Robot release dates | Data repo `index/robot_release_dates.json` | the date a robot first appeared is known only from having seen it appear; some entries come from news posts |
| Patch manifests | Data repo `index/patch_manifests.json` | built up from the update probe's record of each Steam build |
| Mapped discount weeks | DV repo `archive/discounts/` (59 weeks) | announcements are free text; the mapping to object ids was done at the time and cannot be reliably redone |
| News posts | News-Scraper repo `archive/` (298 posts) | scraped over time; the source may change or disappear |
| Prediction history | DV `accuracy_history.json` and per-week predictions | appended on each run; old rows cannot be regenerated if the formula changes (ADR-0017, G-0017-5) |
| Slug history | does not exist yet | old page addresses are forgotten the moment a name changes (ADR-0013) |

Other files in the Data repository's `index/` are different in kind. The slug map,
nicknames and aliases are derived from the current data each run. Abbreviations are a
hand-curated table inside the code.

Size, measured 2026-12-09 on the current files: about 0.65 MB as JSON, about 90 KB
gzipped, most of it news posts. It grows by a few hundred KB a year. Images and models
are not state: they are rebuilt from game files and live in their own bucket
(ADR-0020).

An earlier version of this record (2026-10-08) put state in a checked-in `state/`
directory, committed by the pipeline as part of each data release. That collided with
two other decisions: the pipeline runs a release tag's code (ADR-0005), and `main` is
protected (ADR-0004). A tag holds the state as it was when the tag was made, a commit on
top of a tag belongs to no branch, and pushing to `main` needs a bypass of branch
protection and triggers CI. Each fix (a separate checkout of `main`, a pipeline-only
branch, a separate repository) moved the problem rather than removing it, and
`dvc.lock` committed next to state described a different commit's code (the former
G-0012-1 and G-0012-2). The maintainer confirmed on 2026-12-09 that every write to
state is made by code, not by hand-editing files, so git's main advantage (reviewed
hand edits) did not apply. State was moved out of git.

## Decision

1. **The stored form of state is a snapshot: a gzipped archive of JSON files, one per
   state table, each with a top-level integer `format`.** Snapshots are written once
   and never changed.
2. **Snapshots live in the private database bucket** (ADR-0015), under `state/`, named
   so that they sort in the order written: `state/<UTC timestamp>-<source>.tar.gz`,
   where the source is the data release id or the name of the command that wrote it.
   The `state/` folder has **no expiry rule**. The latest snapshot is the one with the
   highest name.
3. **Dump and replace, never migrate.** A run loads the latest snapshot into a fresh
   SQLite state file with the schema of its own code, does its work, and dumps the
   result as a new snapshot. The state file is thrown away like any other build
   output. Loading is by column name, so added columns with defaults cost nothing; a
   renamed column or a changed meaning is handled by the loader converting the older
   `format` (G-0012-4). A raw SQL dump is not used, because it carries the old table
   definitions and positional rows.
4. **The state tables are loaded into every database build** (ADR-0010). The database
   is never the only home of anything.
5. **Contents:** the build-code registry; robot release dates; patch manifests; slug history (ADR-0013); mapped discount weeks, stored as
   object ids (ADR-0017); the scraped news posts, as provenance; prediction history
   (ADR-0017, G-0017-5); the swap gate's canary list (ADR-0014, G-0014-5).
6. **Only code writes state, one writer at a time.** The pipeline writes a snapshot as
   step 5 of a data release (ADR-0014): build the candidate database, run the checks,
   upload the candidate and its `dvc.lock`, build the Site against it, **then upload
   the state snapshot**, then promote. A failure before the snapshot upload changes
   nothing. Any other writer (a correction command, a canary
   change) is a command in the Orchestrator that takes the machine-wide pipeline lock
   (ADR-0008, decision 7) and writes a new snapshot the same way. Its change reaches the
   database at the next data release.
7. **A run never starts from empty.** If the latest snapshot is missing, unreadable,
   or of a newer `format` than the code knows, the run fails before writing anything.
   The swap gate checks that the grow-only tables (build-code registry, slug history,
   discount weeks, news posts) are a superset of the previous snapshot's.
8. **Copies.** Every snapshot is also:
   - kept in a plain directory in the guest (latest three), so the daily guest dump
     (ADR-0023) contains it;
   - uploaded to Backblaze B2 with a key that can upload but not delete, and **kept
     indefinitely: the bucket has no lifecycle rule**. At under 100 KB a snapshot, B2's
     cost is negligible. (Changed 2026-12-11 from a short lifecycle rule; G-0012-9.)
9. **The run report is the history.** It lists every state table the run changed with
   a count of added, changed and removed entries (G-0012-7). No separate diff file is
   kept. Old snapshots remain for comparison as long as they are kept.
10. **Staging and dev read production's latest snapshot, read-only, and never write to
    production.** Staging writes its snapshots to its own database bucket, where they
    expire with staging's other data after 14 days (ADR-0015). Each staging run starts
    again from production's latest snapshot, not from staging's own. Dev writes only to
    its own output folder (ADR-0008, G-0008-1).
11. **`dvc.lock` is not stored with state.** A copy is uploaded next to each published
    database (ADR-0015, ADR-0016), which is the record of what produced it.
12. **Operational state is not accumulated state.** The discount watch's "what have I
    already seen" file and the update probe's own state live in the pipeline's working
    directory on the server.
13. **The DV's name-pin file (`manual_mapping.json`) goes away.** Its job moves into the
    shared name matcher (ADR-0017). The full extent of what it does is to be confirmed
    when that is implemented.
14. **Existing state is brought over by a re-runnable import** that writes a snapshot,
    once early for development and once more at cutover to pick up what the old
    pipeline added in the meantime (ADR-0025). The import re-keys robot release dates
    from the old name-based robot ids to the new ones (ADR-0013, decision 5).

## Alternatives considered

- **A checked-in `state/` directory in this repository**, committed by the pipeline on
  each data release. Decided on 2026-10-08, then replaced on 2026-12-09. It gave state a
  reviewable history and made git its backup, but needed one of: pushing to a
  protected `main` (a branch-protection bypass and CI on every state commit), a
  pipeline-only branch (`main`'s `state/` absent or stale), or a separate repository.
  All three left the pipeline holding a GitHub write credential and `dvc.lock` in an
  awkward place. Reviewed hand edits, its main advantage, are not how state is
  changed.
- **Keep accumulated state in the release database and carry it forward**: each build
  reads the previous database's state tables. Rejected: it turns the "rebuilt from
  scratch" file into one with a lineage, so a corrupted or skipped build breaks the
  chain. Separate write-once snapshots keep the database disposable and let a bad
  snapshot be skipped by pointing at the one before.
- **Migrate a long-lived state database in place.** Rejected for the same reason
  ADR-0009 rejects migrations: dump and replace keeps one rule for every SQLite file
  in the project, and makes staging's copy a plain download.
- **A raw SQL dump** (`sqlite3 .dump`) as the stored form. Rejected: it embeds the old
  schema and positional rows, so it breaks on the first column change.
- **A hybrid: machine-written state in snapshots, hand-written overrides in git.**
  Proposed by the assistant, rejected by the maintainer: there is no hand-written
  state; every writer is code.
- **Keep the old repositories alive just for state.** Rejected: that keeps the
  multi-repository coupling the rework exists to remove.

## Consequences

- The pipeline does not commit to git. It needs no GitHub write credential for state,
  branch protection on `main` stays absolute, and CI never runs because of data.
- The database stays disposable. Any database can be rebuilt from game files plus the
  snapshot it was built from.
- Staging's state is a download of production's, with nothing to undo afterwards.
- State is irreplaceable data in object storage, which ADR-0023 previously relied on
  git for. It now has three homes: the database bucket, the guest dump, and B2.
- There is no reviewable history in the git sense. The run report and the kept
  snapshots are the record; this was accepted.
- A clone of the repository no longer contains real state. The workstation, dev and CI
  need a read credential or fixtures (ADR-0008, G-0008-9).
- Every state table needs a loader that understands each older `format` it may meet.
  This is migration logic in the loader instead of in the database, and is the price
  of keeping state's shape free to change.
- A pipeline bug can still write wrong state. It is caught, if at all, by the gate's
  superset check and the run report, and undone by pointing at an earlier snapshot.

## Gaps and open questions

### G-0012-1. Which branch the pipeline commits to, and which state it reads

- **Kind:** decision
- **Needed by:** phase 2; this blocks the pipeline design

Written when state was a checked-in `state/` directory; kept for the record. This was
the most important open question in the data path. Three decisions pull
against each other:

- the pipeline runs the code of the deployed release tag, never `main` (ADR-0005);
- the pipeline reads `state/`, changes it and commits it (this ADR);
- `main` is protected and requires checks (ADR-0004).

A tag is a fixed commit. If the pipeline works in a checkout of the tag, it reads the
state as it was when the tag was made, not the state as last written, and a commit made
on top of a tag belongs to no branch. So code and state have to come from different
places: code from the tag, state from wherever the latest state is. And the commit has
to go somewhere that exists, can accept it, and can be read again by the next run.

Options:

1. **State on `main`.** The pipeline uses the tag's code (from the image) and a
   separate checkout of `main` containing only `state/`. It commits there and pushes to
   `main`, retrying on top of any new commits. It needs permission to bypass branch
   protection, and each push triggers CI (which the path filter can reduce to almost
   nothing).
2. **State on a dedicated branch** that only the pipeline writes to, for example
   `data-releases`. `main` stays protected and human-only. Code releases never touch
   it. Hand corrections to state become pull requests against that branch. The
   `state/` directory on `main` would then be either absent or a stale copy, which
   contradicts the layout in ADR-0003 unless stated.
3. **State in a separate repository.** Same properties as option 2 with a harder
   boundary and one more repository.

Whichever is chosen also decides G-0012-2, G-0008-3 (what staging does) and
G-0004-5 (what CI does on a state commit).

**Resolved 2026-12-09:** None of the three. State leaves git: it is stored as write-once
snapshots in the private database bucket (decisions 1 to 3), so the pipeline commits
nothing. Code comes from the image of the deployed tag; state comes from the latest
snapshot. G-0012-2, G-0008-3 and G-0004-5 follow from this.

### G-0012-2. What a committed `dvc.lock` means

- **Kind:** design
- **Needed by:** phase 2

`dvc.lock` records the hashes of each stage's inputs, including the code folders, as
they were at the release tag the pipeline ran. Committed to `main`, where the code may
have moved on, it describes a different commit's code. Anyone running a status check
on `main` would see every stage reported as changed, and a developer's own pipeline
run would rewrite the file. The maintainer considers keeping this file important as
the record of what produced each database. Options: commit it only where the state is
committed (G-0012-1, options 2 or 3); or store each release's lockfile as a plain,
named file (`state/releases/<release>.dvc.lock`) so that it is a record and not a live
DVC file. A copy is uploaded next to each database in any case (ADR-0015).

**Resolved 2026-12-09:** `dvc.lock` is not committed anywhere. The copy uploaded next to
each published database (ADR-0015) is the record of what produced it (decision 11).

### G-0012-3. Two writers

- **Kind:** design
- **Needed by:** phase 2

A person corrects a release date while a discount week is being committed by the
pipeline. With one writer at a time per file this is a normal rebase; with both editing
the same JSON file it is a conflict the pipeline has to handle unattended. The pipeline
should make the smallest possible edits (one file per discount week already helps),
and needs a defined behaviour when its push is rejected.

**Resolved 2026-12-09:** There is no hand editing of state. Every writer is code and
takes the machine-wide pipeline lock before reading the latest snapshot, so writes are
serialised and never conflict (decision 6).

### G-0012-4. State written by one release and read by another

- **Kind:** design
- **Needed by:** phase 2

State outlives code. A file written by release A will be read by release B, and after
a rollback by A again. Each state file therefore needs a format version, and a rule for
what a reader does with a newer format than it knows.

**Defaulted 2026-12-08:** Every state file has a top-level integer `format`. A reader
that meets a newer format than it knows fails the run before writing anything, and the
report says which file. A writer always writes its own format, upgrading older files as
it goes.

**Resolved 2026-12-09:** Confirmed, with "file" now meaning each table's JSON file inside
a snapshot. Older formats are upgraded by the loader when a snapshot is loaded (dump and
replace, decision 3); there are no in-place migrations.

### G-0012-5. Which existing files are state

- **Kind:** design
- **Needed by:** phase 2 (the import)

The table in the Context is the assistant's classification from reading the code. To
confirm for each file in the Data repository's `index/`, the Orchestrator's `data/`
directory, the DV repository and the scraper: accumulated (goes into the state snapshot), derived
(rebuilt by `db-build`), curated in code (stays in a package), or operational (stays on
the server). Known unclear cases:

- the update probe's registry of Steam build to version id, which feeds patch
  manifests: is the manifest file enough, or is the registry itself state?
- hand-entered pending robot entries inside the release-dates file: scrapped
  (2026-12-11). The feature was added by accident and never used; a robot's entry is
  created when it first appears in the data;
- the DV's prediction accuracy history and per-week prediction history, which the
  prediction builder appends to on each run. If the prediction formula changes, old
  rows cannot be regenerated as they were.

**Defaulted 2026-12-11:** The classification in the Context is adopted. The update
probe's registry is operational: the patch manifests file is the state, and the registry
can be rebuilt from it. Both prediction files are state (ADR-0017, G-0017-5). Each
remaining file's class is confirmed when the import is written; a file still unclear
then is treated as state, since state is never lost and can be dropped later.

**Resolved 2026-12-31:** Confirmed with the import (`tools/migration/import_state.py`, whose
help lists what is left out and why). Two findings:

- *The weekly discount announcement is one news post* (id 272), rewritten and published again
  each week. News posts are therefore kept by id and publication time; by id alone, each week
  would erase the one before. Eight of its versions were still found.
- *A snapshot is about 435 KB*, not under 100: the news posts' pictures and languages, and the
  predictions, were not in the earlier measurement.

### G-0012-6. Committed state that never went live

- **Kind:** design
- **Needed by:** phase 2

The state write (decision 6) happens after the checks and before promotion. If promotion then fails,
the committed state describes a release that is not live. For grow-only data that is
harmless, but the next run must not treat that release as published. The commit could
record its outcome, or promotion could be made safe to retry until it succeeds.

**Resolved 2026-10-20:** Both, as decided in ADR-0014, G-0014-2: promotion is
idempotent and retried until it succeeds, and the pipeline records each promotion's
outcome outside git, so the next run knows whether the last committed release is live.
Since 2026-12-09 "committed" means "whose snapshot was uploaded" (decision 6).

*Built 2027-01-02:* `workspace release` and `workspace run` finish a pending promotion before they
start; `workspace promote` does only that (ADR-0014, G-0014-2).

### G-0012-7. Reviewing what the pipeline commits

- **Kind:** decision
- **Needed by:** after cutover

Machine-made writes to permanent state are unreviewed by design. The swap gate checks
some of it (the build-code registry only grows, slug history is consistent). Whether
anything else should be checked, or summarised in the run report, is open.

**Defaulted 2026-12-08:** No extra checks for now. The run report lists every state file
the pipeline changed with a count of added, changed and removed entries, so a person can
spot an unexpected change.

### G-0012-8. The probe marks a patch handled when the run starts

- **Kind:** design
- **Needed by:** cutover

The update probe saves a patch as handled once its hand-off command exits 0
(Orchestrator `src/probe.py`, `main`). On the server that command is
`systemctl start --no-block wrf-orchestrator@{version}.service`, which returns once the
job is queued. So the patch is recorded as handled when the run starts, not when it
finishes. A run that fails, or is cut off by a power cut or a reboot (G-0006-7), is
not retried. Nothing reports it, either, unless the run itself sends an email. Options:
advance the probe's state only when the run succeeds (the run writes the state, or
the probe checks the run's last outcome); or keep the current behaviour, and have the
boot report or the run report name any patch that has no successful run.

**Defaulted 2026-12-08:** The probe's state advances only when the run succeeds: the run
itself records the patch as handled as its last step. A failed or interrupted run is
retried on the next probe, and the existing failure report covers it.

### G-0012-9. B2 retention and credential

- **Kind:** action
- **Needed by:** phase 3

Decision 8 copies each snapshot to B2. To set up: the bucket, its lifecycle rule (how
long snapshots are kept; the maintainer will check the cost of a short retention), and
an application key with upload but no delete permission, stored like the other
pipeline secrets (ADR-0022). The existing backup account (the `b2-backup` set-up) may
be reused with a separate bucket.

**Approach agreed 2026-12-11** (still to be done):

- **A separate private bucket in the existing backup account**, for production's
  snapshots only.
- **No lifecycle rule**, which replaces the short retention in decision 8. A rule by age
  would delete the newest snapshot too if no release happened for long enough. It would
  also weaken the upload-only key: that key can still *hide* a file, and a lifecycle
  rule can delete hidden files. Without a rule, nothing done with the key removes a
  stored version. One snapshot a day would come to about 36 MB a year.
- **An application key limited to that bucket, with the `writeFiles` capability only.**
  To verify at set-up: that the upload client works with no list or read capability, and
  that a delete with this key is refused.
- The key is stored like the other pipeline secrets (ADR-0022). Restoring uses a
  different key, held by the maintainer.

## References

- `docs/research/2026-10-baseline.md`, sections 2 and 4.
- Size measurement, 2026-12-09: the current files listed in the Context table, read
  from local clones and archived with `tar czf`.
- The Data repository's `docs/build-codes.md` for the registry's growth rule.
