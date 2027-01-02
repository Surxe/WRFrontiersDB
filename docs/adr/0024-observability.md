# ADR-0024: Observability: email reports only, for now

| | |
|---|---|
| Status | Proposed |
| Decided | 2026-10-10; availability measured on the host, 2026-10-29 |
| Record state | Draft for maintainer review |
| Decided by | The maintainer. Analysis and drafting by Claude (AI assistant). |
| Related | ADR-0007 (deployment), ADR-0014 (swap gate), ADR-0017 (discounts), ADR-0023 (backups) |

## Context

How the maintainer learns that something happened today (baseline, section 2):

- **The run-report email.** After every pipeline run, on success, on a failed stage or
  on a failed preflight, the Orchestrator emails a report: counts of warnings, errors
  and unknown properties per step, the parse log's warnings grouped, and the logs
  attached. The discount run sends the same kind of report, but only when there is a
  new week or a problem; a quiet poll sends nothing and deletes its own log folder.
- **The journal.** Services and timers are systemd units on the host, so their output
  and their memory and CPU summaries are in the system journal.
- **Nothing else.** No uptime check, no alert when the bot stops, no dashboard.

The new system has more moving parts that can fail quietly: containers in a guest, a
tunnel, a storage upload, a deployment workflow on GitHub, a gate that can decide not
to publish.

## Decision

1. **Email is the only reporting channel for now.** Run reports are emailed to the
   maintainer from a dedicated sender account, as the Orchestrator does today.
2. **Considered and not adopted now:**
   - heartbeat monitoring (a service such as healthchecks.io that each scheduled job
     and the bot would ping, and which emails when a ping is late);
   - an outside check that the API answers through the tunnel.
3. **A proper observability or tracing service is a later project**, recorded outside
   the migration.

## Alternatives considered

- **Heartbeat monitoring.** Proposed because it covers the two things email cannot:
  a job that never ran, and a long-running service that died. Each ping is an outbound
  request, so it works from behind the home router. Declined for now by the
  maintainer.
- **An outside reachability check** for the API, for example a scheduled GitHub
  Actions run. Deferred to the API phase: in the first wave nothing depends on the API
  (ADR-0018).
- **A metrics and logs stack** (Prometheus, Grafana, Loki). Rejected for now: it would
  take a real share of the guest's 2.5 GiB (ADR-0006), and a one-person project does not
  need dashboards to know a patch day failed. Named as a possible learning project.

## Consequences

- No new accounts, services or memory are needed.
- **Email reports only tell you about things that ran.** The following produce no
  email and would go unnoticed until someone looks or a user complains:

  | Failure | Why no email arrives |
  |---|---|
  | The guest, the host or the home connection is down | nothing is running to send one |
  | A timer stops firing | no run, so no report |
  | The bot or the API crashes and does not restart | they have no "run" to report on |
  | The tunnel drops | same |
  | The update probe is broken and sees no patches | a quiet probe and a broken probe look the same. *Since 2027-01-01 a probe that fails does send one (G-0024-1)* |
  | The news feed changes format so the discount post is not recognised | a quiet poll sends nothing by design (ADR-0017, G-0017-7). A change that breaks only the item list does report (seen 2026-11-06) |
  | Email sending itself fails | the report is the thing that failed |
  | A backup stops happening | ADR-0023, G-0023-3 |

- **The swap gate raises the stakes of an unread email.** Before, a problem on patch
  day meant the patch went out with gaps. Now a blocking check means the patch does
  not go out at all until a person acts (ADR-0014). The report is the only thing that
  tells them.

## Gaps and open questions

### G-0024-1. Which silent failures are worth closing first

- **Kind:** decision
- **Needed by:** after cutover

The table above is the argument for revisiting decision 2. The cheapest partial fix
that needs no new service: a daily "still alive" line in an email, or a rule that the
pipeline reports when it has seen no patch for longer than the longest gap on record
and no discount week for more than ten days. Whether to do either is the maintainer's
call.

**Defaulted 2026-12-08:** Add the staleness rule, not a daily email: the pipeline
reports when no patch has been seen for longer than the longest gap on record, or no
discount week for more than ten days.

**Added 2027-01-01:** The update probe emails when it fails 6 times in a row (about 2 hours),
or at once when only a login by hand can help. From 2026-12-15 to 2026-12-22 it had failed
for a week without a word. The staleness rule is still to be built: it also covers a probe
that does not run, or that succeeds and sees nothing.

### G-0024-2. What the new run report contains

- **Kind:** design
- **Needed by:** phase 2

The existing report is built around the old stages. The new one has to carry: which
stages ran and which were reused from the cache (ADR-0016); the gate's result, check
by check, with any override used (ADR-0014); the data release id; what was added,
removed and changed against production; and the outcome of promotion and of the Site
deployment. For staging runs it doubles as the branch-against-production summary
(ADR-0008). Its `file://` links to logs will mean something different when logs are
inside a guest.

**Defaulted 2026-12-08:** The contents listed above are the specification. Log links
point at paths under the operational state directory (G-0023-5), readable from the host.

*Built 2027-01-01:* `wrfdb_orchestrator.release_report`, sent by `workspace release`, which runs the
stages and the gate. Every outcome is reported: passed, blocked, a failed stage, stopped before or
between the stages, and a crash. It also groups the parse's warnings as today's report does, and
marks those that production's last parse did not have, in staging too. Production mostly reuses
staging's parse, so a parse's log is kept under the identity of its output. The logs are in
`ops/logs/<environment>/` under `WRF_ROOT`, for 90 days (ADR-0007, G-0007-8). Since 2027-01-02 it has
the outcome of the state upload and of the promotion; that of the Site's deployment comes with the
Site (ADR-0014, G-0014-2). A process that is
killed sends nothing; whoever stops it has to report that (ADR-0008, G-0008-13).

### G-0024-3. Logs: where they go and how long they are kept

- **Kind:** design
- **Needed by:** phase 3

Same as ADR-0007, G-0007-8. Container logs grow without limit unless a size cap or a
journal driver is configured. Pipeline run logs accumulate one folder per run. No
retention is set for either, on a guest whose disk is not yet sized.

**Defaulted 2026-12-08:** Same answer as ADR-0007, G-0007-8.

### G-0024-4. Reports from staging

- **Kind:** decision
- **Needed by:** phase 3

Whether staging runs send email at all, and how a staging report is told apart from a
production one at a glance (a subject prefix), is open. See ADR-0008, G-0008-7.

**Defaulted 2026-12-08:** Staging sends email, with a `[staging]` subject prefix
(ADR-0008, G-0008-7).

### G-0024-5. Knowing how available the bot and API are

- **Kind:** decision
- **Needed by:** before any decision to rent a server

ADR-0006 leaves "move the API and bot to a rented server" without a trigger, and a
sensible trigger is measured downtime. With email only, downtime is not measured.
Even a crude record (the deploy script and a daily job appending the result of a
`/v1/meta` request to a file) would give a number to decide with.

**Resolved 2026-10-29:** the home server keeps an availability log and emails a monthly
summary. It needs no outside service, so decision 1 (email only) stands. It lives in
`home-server` (`host/hs-availability.py`), because it has to keep running while the
WRF guest is down.

1. **Every 5 minutes, one line.** Each line records the time and three checks, each
   `ok`, `down` or `n/a`:
   - the uplink: Discord's public gateway endpoint answers;
   - the bot: its heartbeat file is under 3 minutes old;
   - the API: `/v1/meta` answers; `n/a` until the API exists.
2. **A gap is downtime.** If the log has no line for more than 10 minutes, nothing was
   running to write one, so the host was off. That gap counts as down for every
   configured check. This covers the first row of the table above ("the guest, the
   host or the home connection is down"), after the fact.
3. **The bot proves it is connected.** It touches `HEARTBEAT_FILE` every minute while
   it is connected to Discord (WRFrontiersDB-Discord-Bot). So a bot that is running
   but disconnected counts as down, which covers the "bot crashes and does not
   restart" row too. Today the file is in the bot unit's `StateDirectory` on the host.
   After cutover it moves to the data volume, where the host can still read it.
4. **The email, on the 1st of each month**, gives per check: availability, hours down,
   how many of those hours the host was off, the number of outages, and the longest
   one. It flags a month over G-0006-9's threshold.
5. **The boot report** (ADR-0006, G-0006-7) also says how long the host was down.

Limits: the log is on the host, so a lost host loses the log. It reports after the
fact, not during an outage, which still needs the heartbeat service this ADR declined.
At about 290 lines a day it needs no rotation for years.

## References

- `docs/research/2026-10-baseline.md`, section 2.
- The Orchestrator's `README.md`, "Run-report email".
