# Confirm early discount weeks against the news post

| | |
|---|---|
| Recorded | 2026-12-10 |
| State | Idea; not planned for the migration |
| Related | ADR-0017 (discount data, G-0017-9), ADR-0012 (accumulated state), ADR-0014 (swap gate), ADR-0024 (run reports) |

## Where things stand

A discount week reaches the system by one of two routes (ADR-0017, G-0017-9):

- **Manual, usually first.** The maintainer runs it with item names or the id of the
  game's Discord scheduled event, which often appears days before the news post. A week
  mapped from an event stores the event (id, description, start and end, when it was
  read) as its provenance.
- **Automatic, usually late.** The news watch finds the discount post. If the week is
  already in state, it skips it.

So a week entered early keeps the event's text as its record, but is never linked to
the news post that announced the same week, and nothing checks that the two agree.

## The idea

When the news route finds a week that is already in state:

1. Map the news post's items as usual, without writing them.
2. **If the items differ** from the stored week, do not change the week. Flag it in
   the run report (ADR-0024) for the maintainer to decide which is right.
3. **If they match**, add the news post's URL and text to the week's provenance, next
   to the event, and change nothing else. The week then carries the same record as a
   week entered from the news post.

Later, separately: an **event reader** that finds new events on its own, so the early
route is automatic too. Today that is not possible: listing a server's events needs a
bot that is a member of the game's server, and the events are not posted in an
announcement channel that could be followed into the maintainer's own server.

## Why it is deferred

The migration keeps both routes as they are. The scraper archives every news post
anyway (ADR-0017, decision 2), so the link can be recovered for past weeks once this
exists: match each archived discount post to its week by the week id.

## What would make it worth picking up

- A week whose event and news post disagree (the event edited, or the post corrected).
- Wanting each week's page to link to its announcement.
- The game's admins agreeing to add the bot, which would make the event reader possible.
