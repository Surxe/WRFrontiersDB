"""
The .usmap mapper: launches Shipping.exe under umu-run + the
WRF-TLS custom Proton, waits for UE4SS to dump Mappings/*.usmap, then
terminates the game process.

UE4SS loads automatically via the dwmapi.dll proxy (deployed by
ue4ss.deploy()).  Its USMapAutoStart Lua mod calls
GenerateMappings() after game-state init and then calls os.exit(0),
which collapses the Wine process tree so umu-run exits cleanly.

If umu-run does NOT exit on its own (e.g. the Lua mod doesn't reach
os.exit), we kill the subprocess ourselves once the .usmap file appears
or the timeout expires.
"""

import os
import signal
import shutil
import subprocess
import time
from pathlib import Path
from typing import Optional

from loguru import logger

from wrfdb_mapper.ue4ss import deploy as deploy_ue4ss, get_mappings_dir
from wrfdb_mapper.usmap import canonical, is_complete

# Relative path from the game's folder to Win64 directory
_WIN64_REL = os.path.join("13_2017027", "WRFrontiers", "Binaries", "Win64")

# How often (seconds) to check for the .usmap output file
_POLL_INTERVAL = 2.0

# Maximum seconds to wait for the dump before giving up
_DUMP_TIMEOUT = 120

# Offscreen render resolution for gamescope's headless backend. The game never
# presents a real frame to a monitor, so the exact size is unimportant — it only
# sizes the offscreen surface the swapchain targets. Kept small to save VRAM.
_GAMESCOPE_W = 1280
_GAMESCOPE_H = 720


def _build_launch_cmd(shipping_exe: Path, headless: bool) -> list:
    """
    Build the launch command for the game.

    Headless wraps ``umu-run`` in gamescope's headless backend
    (``gamescope --backend headless``): gamescope creates an offscreen Vulkan
    swapchain that the NVIDIA driver renders into and exposes a nested display to
    the child, so no window reaches the real desktop and no interactive session is
    required. (Xvfb does not work here — the NVIDIA proprietary driver cannot
    present into its software framebuffer.)

    Raises:
        FileNotFoundError: If HEADLESS is requested but gamescope is not installed.
    """
    umu = ["umu-run", str(shipping_exe)]
    if not headless:
        return umu

    if shutil.which("gamescope") is None:
        raise FileNotFoundError(
            "gamescope is not installed but HEADLESS is enabled. Install it with "
            "'sudo apt-get -t trixie-backports install gamescope', or set "
            "HEADLESS=false to launch on the current DISPLAY."
        )

    return [
        "gamescope",
        "--backend",
        "headless",
        "-W",
        str(_GAMESCOPE_W),
        "-H",
        str(_GAMESCOPE_H),
        "-r",
        "60",
        "--",
        *umu,
    ]


def _find_usmap(mappings_dir: Path) -> Optional[Path]:
    """Return the first .usmap file found in mappings_dir, or None."""
    if not mappings_dir.is_dir():
        return None
    files = list(mappings_dir.glob("*.usmap"))
    return files[0] if files else None


def _build_env(wine_prefix: Path, proton_dir: Path) -> dict:
    """Build the env-var dict for the launch.

    When headless, gamescope injects its own nested display into the child game,
    so DISPLAY is left as-is (gamescope reads the ambient one to start its
    headless backend). When not headless, the game inherits the ambient DISPLAY.
    """
    env = os.environ.copy()
    env["WINEPREFIX"] = str(wine_prefix)
    env["GAMEID"] = "0"
    env["PROTONPATH"] = str(proton_dir)
    # Suppress the GCLay/D3D12 crash path (same as routeA-launch.sh).
    # dwmapi=n,b forces Wine to load our dwmapi.dll proxy (which loads UE4SS)
    # instead of Wine's own built-in dwmapi — without this Wine ignores the file.
    env["WINEDLLOVERRIDES"] = "GCLay.dll=d;GCLay64.dll=d;dwmapi=n,b"
    # Signal the Steam Deck hardware path so the game picks ACH 118 routing
    env["SteamDeck"] = "1"
    return env


def make_mapping_file(
    *,
    game_dir: Path,
    output_file: Path,
    ue4ss_dir: Path,
    wine_prefix: Path,
    proton_dir: Path,
    log_file: Path,
    headless: bool = True,
) -> Path:
    """
    Launch the game with UE4SS and write its mapping file to output_file, replacing any.

    Steps:
    1. Validate game directory exists.
    2. Deploy UE4SS (idempotent).
    3. Clear any previous dump so we detect a fresh one.
    4. Launch Shipping.exe under umu-run.
    5. Poll for *.usmap until it appears or timeout.
    6. Kill umu-run (if still alive).
    7. Write the mappings to output_file, sorted, so that the same game gives the same bytes.

    Args:
        game_dir: The game, as DepotDownloader leaves it. UE4SS is deployed into it.
        output_file: Where to write the .usmap.
        ue4ss_dir: The staged UE4SS files.
        wine_prefix: WINEPREFIX.
        proton_dir: PROTONPATH, the WRF-TLS custom build.
        log_file: Gets the launcher's output.
        headless: Launch under gamescope's headless backend (no window).

    Returns:
        Path: output_file.

    Raises:
        FileNotFoundError: If Shipping.exe or Win64 dir not found.
        TimeoutError: If the .usmap does not appear within _DUMP_TIMEOUT seconds.
        RuntimeError: On any other unrecoverable failure, a dump cut short included.
    """
    win64_dir = game_dir / _WIN64_REL
    shipping_exe = win64_dir / "WRFrontiers-Win64-Shipping.exe"

    if not shipping_exe.exists():
        raise FileNotFoundError(f"Shipping.exe not found at: {shipping_exe}\nIs the game downloaded to {game_dir}?")

    # 1. Deploy UE4SS (copies DLLs + Lua mod, idempotent)
    logger.info("Deploying UE4SS into Win64 directory...")
    deploy_ue4ss(win64_dir, ue4ss_dir)

    mappings_dir = get_mappings_dir(win64_dir)

    # 2. Clear previous dump output so we don't mistake a stale file for success.
    # NOTE: mappings_dir is the Win64 dir itself (UE4SS writes .usmap there),
    # so only delete stale *.usmap files — never the whole directory.
    for stale in mappings_dir.glob("*.usmap"):
        logger.info(f"Removing stale usmap: {stale.name}")
        stale.unlink()

    # 3. Build the launch command. When headless, this wraps umu-run in
    # gamescope's headless backend so no window reaches the real desktop.
    cmd = _build_launch_cmd(shipping_exe, headless)
    if headless:
        logger.info("HEADLESS enabled — launching under gamescope --backend headless.")
    else:
        logger.info("HEADLESS disabled — launching on the current DISPLAY.")

    umu_log = None
    try:
        # 4. Launch the game.
        # Tee the launcher's stdout/stderr to a log file rather than an un-drained
        # PIPE: the PIPE is never read during the poll loop, so a chatty game
        # could fill the ~64KB buffer and deadlock, and its output (gamescope/
        # Proton/Wine/vkd3d/Vulkan errors) is exactly what we need when the dump
        # fails.
        env = _build_env(wine_prefix, proton_dir)
        log_file.parent.mkdir(parents=True, exist_ok=True)
        umu_log = open(log_file, "w")

        logger.info(f"Launching game: {' '.join(cmd)}")
        logger.info(f"  launcher output -> {log_file}")
        logger.debug(f"  DISPLAY={env.get('DISPLAY', '(inherited/unset)')}")
        logger.debug(f"  WINEPREFIX={env['WINEPREFIX']}")
        logger.debug(f"  PROTONPATH={env['PROTONPATH']}")

        proc = subprocess.Popen(
            cmd,
            env=env,
            stdout=umu_log,
            stderr=subprocess.STDOUT,
        )
        logger.info(f"launcher PID: {proc.pid}")

        # 5. Poll for .usmap
        usmap_path: Optional[Path] = None
        deadline = time.monotonic() + _DUMP_TIMEOUT
        logger.info(f"Waiting up to {_DUMP_TIMEOUT}s for UE4SS USMAP dump in {mappings_dir}...")

        while time.monotonic() < deadline:
            # Check if the process already exited (os.exit(0) from the Lua mod)
            ret = proc.poll()
            if ret is not None:
                logger.info(f"umu-run exited with code {ret} — checking for dump output...")
                break

            usmap_path = _find_usmap(mappings_dir)
            if usmap_path and is_complete(usmap_path):
                logger.info(f"USMAP dump detected: {usmap_path}")
                break

            time.sleep(_POLL_INTERVAL)
        else:
            # Timeout: kill and raise
            _terminate_proc(proc)
            raise TimeoutError(
                f"USMAP dump did not appear in {mappings_dir} within {_DUMP_TIMEOUT}s. "
                "Check routeA.log or umu-run output. "
                "Possible causes: UE4SS failed to load, GenerateMappings() not called, "
                "or engine init took longer than expected."
            )

        # Process already exited — do a final scan in case file appeared just before exit
        if usmap_path is None:
            usmap_path = _find_usmap(mappings_dir)

        # Make sure the process is gone even if we broke on ret != None before the file appeared
        _terminate_proc(proc)

        if usmap_path is None:
            raise RuntimeError(
                f"umu-run exited but no .usmap file found in {mappings_dir}. "
                "UE4SS may have loaded but GenerateMappings() may not have completed. "
                "Check umu-run output above."
            )

        # 6. Write it in an order of its own, as UE4SS's order changes from launch to launch
        mappings = canonical(usmap_path.read_bytes())
        output_file.parent.mkdir(parents=True, exist_ok=True)
        output_file.write_bytes(mappings)
        logger.success(f"USMAP written to: {output_file}")

        return output_file
    finally:
        # Flush/close the launcher log handle. The launch process itself
        # (gamescope, which owns the umu-run/Wine child tree) is terminated on
        # the success, timeout, and error paths above via _terminate_proc(proc).
        if umu_log is not None:
            umu_log.close()


def _terminate_proc(proc: subprocess.Popen) -> None:
    """Terminate umu-run (and its Wine child tree) gracefully then forcefully."""
    if proc.poll() is not None:
        return  # already dead

    logger.info(f"Terminating umu-run (PID {proc.pid})...")
    try:
        # SIGTERM first — lets umu-run clean up the Wine session
        os.kill(proc.pid, signal.SIGTERM)
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            logger.warning("umu-run did not exit after SIGTERM; sending SIGKILL")
            proc.kill()
            proc.wait(timeout=5)
    except ProcessLookupError:
        pass  # already gone
    logger.debug("umu-run terminated.")
