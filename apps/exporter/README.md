# WRFrontiers-Exporter

A comprehensive data extraction pipeline for War Robots Frontiers that downloads game files, creates a mapping file, and exports game assets to JSON format.


## Overview

WRFrontiers-Exporter orchestrates a complete 4-step process to extract and convert War Robots Frontiers game data:

1. **Dependency Manager** - Downloads/updates all required dependencies
2. **Steam Download/Update** - Downloads/updates game files via DepotDownloader  
3. **Mapper Generation** - Creates the `.usmap` mapping file by launching the game
4. **Export** - WRFrontiersDB-CUE4Parse exports the game assets, meshes and maps

### Platform support

The Exporter runs on **Linux** only. War Robots Frontiers is a Windows game, so step 3
launches it under Proton, which needs a one-time [Linux setup](#linux-setup).


## Process Details

### 1. Dependency Manager
- Runs `dependency_manager.py` to download latest release of all dependencies if outdated/missing
- Downloads WRFrontiersDB-CUE4Parse and DepotDownloader from their GitHub releases
- Automatically checks versions and updates only when necessary

### 2. Steam Download/Update  
- Runs `run_depot_downloader` to download/update the latest War Robots Frontiers game version from Steam
- Download is saved at `STEAM_GAME_DOWNLOAD_DIR`
- Supports downloading specific manifest versions or latest version
- Logs in with the saved Steam login, or with the password (see [Steam login](#steam-login))
- Manifest id (if downloaded latest via `MANIFEST_ID`=`latest`) is saved to `STEAM_GAME_DOWNLOAD_DIR`/manifest.txt

#### Steam login
DepotDownloader saves its login after the first one, and uses it while Steam accepts it. When there
is none, or Steam rejects it, the Exporter writes `STEAM_PASSWORD` to DepotDownloader's standard
input. The password is never on a command line or in a log.

If Steam asks for Steam Guard (a code, or an approval in the phone app), the run stops and says so.
Then log in once by hand, as the user that runs the Exporter and with the same DepotDownloader,
since the saved login belongs to that user and that path. It asks for the password and the code:

```bash
apps/exporter/src/steam/DepotDownloader/DepotDownloader -app 1491000 -depot 1491005 \
  -username <username> -remember-password -manifest-only -dir "$(mktemp -d)"
```

The saved login is as secret as the password. It is `account.config`, somewhere under
`~/.local/share/IsolatedStorage/`.

### 3. Mapper Generation
Runs [`apps/mapper`](../mapper/README.md): it launches WRF's `Shipping.exe` from the downloaded
game files (without being logged in to Steam) under a custom Proton build, long enough for UE4SS
to write the `.usmap` mapping file to `OUTPUT_MAPPER_FILE`. An existing file is kept, unless
`FORCE_GET_MAPPER` is set.

### 4. Export
- Runs [WRFrontiersDB-CUE4Parse](https://github.com/Surxe/WRFrontiersDB-CUE4Parse) with the
  mapper file and the steam download
- One run exports the assets (JSON, UI icons as PNG, localization), the meshes (`.uemodel`), the
  released maps (into `OUTPUT_DATA_DIR/map-export/`) and the game's `.ini` config
- Blueprint functions keep their Kismet bytecode (`ScriptBytecode` in the JSON), and each Blueprint
  class is decompiled to pseudo C++ under `OUTPUT_DATA_DIR/blueprint-decompiled/`. This needs
  WRFrontiersDB-CUE4Parse v2.1.0 or later
- Saves everything in `OUTPUT_DATA_DIR`
- Runs under a memory cap (`BATCH_EXPORT_MEMORY_MAX`); the tool sizes its workers from it
- The cap is a systemd user scope by default; in a container, which has no user
  session bus, set `BATCH_EXPORT_MEMORY_SCOPE=none` and let the container's limit be the hard cap
- Fails the step on any export failure. Exit 1: some files failed (the tool's summary lists
  them). Exit 3, or a kill: out of memory, so raise the cap
- The release is self-contained: it ships its native libraries next to the executable
  (Oodle, Detex, libSkiaSharp), so no environment setup is needed


## Installation

The mapper step (3) also needs the one-time [Linux setup](#linux-setup) below.

1. Clone the repository:
```bash
git clone https://github.com/Surxe/WRFrontiersDB.git
cd WRFrontiersDB/apps/exporter
```

2. Create the virtual environment (needs [uv](https://docs.astral.sh/uv/)):
```bash
../../tools/setup.sh exporter
source .venv/bin/activate
```

3. Copy and configure the environment file:
```bash
cp .env.example .env
# Edit .env with your specific paths and Steam credentials.
# For the mapper step, also set WINE_PREFIX and PROTON_PATH (see Linux setup).
```

4. Run the exporter:
```bash
python -m wrfdb_exporter --help
```

On the first real run, enable the dependency step so the tools are downloaded:
```bash
python -m wrfdb_exporter --should-download-dependencies true
```


## Linux setup

The mapper step (3) needs umu-launcher, gamescope, a GPU and a custom Proton build: see
[`apps/mapper`](../mapper/README.md#linux-setup). Set `WINE_PREFIX` and `PROTON_PATH` in `.env` to
match. UE4SS, which it also needs, is downloaded by the dependency step, at the
release `UE4SS_RELEASE` names.


## Options

### Command Line Argument Usage

For each option, the command line argument may be used at runtime instead of providing it in the `.env`.

```bash
python -m wrfdb_exporter                       # Run all steps with default/env values
python -m wrfdb_exporter --log-level INFO      # Run all steps with default/env values, except with LOG_LEVEL INFO
```

### Parameters

Copy `.env.example` to `.env` and configure the following parameters, unless they will be provided as arguments at runtime:

<!-- BEGIN_GENERATED_OPTIONS -->
#### Logging

* **LOG_LEVEL** - Logging level. Must be one of: DEBUG, INFO, WARNING, ERROR, CRITICAL.
  - Default: `"DEBUG"`
  - Command line: `--log-level`


#### Dependencies

* **SHOULD_DOWNLOAD_DEPENDENCIES** - Whether to download dependencies.
  - Default: `"false"`
  - Command line: `--should-download-dependencies`

* **FORCE_DOWNLOAD_DEPENDENCIES** - Re-download dependencies even if they are already present.
  - Default: `"false"`
  - Command line: `--force-download-dependencies`
  - Depends on: `SHOULD_DOWNLOAD_DEPENDENCIES`

* **BATCH_EXPORT_RELEASE** - WRFrontiersDB-CUE4Parse release tag to install. If 'latest', the latest stable release is used (pre-releases skipped). Set to a specific tag (e.g. 'v2.0.0-test.1') to pin a version; roll back by setting this to 'latest' again and re-running with dependency download enabled.
  - Example: `"v2.0.0-test.1"`
  - Default: `"latest"`
  - Command line: `--batch-export-release`
  - Depends on: `SHOULD_DOWNLOAD_DEPENDENCIES`
  - [Releases](https://github.com/Surxe/WRFrontiersDB-CUE4Parse/releases)

* **UE4SS_RELEASE** - RE-UE4SS release tag to install, for the mapper. Pinned, so that the mapping file changes only with the game or with this option. Avoid 'experimental-latest': its files are replaced under the same tag, so a newer build is only fetched with FORCE_DOWNLOAD_DEPENDENCIES.
  - Default: `"v4.0.0"`
  - Command line: `--ue4ss-release`
  - Depends on: `SHOULD_DOWNLOAD_DEPENDENCIES`
  - [Releases](https://github.com/UE4SS-RE/RE-UE4SS/releases)


#### Steam Download

* **SHOULD_DOWNLOAD_STEAM_GAME** - Whether to download Steam game files.
  - Default: `"false"`
  - Command line: `--should-download-steam-game`

* **FORCE_STEAM_DOWNLOAD** - Re-download/update Steam game files even if they are already present.
  - Default: `"false"`
  - Command line: `--force-steam-download`
  - Depends on: `SHOULD_DOWNLOAD_STEAM_GAME`

* **MANIFEST_ID** - Steam manifest ID to download. If 'latest', the latest manifest ID will be used.
  - Default: `"latest"`
  - Command line: `--manifest-id`
  - Depends on: `SHOULD_DOWNLOAD_STEAM_GAME`
  - [SteamDB](https://steamdb.info/app/1491000/depot/1491005/manifests/)

* **STEAM_USERNAME** - Steam username for authentication. Required to download; checked when that starts, because a run that finds the game already downloaded does not need it.
  - Example: `"example_user"`
  - Default: None
  - Command line: `--steam-username`

* **STEAM_PASSWORD** - Steam password. Used when there is no saved login or Steam rejects it, so an unattended run needs it. Set it in the environment or .env: an argument is visible to every user of the machine.
  - Example: `"example_password"`
  - Default: `""` (empty)
  - Command line: `--steam-password`
  - Depends on: `SHOULD_DOWNLOAD_STEAM_GAME`

* **STEAM_GAME_DOWNLOAD_DIR** - Path to the local Steam game installation directory.
  - Example: `"/srv/dev/wrf/data/SteamDownload"`
  - Default: None - required when SHOULD_DOWNLOAD_STEAM_GAME is True
  - Command line: `--steam-game-download-dir`
  - Depends on: `SHOULD_DOWNLOAD_STEAM_GAME`


#### Mapping

* **SHOULD_GET_MAPPER** - Whether to get the mapping file, by launching the game with UE4SS.
  - Default: `"false"`
  - Command line: `--should-get-mapper`

* **FORCE_GET_MAPPER** - Re-generate the mapping file even if it already exists.
  - Default: `"false"`
  - Command line: `--force-get-mapper`
  - Depends on: `SHOULD_GET_MAPPER`

* **OUTPUT_MAPPER_FILE** - Path to save the generated mapping file (.usmap) at. Should end in .usmap
  - Example: `"/srv/dev/wrf/data/Mappings/2025-09-30.usmap"`
  - Default: None - required when SHOULD_GET_MAPPER or SHOULD_BATCH_EXPORT is True
  - Command line: `--output-mapper-file`
  - Depends on: `SHOULD_GET_MAPPER`, `SHOULD_BATCH_EXPORT`

* **WINE_PREFIX** - Path to the Wine prefix directory (WINEPREFIX). Required to create a mapping file; checked when that starts, because a run that finds its mapping file does not need it.
  - Example: `"/srv/dev/wrf/prefix"`
  - Default: None
  - Command line: `--wine-prefix`

* **PROTON_PATH** - Path to the Proton installation directory (PROTONPATH). Must be the WRF-TLS custom build. Required to create a mapping file; checked when that starts, because a run that finds its mapping file does not need it.
  - Example: `"/srv/dev/wrf/proton/GE-Proton10-34-WRF-TLS"`
  - Default: None
  - Command line: `--proton-path`

* **HEADLESS** - Launch the game under gamescope's headless backend ('gamescope --backend headless') during the mapper step so no window appears on screen and no interactive desktop session is required. The GPU still renders offscreen; only the visible window is suppressed. Requires the 'gamescope' package. Set to false to launch on the current DISPLAY (useful for debugging the launch visually).
  - Default: `"true"`
  - Command line: `--headless`


#### Batch Export

* **SHOULD_BATCH_EXPORT** - Whether to run the WRFrontiersDB-CUE4Parse export (assets, meshes, maps).
  - Default: `"false"`
  - Command line: `--should-batch-export`

* **FORCE_EXPORT** - Re-run the export even if the output directory is not empty.
  - Default: `"false"`
  - Command line: `--force-export`
  - Depends on: `SHOULD_BATCH_EXPORT`

* **OUTPUT_DATA_DIR** - Path to save the exported assets to.
  - Example: `"/srv/dev/wrf/data/ExportedData"`
  - Default: None - required when SHOULD_BATCH_EXPORT is True
  - Command line: `--output-data-dir`
  - Depends on: `SHOULD_BATCH_EXPORT`

* **BATCH_EXPORT_MEMORY_MAX** - Memory cap for the export, as a systemd size (e.g. 1536M, 2G). The export sizes its workers from it. It runs in a systemd user scope with MemoryMax set and no swap (see BATCH_EXPORT_MEMORY_SCOPE); without one, the .NET GC heap limit is set to three quarters of it. Exit 3 or a kill means the cap is too small.
  - Example: `"2G"`
  - Default: `"1536M"`
  - Command line: `--batch-export-memory-max`
  - Depends on: `SHOULD_BATCH_EXPORT`

* **BATCH_EXPORT_MEMORY_SCOPE** - How BATCH_EXPORT_MEMORY_MAX is enforced. 'systemd': run the export in a systemd user scope (systemd-run --user --scope) with MemoryMax set and no swap; fails at start if systemd-run is not available. 'none': no scope, only the .NET GC heap limit (three quarters of the cap); use it in a container, which has no user session bus, and let the container's own memory limit be the hard cap. 'auto': 'systemd' when systemd-run is on the PATH, otherwise 'none'.
  - Default: `"auto"`
  - Command line: `--batch-export-memory-scope`
  - Depends on: `SHOULD_BATCH_EXPORT`


<!-- END_GENERATED_OPTIONS -->
### Miscellaneous Option Behavior

* An option's value is determined by the following priority, in descending order
  * Argument
  * Option
  * Default
* If all options prefixed with `SHOULD_` are defaulted to `False`, they are instead all defaulted to `True` for ease of use
* Options are only required if their section's root `SHOULD_` option is `True`


## Requirements

- Linux
- Python 3.13
- Steam account credentials
- umu-launcher and the WRF-TLS custom Proton build (see [Linux setup](#linux-setup))
- gamescope, for the default headless mapper launch (see [Linux setup](#linux-setup))
- A working GPU (with `HEADLESS` the mapper runs offscreen with no window; with
  `HEADLESS=false` it briefly opens the game on your current display)


## Troubleshooting

### Common Issues

1. **Steam Authentication Fails**
   - Verify your Steam username and password are correct
   - If the run stopped because Steam asks for Steam Guard, log in once by hand (see [Steam login](#steam-login))
   - Ensure DepotDownloader has the latest version

2. **Path Not Found Errors**
   - Verify all directory paths exist and are accessible
   - Ensure parent directories exist for output paths

3. **Permission Errors**
   - Check that output directories are writable

### Mapper and Export Issues

For mapper problems, see [`apps/mapper`](../mapper/README.md#troubleshooting).

1. **"Required native library is missing" at export start**
   - The install is incomplete: re-run with
     `--should-download-dependencies true --force-download-dependencies true`

2. **The export exits 3, or is killed**
   - It ran out of memory under `BATCH_EXPORT_MEMORY_MAX`. Raise it.


## Contributing

* After making changes to `src/wrfdb_exporter/options_schema.py`, rerun `build/docs.py` to rebuild the `.env.example` and `README.md`
* Follow the standards in the root `AGENTS.md`. Only here:
  * Modules that wrap an installed tool are prefixed with `run_` (`run_depot_downloader.py`)
  * An installed tool's folder is named after the tool (`DepotDownloader/`)
  * A child process's output is logged as `[process: {name}] {message}`


## Disclaimer

This tool is for educational and research purposes. Ensure you comply with the terms of service of War Robots Frontiers and Steam when using this software.
