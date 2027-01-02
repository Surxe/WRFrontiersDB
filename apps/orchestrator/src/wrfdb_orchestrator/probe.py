"""Steam patch probe: has a new War Robots: Frontiers patch shipped?

A "new patch" is defined as the public depot's manifest GID changing. We read it
with the Exporter's DepotDownloader in `-manifest-only` mode (manifest metadata
only, no game download, ~5s), logged in as the pipeline's Steam account:

    DepotDownloader -app 1491000 -depot 1491005 -username $STEAM_USERNAME
                    -remember-password -manifest-only -dir <tmp>
    -> <tmp>/manifest_1491005_<gid>.txt

The GID is the right comparison key: it is byte-identical to what the Exporter
caches in its manifest.txt.

Why not an anonymous PICS login: the probe used one (the `steam` 1.4.4 package)
until Steam started refusing it on 2026-12-15 (every TCP CM answers the anonymous
logon with ServiceUnavailable / TryAnotherCM; Steam's directory now offers only
websocket CMs, which that unmaintained package can't speak). DepotDownloader is
SteamKit-based (websockets) and the export already depends on it.

Credentials: STEAM_USERNAME, and STEAM_PASSWORD for when the saved login has expired.
DepotDownloader uses the login it saved for this same binary (the export's, or the
probe's own). Using it does not renew it, and when Steam rejects it, DepotDownloader
deletes it and stops; the next attempt then reads the password from stdin. Without the
password here, an expired login would stop the probe, and with it the export that could
renew the login (ADR-0022, G-0022-11). stdin is closed after the password, so a Steam
Guard prompt is a probe error, never a hang. When Steam refuses the password or asks for
Steam Guard, the probe does not send the password again for PASSWORD_HOLD_SECONDS:
it runs every 20 minutes, and repeated logins would get the account rate-limited.

This probe keeps its OWN state file (default: <repo>/data/update_probe_state.json).
`timeupdated` there is when the probe first saw the current GID (~release time,
given the poll interval); DepotDownloader's manifest date is when the build was
made, which can be days earlier, so it is recorded as `manifest_date` only.

On a detected patch the probe derives the version id (see src/wrfdb_orchestrator/versioning.py) and,
if --on-patch-cmd is given, hands off to it with {version} substituted (the home
box wires this to `systemctl start wrf-orchestrator@{version}`). The state advance
is GATED on that hand-off: state is only marked seen once the command exits 0, so a
failed hand-off is retried on the next poll rather than silently swallowed (mirrors
the News-Scraper's "only mark the week parsed once it's handed off"). With no
--on-patch-cmd the probe just logs + advances (the old detector-only behaviour).

Exit codes (the machine-readable signal alongside the log):
    0   clean check, no new patch. Also the first-run case: the current GID is
        recorded as the baseline and reported, so we never fire on first run.
    10  new patch detected (public manifest GID changed) and, if an --on-patch-cmd
        was given, handed off successfully. State is advanced.
    1   probe error (login failure, timeout, no manifest returned, ...) OR a
        failed hand-off. State is left UNTOUCHED and no update is committed, so the
        next run re-checks. "Probe failed" is deliberately never "patch detected".

A probe that keeps failing sends an email (probe_alert.py).

The systemd unit sets SuccessExitStatus=10 so a detected patch is not a "failed"
unit; only exit 1 (a real probe error) marks the unit failed.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

from loguru import logger

from wrfdb_orchestrator.paths import DEPOT_DOWNLOADER, STATE_DIR
from wrfdb_orchestrator.probe_alert import FailureLog
from wrfdb_orchestrator.versioning import derive_version

# --- War Robots: Frontiers on Steam -----------------------------------------
APP_ID = 1491000
DEPOT_ID = "1491005"

# --- Exit codes --------------------------------------------------------------
EXIT_NO_CHANGE = 0
EXIT_UPDATE = 10
EXIT_ERROR = 1

DEFAULT_STATE = STATE_DIR / "update_probe_state.json"


def registry_path(state_path: Path) -> Path:
    """The GID->version registry lives beside the state file (see src/wrfdb_orchestrator/versioning.py)."""
    return state_path.parent / "version_registry.json"


class ProbeError(RuntimeError):
    """A probe attempt failed in a way that must be treated as 'no change'."""


class LoginNeededError(ProbeError):
    """Only a person can end this: Steam refused the password or wants Steam Guard."""


def _configure_logging() -> None:
    """Single stderr sink, INFO by default. loguru auto-disables color off a TTY,
    so this stays clean in the systemd journal. Override with WRF_PROBE_LOG_LEVEL."""
    level = os.environ.get("WRF_PROBE_LOG_LEVEL", "INFO").upper()
    logger.remove()
    logger.add(
        sys.stderr,
        level=level,
        format="{time:YYYY-MM-DD HH:mm:ss} | {level: <7} | probe | {message}",
    )


# Steam logon ID for the probe's session. The export's DepotDownloader logs in as
# the same account with the default ID; a second logon with the same ID replaces
# (kicks) the first, so without its own ID a poll during patch-day export would
# kill the game download. Any fixed 32-bit value other than the default works.
PROBE_LOGIN_ID = 0x57524650  # "WRFP"

# How long the password is not sent again after a login with it failed.
PASSWORD_HOLD_SECONDS = 6 * 60 * 60

# manifest_<depot>_<gid>.txt line: "Manifest ID / date     : <gid> / 12/17/2026 15:35:43"
_MANIFEST_LINE = re.compile(r"Manifest ID / date\s*:\s*(\d+)\s*/\s*(\S+ \S+)")


def _manifest_date_epoch(text: str) -> int | None:
    """DepotDownloader's manifest date (build time, UTC, M/D/YYYY H:M:S) -> epoch."""
    try:
        dt = datetime.strptime(text, "%m/%d/%Y %H:%M:%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return None
    return int(dt.timestamp())


def password_hold_file(state_path: Path) -> Path:
    """Beside the state file; its modification time is when a login with the password failed."""
    return state_path.parent / "steam_password_hold"


def _password_held(hold_file: Path | None) -> bool:
    try:
        return hold_file is not None and time.time() - hold_file.stat().st_mtime < PASSWORD_HOLD_SECONDS
    except FileNotFoundError:
        return False


def _password_login_failed(output: str) -> bool:
    """Whether Steam refused the password or wants Steam Guard, from DepotDownloader's output (3.4.0).
    Not a failure to connect, before which no password was sent."""
    return "Enter account password" in output and (
        "Failed to authenticate with Steam" in output or "steam guard" in output.lower()
    )


def query_manifest(
    username: str,
    retries: int,
    delay: float,
    attempt_timeout: float,
    depot_downloader: Path = DEPOT_DOWNLOADER,
    *,
    password: str | None = None,
    hold_file: Path | None = None,
) -> dict:
    """Return {'gid', 'manifest_date'} for the public depot via DepotDownloader.

    Runs `-manifest-only` as the Steam account (`username`) with the saved login.
    `password` goes to stdin, which DepotDownloader reads only when it has no saved
    login; an attempt that finds the saved login expired fails, and the next one uses
    the password. If a login with the password fails, `hold_file` is written, no
    attempt follows, and later calls leave the password out for a while. Each
    attempt is bounded by `attempt_timeout` seconds. Raises ProbeError if every
    attempt fails or no manifest file comes back.

    `manifest_date` is when the build was MADE, not when it went public (a build
    can sit for days before release), so it is logged but not used for the version.
    """
    if not username:
        raise ProbeError("STEAM_USERNAME is not set")
    if not depot_downloader.exists():
        raise ProbeError(f"DepotDownloader not found at {depot_downloader} (install the Exporter's dependencies)")

    if password and _password_held(hold_file):
        logger.warning(
            "a login with the password failed less than {:g} h ago; not sending it", PASSWORD_HOLD_SECONDS / 3600
        )
        password = None

    last_err: str | None = None
    for attempt in range(1, retries + 1):
        with tempfile.TemporaryDirectory(prefix="wrf-probe-") as tmp:
            cmd = [
                str(depot_downloader),
                "-app",
                str(APP_ID),
                "-depot",
                DEPOT_ID,
                "-username",
                username,
                "-remember-password",
                "-loginid",
                str(PROBE_LOGIN_ID),
                "-manifest-only",
                "-dir",
                tmp,
            ]
            output = ""
            try:
                proc = subprocess.run(
                    cmd,
                    cwd=depot_downloader.parent,
                    input=f"{password}\n" if password else "",
                    capture_output=True,
                    text=True,
                    timeout=attempt_timeout,
                )
                output = proc.stdout + proc.stderr
                files = sorted(Path(tmp).glob(f"manifest_{DEPOT_ID}_*.txt"))
                if proc.returncode != 0 or not files:
                    tail = " | ".join(output.strip().splitlines()[-3:])
                    raise ProbeError(f"DepotDownloader exited {proc.returncode} with no manifest: {tail}")
                gid = files[0].stem.rsplit("_", 1)[-1]
                m = _MANIFEST_LINE.search(files[0].read_text(encoding="utf-8", errors="replace"))
                if not gid.isdigit() or (m and m.group(1) != gid):
                    raise ProbeError(f"unexpected manifest file {files[0].name}")
                if hold_file is not None:
                    hold_file.unlink(missing_ok=True)
                return {"gid": gid, "manifest_date": _manifest_date_epoch(m.group(2)) if m else None}
            except subprocess.TimeoutExpired as exc:
                # bytes, even with text=True
                output = b"".join(part for part in (exc.stdout, exc.stderr) if isinstance(part, bytes)).decode(
                    errors="replace"
                )
                last_err = f"attempt timed out after {attempt_timeout:g}s"
            except ProbeError as exc:
                last_err = str(exc)
            except OSError as exc:
                last_err = repr(exc)
        logger.warning("manifest query attempt {}/{} failed: {}", attempt, retries, last_err)
        if password and _password_login_failed(output):
            if hold_file is not None:
                hold_file.parent.mkdir(parents=True, exist_ok=True)
                hold_file.touch()
            raise LoginNeededError(
                "Steam refused the login with the password, or asks for Steam Guard. Log in once by hand: "
                f"see 'Steam login' in apps/exporter/README.md ({last_err})"
            )
        if attempt < retries:
            time.sleep(delay)

    raise ProbeError(last_err or "manifest query failed")


def load_state(path: Path) -> dict:
    """Read the probe's state file; return {} if it's absent or unreadable."""
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (json.JSONDecodeError, OSError) as exc:
        # A corrupt state file is treated as "no baseline" rather than an error:
        # the next run re-establishes it. Log loudly so it's visible.
        logger.warning("state file {} unreadable ({}); treating as no baseline", path, exc)
        return {}


def save_state(path: Path, gid: str, seen_at: int, manifest_date) -> None:
    """`timeupdated` = when the probe first saw `gid` (the publish-time stand-in the
    INDEX stage reads); `manifest_date` = the build time from the manifest."""
    path.parent.mkdir(parents=True, exist_ok=True)
    state = {
        "last_gid": gid,
        "timeupdated": seen_at,
        "manifest_date": manifest_date,
        "checked_at": int(time.time()),
    }
    path.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")


def epoch_to_utc_iso(ts) -> str | None:
    """Epoch seconds -> '2026-09-15T07:16:00Z', or None."""
    if ts is None:
        return None
    try:
        return datetime.fromtimestamp(int(ts), tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except (ValueError, OverflowError, OSError):
        return None


def emit(event: dict) -> None:
    """One machine-readable JSON line to stdout (loguru logs go to stderr)."""
    print(json.dumps(event, ensure_ascii=False), flush=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Steam patch probe for WRF (DepotDownloader manifest check).")
    parser.add_argument(
        "--state",
        type=Path,
        default=Path(os.environ.get("WRF_PROBE_STATE", DEFAULT_STATE)),
        help="path to the probe state file (default: <repo>/data/update_probe_state.json, or $WRF_PROBE_STATE)",
    )
    parser.add_argument(
        "--retries",
        type=int,
        default=int(os.environ.get("WRF_PROBE_RETRIES", 3)),
        help="manifest query attempts before giving up (default 3)",
    )
    parser.add_argument(
        "--retry-delay",
        type=float,
        default=float(os.environ.get("WRF_PROBE_RETRY_DELAY", 5)),
        help="seconds between retries (default 5)",
    )
    # Keep retries * attempt-timeout + (retries - 1) * retry-delay under the
    # unit's TimeoutStartSec (120s): 3 * 30 + 2 * 5 = 100s worst case.
    parser.add_argument(
        "--attempt-timeout",
        type=float,
        default=float(os.environ.get("WRF_PROBE_ATTEMPT_TIMEOUT", 30)),
        help="hard cap in seconds on each manifest query (default 30)",
    )
    parser.add_argument(
        "--on-patch-cmd",
        default=os.environ.get("WRF_PROBE_ON_PATCH_CMD"),
        help="command run on patch detection, with {version} "
        "substituted (split shell-style, run WITHOUT a shell). The "
        "state advance is gated on it: exit 0 -> state advances and "
        "the probe exits 10; non-zero -> state untouched and the "
        "probe exits 1 so the next poll retries. Omit to just detect "
        "+ advance (no hand-off).",
    )
    parser.add_argument(
        "--steam-username",
        default=os.environ.get("STEAM_USERNAME"),
        help="Steam account to log in as (default: $STEAM_USERNAME). Its password, for when the saved "
        "DepotDownloader login has expired, is read from $STEAM_PASSWORD only",
    )
    args = parser.parse_args(argv)

    _configure_logging()

    failures = FailureLog(args.state.parent / "update_probe_failures.json")
    exit_code = _check(args, failures)
    if exit_code != EXIT_ERROR:
        failures.worked()
    return exit_code


def _check(args: argparse.Namespace, failures: FailureLog) -> int:
    """One check. Returns the exit code; a failure is also recorded in `failures`."""
    try:
        current = query_manifest(
            args.steam_username,
            args.retries,
            args.retry_delay,
            args.attempt_timeout,
            password=os.environ.get("STEAM_PASSWORD"),  # no argument for it: a command line is public
            hold_file=password_hold_file(args.state),
        )
    except ProbeError as exc:
        logger.error("probe failed, treating as no change (state untouched): {}", exc)
        emit({"event": "probe-error", "error": str(exc)})
        failures.failed(str(exc), urgent=isinstance(exc, LoginNeededError))
        return EXIT_ERROR

    gid = current["gid"]
    manifest_date = current["manifest_date"]
    now = int(time.time())
    logger.info("manifest ok: gid={} built={}", gid, epoch_to_utc_iso(manifest_date))

    state = load_state(args.state)
    prev_gid = state.get("last_gid")

    if not prev_gid:
        save_state(args.state, gid, now, manifest_date)
        logger.info("baseline recorded (gid={}); no update signalled on first run", gid)
        emit({"event": "probe-baseline", "gid": gid})
        return EXIT_NO_CHANGE

    if gid == prev_gid:
        # Refresh checked_at so the state file doubles as a "last seen" heartbeat;
        # keep the first-seen time.
        save_state(args.state, gid, state.get("timeupdated") or now, manifest_date)
        logger.info("no change (gid unchanged: {})", gid)
        emit({"event": "no-change", "gid": gid})
        return EXIT_NO_CHANGE

    # New public manifest GID -> a patch shipped. The version id is the UTC day the
    # probe saw it (the release day, given the poll interval; the manifest's own
    # date is the BUILD day), keyed on the GID so a second patch the same day gets
    # a -N suffix and a retried hand-off reuses the same version.
    version = derive_version(now, gid, registry_path(args.state))
    logger.warning(
        "PATCH DETECTED: gid {} -> {} (built {}) -> version {}", prev_gid, gid, epoch_to_utc_iso(manifest_date), version
    )

    # Hand off to the pipeline, if wired. The state advance is GATED on this: we only
    # mark the GID seen once the hand-off succeeds, so a failed trigger is retried on
    # the next poll instead of being lost. The version assignment (registry, above) is
    # idempotent, so a retry reuses the same version.
    if args.on_patch_cmd:
        trig = [tok.replace("{version}", version) for tok in shlex.split(args.on_patch_cmd)]
        logger.info("handing off: {}", " ".join(trig))
        try:
            rc = subprocess.run(trig, check=False).returncode
        except OSError as exc:
            logger.error("hand-off failed to launch ({}); state untouched, will retry", exc)
            emit({"event": "trigger-error", "new_gid": gid, "version": version, "error": str(exc)})
            failures.failed(f"Patch {version} was found, but starting the pipeline failed: {exc}")
            return EXIT_ERROR
        if rc != 0:
            logger.error("hand-off exited {}; state untouched, will retry", rc)
            emit({"event": "trigger-error", "new_gid": gid, "version": version, "returncode": rc})
            failures.failed(f"Patch {version} was found, but the command that starts the pipeline exited {rc}")
            return EXIT_ERROR
        logger.info("hand-off launched ok")

    save_state(args.state, gid, now, manifest_date)
    emit(
        {
            "event": "patch-detected",
            "old_gid": prev_gid,
            "new_gid": gid,
            "manifest_date": manifest_date,
            "version": version,
        }
    )
    return EXIT_UPDATE


if __name__ == "__main__":
    raise SystemExit(main())
