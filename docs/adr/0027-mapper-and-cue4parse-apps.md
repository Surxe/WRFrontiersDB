# ADR-0027: The mapper and CUE4Parse become their own apps

| | |
|---|---|
| Status | Proposed |
| Decided | 2026-12-12 |
| Record state | Draft for maintainer review |
| Decided by | The maintainer. Analysis and drafting by Claude (AI assistant). |
| Related | ADR-0002 (one repository; this replaces the WRFrontiersDB-CUE4Parse part of its decision 5), ADR-0003 (layout), ADR-0007 (images), ADR-0016 (stages, G-0016-7), ADR-0025 (migration), ADR-0026 (base image digests) |

## Context

The Exporter does three jobs: it downloads the game from Steam, launches the game once to
write the mapping file (the mapper), and runs `WRFrontiersDB-CUE4Parse` to export the
assets. Two earlier records leave its boundaries out of step:

- ADR-0016, G-0016-7 made the mapper its own pipeline stage (2026-12-11), so that a
  CUE4Parse upgrade never launches the game again. ADR-0003 still placed its code in
  `apps/exporter`. A stage depends on its app's whole `src` folder (ADR-0016, decision
  3), so in a shared folder any exporter edit would still launch the game.
- ADR-0002, decision 5 kept `WRFrontiersDB-CUE4Parse` outside this repository, as a
  versioned release. That tool replaced the generic `CUE4P-BatchExport` and is specific
  to this game (read from its README, 2026-12-12). A change to it that the Parser needs
  is the cross-repository chain ADR-0002 set out to remove.

## Decision

1. **The mapper gets its own folder, `apps/mapper`,** split out of `apps/exporter`.
2. **`WRFrontiersDB-CUE4Parse` moves into this repository as `apps/cue4parse`.** This
   replaces that item of ADR-0002, decision 5; the rest of ADR-0002 stands. The
   third-party `FabianFG/CUE4Parse` library stays outside and remains a git submodule
   of the app.
3. **`apps/exporter` keeps the Steam download and running the export.**
4. **Neither split is part of phase 1.** Phase 1 moves the Exporter whole into
   `apps/exporter`, mapper included, and it keeps downloading a published
   `WRFrontiersDB-CUE4Parse` release.
   - The mapper is split out in phase 2, with the DVC stage definitions.
   - CUE4Parse moves in phase 6, after cutover. Until then its release tag stays a
     pipeline parameter (ADR-0016, decision 3).

## Alternatives considered

- **Keep the mapper in `apps/exporter` and give its stage a narrower dependency** (one
  subfolder). Rejected: shared modules in the same app would have to be listed by hand,
  and a missed one would give stale output without an error.
- **Keep consuming CUE4Parse releases for good.** Works today and needs no .NET build
  here. Rejected as the end state: a release has to be cut by hand before a change can
  be tested with the rest of the pipeline.
- **Do both splits in phase 1.** Rejected: phase 1 moves code without changing what it
  does, and neither split is needed for that.

## Consequences

- An exporter or CUE4Parse change re-runs the export without launching the game,
  provided the mapper's runtime image is also separate (G-0027-1). A change to the
  mapper's own code or to `uv.lock` still re-runs it.
- The repository gains a third toolchain, .NET, in phase 6. `apps/cue4parse` belongs to
  neither the uv nor the npm workspace and needs its own CI job.
- A clone that builds `apps/cue4parse` needs the `CUE4Parse` submodule.
- The `WRFrontiersDB-CUE4Parse` repository stays active past cutover and is archived
  after its move, later than the other old repositories.

## Gaps and open questions

### G-0027-1. Whether the mapper has its own image

- **Kind:** design
- **Needed by:** phase 2

A stage's runtime base image digest is a parameter of that stage (ADR-0026, decision 5).
ADR-0007 plans one `exporter` image holding both Proton and CUE4Parse. If the mapper
shares it, a CUE4Parse upgrade changes the digest and launches the game again, which
defeats the split.

**Proposed default:** a `mapper` image (Proton, gamescope, GPU libraries) separate from
the `exporter` image.

**Defaulted 2026-12-12:** The proposed default is adopted: the mapper gets its own image,
so that a CUE4Parse upgrade does not change the mapper stage's base image digest.

### G-0027-2. How `apps/cue4parse` is built and tracked

- **Kind:** design
- **Needed by:** phase 6, before the move

Open: whether the binary is built in CI as part of an image or in a pipeline stage;
what the export stage depends on in place of the release tag (the source folder and
submodule commit, or the binary, which may not build to the same bytes twice); and
whether releases are still cut. The options are collected in
`docs/future-ideas/cue4parse-release-in-dvc.md`.

**Defaulted 2026-12-12:** CI builds the binary into the `exporter` image. The export stage
depends on the `apps/cue4parse` source folder and the `CUE4Parse` submodule commit, not on
the binary, so a rebuild that gives different bytes does not re-run the export. Releases
stop once the tool has moved.

## References

- `docs/future-ideas/cue4parse-release-in-dvc.md`
- https://github.com/Surxe/WRFrontiersDB-CUE4Parse
