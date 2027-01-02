# Mapper

Launches the game once to write its mapping file (`.usmap`), which the export needs to read the
game's assets (ADR-0027). The Exporter calls it as its mapper step. It becomes a pipeline stage of
its own with the DVC stage definitions, which come in the next change
(`docs/migration-plan.md`, phase 2).

```bash
tools/setup.sh mapper   # at the root
cd apps/mapper
.venv/bin/python -m wrfdb_mapper \
    --game-dir <the Exporter's STEAM_GAME_DOWNLOAD_DIR> \
    --ue4ss-dir ../exporter/src/mapper/ue4ss \
    --wine-prefix <folder> --proton-dir <WRF-TLS Proton> \
    --out <file.usmap>
```

| Option          | What it is                                                                          |
| --------------- | ----------------------------------------------------------------------------------- |
| `--game-dir`    | Input: the downloaded game. UE4SS and its settings are written into its `Win64` too |
| `--ue4ss-dir`   | Input: UE4SS, downloaded by the Exporter's dependency step                          |
| `--wine-prefix` | Wine's folder; made on the first launch                                             |
| `--proton-dir`  | The custom Proton build (below)                                                     |
| `--out`         | Output: the mapping file. Always made again, and replaced only by a good one        |
| `--log-file`    | The launcher's output. Default `logs/umu-run.log` in the current folder             |
| `--no-headless` | Launch on the current display, to watch it                                          |

- The exit code is 1 when there is no new mapping file. The game gets 120 seconds.
- Run headless as a service, it needs `/usr/games` on the `PATH` (gamescope) and `XDG_RUNTIME_DIR`
  set; the Orchestrator's export stage sets both.
- Runs on one game give the same bytes. UE4SS's own file does not: its order changes from launch
  to launch, so `usmap.py` sorts it. It holds the game's native types only, as the Blueprint types
  in memory depend on the moment (`docs/research/2027-01-usmap-bytes.md`).
- `usmap.py` knows one layout, the one UE4SS writes now, and stops at any other. Run the mapper
  once when UE4SS is updated.
- A run changes files in the game's `Win64` folder (UE4SS, its log, a shader cache), so the folder
  is no measure of whether the game changed. `manifest.txt` is.

## What it does

- Deploys UE4SS into the game's `Win64` directory (`dwmapi.dll` proxy + `UE4SS.dll`)
  along with a small `USMapAutoStart` Lua mod that calls UE4SS's built-in
  `DumpUSMAP(false)` (native types only) and then exits
- Launches `Shipping.exe` under the custom WRF-TLS Proton build via `umu-run`,
  by default wrapped in gamescope's headless backend (`gamescope --backend
  headless`) so no window appears on screen and
  no interactive desktop session is required (`--no-headless` launches on
  the real display instead)
- Waits for UE4SS to write the `.usmap`, then terminates the game
- Writes the mappings to `--out`, sorted
- Requires the one-time [Linux setup](#linux-setup) (umu-launcher + custom Proton
  + gamescope)


## Linux setup

War Robots Frontiers has no native Linux build, so the mapper launches
the Windows `Shipping.exe` under a custom Proton build via
[umu-launcher](https://github.com/Open-Wine-Components/umu-launcher). This is a
one-time host setup, separate from the app itself.

### Prerequisites

Install these system packages (names shown for Debian/Ubuntu; adjust for your
distro):

- **Python 3.13** with `venv` — `python3 python3-venv`
- **umu-launcher** — install from the
  [umu-launcher releases](https://github.com/Open-Wine-Components/umu-launcher/releases)
  (a `.deb` is provided for Debian/Ubuntu; other distros have their own
  packages). Verify with `umu-run --version`.
- **gamescope** — `gamescope` — provides the headless display the mapper step
  renders into by default. gamescope creates an
  offscreen Vulkan swapchain the GPU renders into, so only the on-screen window is
  suppressed. On Debian it lives in `trixie-backports/contrib`, so install with
  `sudo apt-get -t trixie-backports install gamescope`. Use `--no-headless` to
  launch on your real `DISPLAY` instead (useful for watching the launch while
  debugging), in which case gamescope is not needed.
  (Note: plain `Xvfb` does **not** work with the NVIDIA proprietary driver — it
  cannot present into Xvfb's software framebuffer — which is why gamescope's
  headless backend is used.)
- **A working GPU.** The mapper step launches the game under Proton to let UE4SS
  dump the `.usmap`. By default it runs under gamescope's headless
  backend with no visible window and no interactive desktop session required; with
  `--no-headless` it opens the game window on your current display for a few
  seconds.

UE4SS is downloaded by the Exporter's dependency step
(`python -m wrfdb_exporter --should-download-dependencies true`, in `apps/exporter`).

### Custom Proton (WRF-TLS build)

The game only launches far enough to dump the mapper with the patched Proton
build from [OwendB1/WRF-Compat-Tools](https://github.com/OwendB1/WRF-Compat-Tools).

```bash
git clone https://github.com/OwendB1/WRF-Compat-Tools.git
cd WRF-Compat-Tools
# Extract the custom Proton into a directory of your choice:
./Steam/setup.sh --target /path/to/proton
```

This produces `/path/to/proton/GE-Proton10-34-WRF-TLS`. For the Exporter,
set both paths in its `.env` (the command above takes them as arguments):

```bash
# Absolute path to the extracted custom Proton build
PROTON_PATH="/path/to/proton/GE-Proton10-34-WRF-TLS"
# A writable directory for the Wine prefix (created on first launch)
WINE_PREFIX="/path/to/wrf/prefix"
```

You do **not** need the Steam client for the mapper step — `umu-run` launches
`Shipping.exe` directly. The mapper sets the required Wine env internally
(`WINEDLLOVERRIDES=...;dwmapi=n,b`, `SteamDeck=1`).


## Troubleshooting

The UE4SS log is `UE4SS.log` in `<game-dir>/13_2017027/WRFrontiers/Binaries/Win64`.

**Mapper times out / no `.usmap` produced**
- `umu-run` not installed or not on `PATH` — verify with `umu-run --version`
- `PROTON_PATH` doesn't point at the extracted `GE-Proton10-34-WRF-TLS` dir
- No display/GPU available — the game must be able to open a window. Run from
  a graphical session, not a bare SSH shell.
- `STOP: not a mapping file as UE4SS writes it`, or another complaint about the mapping file's
  layout: UE4SS changed its format. Bring `src/wrfdb_mapper/usmap.py` up to date with UE4SS's
  `UE4SS/src/USMapGenerator/Generator.cpp`.
- UE4SS log shows `PS scan timed out` / `Failed to find FText::FText` — the
  game updated and the bundled AOB no longer matches; the
  `FText_Constructor.lua` signature in `src/wrfdb_mapper/ue4ss.py` needs
  re-deriving.
- UE4SS log shows `Engine version is not supported` — the pinned UE4SS
  release predates the game's engine version; raise the Exporter's `UE4SS_RELEASE`.

## Tests

`tools/ci/test_app.sh mapper` from the root. They use a stand-in for `umu-run`, never the game.
