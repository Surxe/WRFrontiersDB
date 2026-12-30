# Site

wrf-db.info: a static Astro site that renders `WRFrontiersDB-Data/current`. Start with
`docs/overview.md`, which links the other documents. Shared standards are in the root
`AGENTS.md`.

## Commands

```bash
npm run dev            # dev server; use the port it prints, 4321 may be taken
npm run lint && npm run lint:styles
npm run format:fix
npm run check          # types (not a bare tsc, which also checks tests/)
npm run vitest
npm run build
```

Run the dev server in the background, wait for the line with its URL, and stop it when done.
For a production build, `npm run build` then `npm run preview`.

## Code

- **Constants**, such as object ids (`DA_ModuleCategory_Torso.0`) and refs
  (`OBJID_ModuleCategory::DA_ModuleCategory_Torso.0`), go in `src/utils/constants.ts`, never
  inline.
- **No backwards compatibility:** no shims or fallbacks; make the clean change.
- **Undefined and null checks:** only for values the types say can be missing. Follow the
  type chain first: `Pilot.faction_ref` is required, so resolving it needs no guard.
- **CSS:** load the `styling` skill first.

## Data

- An interface in `src/types/` is backed by `Objects/<Interface>.json` in Data. The
  interface's name decides, not its source file: `PilotTalentType` is declared in `pilot.ts`
  and backed by `PilotTalentType.json`.
- **Production readiness:** a Module is ready only when its `production_status` is `'Ready'`;
  missing means not ready. Every other class is always ready. Lists with `prodReadyOnly`
  (`prepareObjectList`) and static paths (`generateObjectStaticPaths`) also drop Modules
  without a name; `isObjectProductionReady` checks only the status.
- **Module category, type and group:** the category is the slot a module fits (Chassis,
  Torso, Shoulder, Weapon, Ability); the type is the exact variant within it (a Titan
  chassis type, light or heavy weapon); the group is what players browse by (Titan and
  standard parts apart, light, heavy and Titan weapons, supply and cycle gear). Navigate by
  group.

## Known gaps

- Mobile: `/models` is designed for phones; most other layouts are not yet designed for
  narrow screens. Note such failures in a test pass, but don't treat them as regressions.
- The headings of the module groups on `/modules` are always English: `ModulesNavBox` passes
  a plain string instead of a localization key.
