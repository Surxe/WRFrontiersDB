# ADR-0028: A pull request can be tested against a staging database

| | |
|---|---|
| Status | Proposed |
| Decided | 2026-12-12 |
| Record state | Draft for maintainer review |
| Decided by | The maintainer. Analysis and drafting by Claude (AI assistant). |
| Related | ADR-0004 (CI; this extends G-0004-2), ADR-0008 (staging), ADR-0012 (state is not in git), ADR-0014 (swap gate), ADR-0015 (release ids, retention), ADR-0022 (secrets) |

## Context

No data is checked into this repository: accumulated state is in object-storage
snapshots (ADR-0012), and CI reads production's current database with a read-only key
(ADR-0004, G-0004-2). Committing the parsed JSON was rejected there.

That leaves a hole for a pull request that changes the shape of the data. Its new Site
and bot code is tested against production's database, which still has the old shape, so a
correct change can fail and a broken one can pass. Changing the data and its consumers
in one tested pull request is a main reason for having one repository (ADR-0002).

A staging run already builds a database from the branch and, once the swap gate's checks
pass, uploads it to staging's own bucket (ADR-0008, ADR-0014).

## Decision

1. **A pull request can name a staging database by its data release id** (for example
   `2026-10-06.2-staging`). Its CI jobs that need data then use that database in place of
   production's.
2. **Every pull request that names none uses production's current database**, as before.
3. **CI gets a second read-only key, limited to staging's database bucket.** It is a
   repository secret used only by the CI jobs that need data.
4. **The database is made by an ordinary staging run on the server.** CI never starts
   one, and GitHub still never connects into the home network (ADR-0004, decision 7).
5. **A named database that is missing or expired fails the job** with a message that
   says so. CI never falls back to production's without saying so.
6. **No game data is committed**, neither the parsed JSON nor a database file.

## Alternatives considered

- **Commit the parsed JSON.** CI would need no key, and the data would always match the
  branch. Rejected: it is a copy to keep current and brings back the size and churn of
  the Data repository (ADR-0004, G-0004-2; ADR-0009).
- **Fixture data.** Rejected in G-0004-2: references fan out so far that a small closed
  slice is most of the data.
- **Build the branch's database in CI.** Rejected: it needs the game export, which
  hosted runners cannot produce (no GPU, not enough disk).
- **Production's database only**, with shape changes tested on staging alone. Rejected:
  the required check would be wrong for exactly the pull requests that most need it.

## Consequences

- A shape change and its consumers can be tested together before merge.
- Such a pull request needs a staging run first, started from home, and staging has one
  slot (ADR-0008, G-0008-12). Its database stays in the bucket after the next deploy.
- Staging databases expire after 14 days (ADR-0015), so a long-lived pull request needs
  another run.
- A branch whose candidate fails a blocking check has no uploaded database to name.
- The new key carries the same accepted risk as the production one: anyone with push
  access can read it through a workflow (G-0004-2). It can write nothing.
- Pull requests from forks still get no secrets and skip the jobs that need data.

## Gaps and open questions

### G-0028-1. How a pull request names its database, and what `main` uses after the merge

- **Kind:** design
- **Needed by:** phase 4

After a shape change is merged, `main` has the new code while production keeps the old
shape until the next release. CI on `main`, and on every pull request branched from it,
would fail until then. A name given only in a pull request's description is lost at the
merge and does not solve this.

**Proposed default:** a small checked-in file holding only the database id. The pull
request adds it, it is merged with the change, and it is removed once a release with the
new shape is live. While it exists, every CI run uses the database it names.

**Defaulted 2026-12-12:** The proposed default is adopted: a checked-in file holding only a
database id. When the file names a database that has expired, CI fails and says to run
staging again (decision 5).

### G-0028-2. Cloud agents' access to a database

- **Kind:** decision
- **Needed by:** phase 4

An agent working in a cloud session cannot build the Site or run the bot's tests without
a database, and repository secrets reach only GitHub Actions. The choices are to give the
session a read-only key of its own, as the workstation has (ADR-0008, G-0008-9), or to
let it rely on CI for those checks. Until cutover the public Data repository serves.

**Defaulted 2026-12-12:** Cloud sessions get a read-only key of their own, limited to
production's database bucket and kept in the cloud environment's settings, never in the
repository. A separate key can be revoked without breaking CI. Until cutover they clone the
public Data repository and need no key.

## References

- ADR-0004, G-0004-2
- ADR-0014, "Order of a data release"
