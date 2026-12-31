# ADR-0017: Discount data

| | |
|---|---|
| Status | Accepted |
| Decided | 2026-10-10 (state, release path, matching), 2026-10-11 (prediction builder's home) |
| Record state | Reviewed |
| Decided by | The maintainer. Analysis and drafting by Claude (AI assistant). |
| Related | ADR-0010 (schema), ADR-0012 (state), ADR-0014 (swap gate), ADR-0021 (URLs), ADR-0022 (secrets) |

## Context

The game announces a set of discounted items each week in a news post. The Discount
Visualizer (DV) turns that into a page: a grid of the discounted items, a page per
past week, per-item history, a timeline, and predictions for the next week (baseline,
sections 2.2 and 5.2).

How it works today:

- The News-Scraper keeps an archive of news posts (298 posts from 2022-11 to 2026-09)
  and detects a new discount announcement. It does not run on its own schedule: a
  home-server timer (`hs-wrf-discount-watch`) runs the Orchestrator's discount run
  (`src/discount.py`), which drives the scraper's two scripts as logged stages. The
  timer polls six times a day on Mondays and Fridays, four times Tuesday to Thursday
  and twice a day at weekends (read from the home-server repository, 2026-11-07).
- On a new week the scraper's watch script dispatches the DV's `all.yml` workflow with
  the item names and dates as text. The Orchestrator then follows that run to its end
  and emails a report (ADR-0024).
- `all.yml` has two callers. Besides the dispatch above, the maintainer runs it by
  hand, for example to publish a week before the news post appears. Before
  dispatching, the watch reads the DV's published `weeks.json` and skips a week that is
  already there (News-Scraper, 2026-10-05). Since 2026-11-06 a run can take, instead
  of item names, the id of the week's **Discord scheduled event** in the game's
  server. The DV reads the event through Discord's public, unauthenticated invite
  endpoint, parses the item names from its description and takes the dates from the
  event's start and end (DV pull request #89). The event often appears before the
  news post. Only manual runs use it so far: the Orchestrator still dispatches with
  names from the news post (G-0017-9).
- That workflow maps each name to a game object id in three steps: a pinned mapping
  (`manual_mapping.json`, six entries), then an exact name match, then **Jev**, a
  third-party typed classifier service. Each new Jev match is written back to the pin
  file so later runs reuse it.
- A robot ("virtual bot") in the list is expanded to its core modules, with titan
  weapons filtered out.
- The mapped week is committed to the DV repository's `archive/discounts/` (59 weeks
  since 2025-05-23), a screenshot is taken for link previews, and the site is built
  and published.
- The prediction builder ranks robots by how often a robot that had waited this long
  was discounted, re-runs a walk-forward backtest over the whole history every time,
  and appends a row to an accuracy-history file.

The DV is a separate site with its own repository, its own deployment and its own copy
of the game data. ADR-0002 merges it into the main Site. The bot has its own,
different name matcher for `[[name]]` lookups.

There is also an older hand-kept note, `old_discounts.md`, covering weeks from
February to March 2025, before the archive began.

## Decision

1. **Mapped discount weeks are accumulated state**: a state table with one entry per
   week, storing object ids (ADR-0012). The 59 existing weeks are imported.
   The ids are authoritative: mapping announcement text to objects again later is not
   reliable, because names change and the matcher changes.
2. **The scraped news posts are kept as provenance** in the state snapshot. The scraper's
   working folder on the server is only a working copy.
3. **A new discount week is a data release through the ordinary pipeline.** The watch
   detects it, maps it, and adds the week to state. Only the database build re-runs
   (ADR-0016). Then the swap gate, the state upload, the database swap, and a Site
   rebuild at the deployed tag, including the link-preview screenshot (ADR-0014).
4. **In the database:** `discount_weeks(week, starts, ends)` and
   `discount_items(week, object_id)`. Analysis such as "last discounted" and "how often
   discounted" is computed for the Site's discount pages.
5. **The prediction builder becomes a step of the database build**, writing a
   predictions table, so that the API and the bot can use predictions later instead of
   their being locked inside the Site's build. (Decided 2026-10-11.)
6. **One name-matching engine is shared** by discount mapping and the bot's lookups,
   built on the database's search index and alias data (ADR-0010).
7. **The pin file goes away.** Typo pins become alias entries in the shared matcher;
   the cache of Jev matches is unnecessary once the result of mapping is stored as ids.
   Its full extent is to be confirmed at implementation.
8. **Jev stays available to the mapping step**, and its API key joins the pipeline's
   secrets (ADR-0022). Where Jev sits relative to the shared matcher is to be decided
   at implementation.
9. **`old_discounts.md` stays an archived raw note.** It is not imported. A check on
   2026-10-10 confirmed the scraper's archive does not cover those weeks (the first
   discount announcement it holds is 2025-05-23), and that no other archive exists on
   either machine.
10. **The watch's own "already seen" file is operational** and stays on the server, out
    of git.
11. **The DV's pages move under `/discounts/` on the merged Site** (ADR-0021).

## Alternatives considered

- **Keep discounts as a separate site and pipeline.** No migration work. Rejected with
  ADR-0002: it is a second deployment, a second copy of game data and a second set of
  name-matching rules to keep in step.
- **Store the announced names and map them at every build.** Always uses the latest
  matcher. Rejected: an old week's result would change whenever names or the matcher
  changed, and an external classifier in the build path makes builds unrepeatable.
- **Compute predictions in the Site build**, as the DV does. Rejected in favour of the
  database build so other consumers can read them.
- **Re-map the 59 archived weeks** with the new matcher to check them. Not chosen: the
  stored ids are treated as the truth.
- **Recover the early 2025 weeks** from the hand-kept note. Not chosen: the note is raw
  and nothing corroborates it.

## Consequences

- Discount history has the same durability as the rest of project state: in git,
  reviewable, correctable by hand.
- A discount week takes the same path as a patch, so it is validated the same way and
  shows up at the same time on the Site, the bot and (later) the API.
- About fifty more data releases a year, each with a database build, a full gate and a
  Site deployment.
- The mapping step is the only place an external service (Jev) and free text from a
  news post (or, if G-0017-9 adopts it, a Discord event description) enter the
  pipeline. A mapping mistake is committed to permanent state.
- The DV's backend (about 3,300 lines) is taken apart: mapping to the orchestrator,
  matching to a shared package, grid generation and predictions to the database build
  and the Site.

## Gaps and open questions

### G-0017-1. What happens when an announced item cannot be mapped

- **Kind:** decision
- **Needed by:** phase 2

Today an item that Jev cannot map fails the DV workflow, and the maintainer gets an
email. In the new flow the mapping happens before the week's file is written. Options
when one item out of ten will not map: write nothing and report (the week is delayed
until a person adds an alias); write the nine and report (the week goes live
incomplete); or write the week with the unmapped name recorded as text. This is a
product choice as much as a technical one, and it decides whether discount weeks can
block.

**Defaulted 2026-12-08:** Write the week with every item, recording an unmapped name as
text, and report it. The week goes live on time, and adding an alias plus a rebuild
fills the gap. A week never blocks on mapping.

**Resolved 2026-12-11:** The default's behaviour is accepted as the target, but built as
a
later, low-priority task: an item that cannot be mapped has never happened. Until then
an unmapped item fails the run and is reported, as today.

### G-0017-2. The matcher, and Jev's place in it

- **Kind:** design
- **Needed by:** phase 2

Decision 6 calls for one engine; decision 8 leaves Jev's position open. The two
matchers being unified have different jobs. The bot's is interactive, forgiving and
ranked by type (ADR-0010, G-0010-4). Discount mapping wants one confident answer per
announced name, or a refusal. Whether one engine can serve both, with Jev as a
fallback for mapping only, needs a design and a test set. The 59 archived weeks are
not a test set as they stand: checked on 2026-10-12, an archived week holds its dates
and a list of object ids, not the names that were announced. A test set would have to
be rebuilt by pairing archived weeks with the announcement text in the scraped posts,
where that text exists.

**Defaulted 2026-12-11:** One engine in `packages/common` with two modes. The bot's mode
is forgiving and ranked by type; the mapping mode returns one confident answer per
announced name or refuses, and only it falls back to Jev. The test set is built at
implementation by pairing archived weeks with the announcement text in the scraped
posts, where that text exists.

*Built 2026-12-31:* `find_announced()` in `packages/common` takes an exact name, or a typo
that leaves every word at least 84% alike, and refuses the rest. The test set is the 114
names in the Discount Visualizer's run logs, which hold the announced name beside its id;
GitHub deletes them after 90 days. No two discountable items are more than 77% alike and the
known typos are at 89% or more. `split_announced()` also accepts names that lost the comma
between them (`Ceresm Norna`), if every word is a different item; the mapping step reports
each split. `Recon Boost` and `Treb` are aliases, in `announced_aliases.py`. With these, every
name in `manual_mapping.json` maps without Jev.

### G-0017-3. What exactly `manual_mapping.json` does

- **Kind:** verification
- **Needed by:** phase 2

The decision to remove it is conditional on confirming its full extent. It has six
entries and "also caches each new Jev match". Before it is deleted, each entry needs
classifying as a typo pin (becomes an alias), a Jev cache entry (dropped), or
something else.

### G-0017-4. Robot expansion and what a discount item is

- **Kind:** design
- **Needed by:** phase 2

`discount_items(week, object_id)` stores one id per row. The DV expands an announced
robot into its core modules and filters titan weapons, and the 59 archived weeks store
the result of that expansion (module ids), not the robot that was announced (checked
2026-10-12). To decide for new weeks: does the stored week hold what was announced
(the robot), what was expanded (the modules), or both? If only the expansion is
stored, a later change to a robot's parts cannot be reapplied; if only the
announcement is stored, the expansion rule becomes part of every build and old weeks
change when a robot's parts change. Whatever is chosen, the imported weeks can only
ever hold the expansion, so both kinds of week must be readable side by side.

**Defaulted 2026-12-08:** A new week stores both what was announced and its expansion as
it was computed when the week was written. Old weeks never change when a robot's parts
change. Imported weeks hold only the expansion, with the announced field empty.

### G-0017-5. Prediction history as state

- **Kind:** decision
- **Needed by:** phase 2

The prediction builder appends a row to an accuracy-history file on every run and
keeps a per-week record of what it would have predicted. If the formula changes, old
rows reflect the old formula and cannot be regenerated as they were. Under ADR-0012
anything that cannot be rebuilt is state. These files are not on the state list. See
G-0012-5.

**Defaulted 2026-12-08:** Yes, both prediction files are state and go into the state
snapshot.
Added to G-0012-5's list.

*Checked 2026-12-31, with the state import:* past predictions are stable. Every run writes all
past weeks again, but between 2026-12-08 and 2026-12-28 the robots, their order, the
likelihoods and the results stayed the same in all 67. One field moved, in 40 of them:
`avg_interval`, a robot's average time between discounts, which is taken from today's whole
history and not from the history before that week.

### G-0017-6. The link-preview screenshot

- **Kind:** design
- **Needed by:** phase 4

The current discount table is captured as an image so that a link pasted into Discord
shows the table. That needs a headless browser wherever the Site is built. The DV uses
Puppeteer for pipeline screenshots, and that is the tool to use here (ADR-0003,
G-0003-3). It also means the image for `/discounts/` changes weekly while Discord
caches previews, which is existing behaviour.

**Update 2026-11-07:** The capture's size varies with the number of rows in the week
(1876x1104 for the week of 2026-11-10), but the DV's pages declared a fixed
`og:image` size, so Discord sized the embed from the wrong aspect ratio and cropped
the image. Since DV pull request #90 a build step reads each captured image's real
size and writes it into every built page that uses that image. The merged Site needs
the same step: whatever builds `/discounts/` must declare the captured size, not a
fixed one.

**Defaulted 2026-12-08:** As described: Puppeteer captures the table in the Site build,
and the build writes the captured image's real size into each page's `og:image` tags, as
DV pull request #90 does.

### G-0017-7. Detection depends on a third party's page

- **Kind:** verification
- **Needed by:** phase 2

The watch reads the game's news feed. If its format changes, detection silently finds
nothing, and with email-only reporting (ADR-0024) a quiet poll looks the same as a
broken one. Today a quiet poll deletes its own log. A cheap guard: report when no new
discount week has been seen for longer than, say, ten days.

**Update 2026-11-07:** The feed's format did change, on 2026-11-06. The game began
writing a category label as `<strong>Gear</strong>:` instead of
`<strong>Gear:</strong>`. The discount post was still recognised by its dated header,
but no item categories were found, so the watch printed `dispatch-skipped`. The
Orchestrator treats that as a failure and sent a report, so this break was not
silent. The category pattern now accepts the colon on either side of the closing tag
(News-Scraper pull request #6). The silent case remains: a change to the dated header
itself would make the post unrecognisable, and a poll that finds no discount post
reports nothing.

### G-0017-8. How often the watch runs and when it reports

- **Kind:** decision
- **Needed by:** phase 3

Today: six polls a day on Mondays and Fridays, four Tuesday to Thursday, two at
weekends, and an email only on a new week or a problem. Whether both carry over
unchanged is assumed, not decided.

**Defaulted 2026-12-08:** Both carry over unchanged: the same poll schedule, and an
email only on a new week or a problem.

### G-0017-9. The Discord scheduled event as a second announcement source

- **Kind:** decision
- **Needed by:** phase 2

Decision 3 has the watch detect a new week from the news feed. Since 2026-11-06 the DV
can read a week's items and dates from the Discord scheduled event instead (see
Context), and the event often appears before the news post. Only manual runs use this
route, because nothing discovers the event's id yet: the public endpoint the DV uses
reads an event whose id is already known. To decide:

- Whether the watch also polls for the event, and how it finds the id. Listing a
  server's scheduled events would need an authenticated Discord client, such as the
  bot's token (ADR-0022). That is an assumption, not yet checked.
- If both sources are read, which one wins when they disagree. Both should resolve to
  the same week id, so a week seen first through one source is not mapped again
  through the other.
- What is kept as provenance. An event can only be read while it is live, so it
  cannot be fetched again later. Decision 2 keeps the news post. A week mapped from an
  event would need the event's description stored with it, or a later check against
  the news post.
- Event dates are taken in UTC, while the news post's dates have no time zone and its
  year is inferred. Whether the two always give the same week needs checking against a
  few weeks.

**Resolved 2026-12-10:** Both routes are kept as they are; automatic event reading is out
of scope for this project.

- **The automatic route stays the news watch**, and it may be late. It skips a week
  that is already in state, as the current watch skips a week already in the DV's
  `weeks.json`; it never maps a week a second time. (On 2026-12-01 the old watch did
  map an already-published week again, 86 minutes after a manual run.)
- **The manual route takes item names or a Discord event id**, as `all.yml` does today,
  and goes through the same pipeline as a data release.
- **A week mapped from an event stores the event as its provenance**, because an event
  cannot be read after it ends: the event id, its description text, its scheduled
  start and end, and when it was read, in the state snapshot with the week (decision
  2). A week entered from item names alone records that it was entered by hand.
- **The week id is the UTC date of the week's start Tuesday**, from either source.
- Discovering events automatically is not possible without the bot being a member of
  the game's server (only the maintainer's servers are configured), and the events are
  not posted in an announcement channel that could be followed into one of them
  (maintainer, 2026-12-10).

The intended later state (the news route checking a week that a manual run already
mapped, flagging different items, and otherwise attaching the news post's URL to the
week's provenance; and possibly an event reader) is recorded in
`docs/future-ideas/discount-provenance-merge.md`.

## References

- `docs/research/2026-10-baseline.md`, sections 2.2 and 5.2.
- The DV repository's `README.md` and `src/backend/build_predictions.py`.
- The DV repository's `src/backend/discord_event.py` and `src/backend/announcement.py`
  (pull request #89), and `src/frontend/set-og-size.js` (pull request #90).
- The News-Scraper repository's `README.md` and `scripts/watch_discount.py`.
- The Orchestrator repository's `src/discount.py`.
