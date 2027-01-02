# Ram bot prototype: not planned to merge

This branch (`proto/ram-bot`) is kept so that its existence is on record. **It is a throwaway
concept and is not meant to be merged**, in whole or in part. It branched from `main` at `6581e98`
(2027-01-01) and is not kept up to date with it.

Everything about Ram is invented: the robot, the ability and every number (`source: 'placeholder'`
in the details list). Only the movement underneath is the simulator's.

## What it is

- **The ram bot:** a two-legged robot about the size of the factory Fury, on Tyr's legs.
- **Ram**, its torso's core gear: for 8 s the top speed is raised and hitting an enemy deals damage
  from speed and weight.
- **A cinematic:** any recorded run played back through planned cameras. The demo is a repulsed ramp
  on Terminus into a wave dash, through one factory Fury.

## Start it

Needs the WRFrontiersDB-Data clone beside this repository (`$REPOS_DIR`, default `/srv/dev/repos`).
It was made with data version `2026-12-22` (Data commit `f9be83a`).

```bash
git fetch origin
git worktree add .claude/worktrees/ram-bot proto/ram-bot   # skip if it is still there
cd .claude/worktrees/ram-bot
tools/setup.sh site
cd apps/site && npx astro dev --port 4377
```

| What                                  | URL                                                                                                |
| ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| The demo cinematic                    | <http://localhost:4377/maps?map=Terminus&mode=Spearhead&drive=1&chassis=Tyr&legs=1&cinematic=demo> |
| Drive on Terminus, near the ramp      | <http://localhost:4377/maps?map=Terminus&mode=Spearhead&spawn=11&drive=1&chassis=Tyr&legs=1&ram=1> |
| Drive on the Firing Range, six Furies | <http://localhost:4377/maps?map=FiringRange&drive=1&chassis=Tyr&legs=1&ram=1>                      |
| The model alone                       | <http://localhost:4377/ram-preview>                                                                |

Click "Fly" (or press F) to take the mouse. Any other two- or four-legged chassis, or Helios, works
with `ram=1` too, in its stock body.

| Key          | Driving                                                             | Cinematic       |
| ------------ | ------------------------------------------------------------------- | --------------- |
| Q            | Ram                                                                 |                 |
| E            | Repulsor (pushes away from the crosshair: look back to go forwards) |                 |
| Shift, Space | dash, jump                                                          | Space: pause    |
| X            | reset the dummies                                                   | restart         |
| C            | start or stop recording (stopping downloads the run)                |                 |
| P            | play the last run                                                   | back to driving |

The sliders for every number are on the right (Esc frees the mouse).

If newer game data changes the movement, the demo says that the replay differs from the recording.
`npx tsx scripts/movement/ram_demo.ts` records it again; its timings may then need tuning
(`tests/movement/support/ram_demo.ts`).

## Render the film

With the dev server running, ffmpeg installed and the graphics card free, from `apps/site`:

```bash
npx tsx scripts/movement/ram_film.ts --url http://localhost:4377/ --out film.mp4
```

## Where the code is

Under `apps/site`: `src/scripts/movement/ram/` (rules, replay), `src/scripts/map_viewer/drive/ram/`
(model, effects, cinematic), `tests/movement/ram/`.
