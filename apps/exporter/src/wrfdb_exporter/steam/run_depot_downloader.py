import os
import shutil
from pathlib import Path
from loguru import logger
from typing import Optional

from wrfdb_exporter.paths import DEPOT_DOWNLOADER_DIR
from wrfdb_exporter.utils import ProcessExitError, run_process

APP_ID = "1491000"  # war robots: frontier's app_id
DEPOT_ID = "1491005"  # the big depot


class SteamLoginError(Exception):
    """DepotDownloader could not log in to Steam, and trying again by itself will not help."""


class _LoginWatch:
    """Reads in DepotDownloader's output (3.4.0) how the login went."""

    def __init__(self, has_password: bool) -> None:
        self.has_password = has_password
        self.saved_login_rejected = False
        self.guard_asked = False
        self.password_missing = False

    def must_stop(self, line: str) -> bool:
        if "Access token was rejected" in line:
            self.saved_login_rejected = True
        # Stop at once: it may wait for an approval in the phone app, or ask again and again
        if "steam guard" in line.lower():
            self.guard_asked = True
        if not self.has_password and line.startswith("Enter account password"):
            self.password_missing = True
        return self.guard_asked or self.password_missing


class DepotDownloader:
    def __init__(self, wrf_dir: str, steam_username: str | None, steam_password: str | None, force: bool) -> None:
        self.depot_downloader_cmd_path = str(DEPOT_DOWNLOADER_DIR / "DepotDownloader")
        if not os.path.exists(self.depot_downloader_cmd_path):
            raise Exception("Is DepotDownloader installed? Run dependency_manager.py")

        self.app_id = APP_ID
        self.depot_id = DEPOT_ID

        self.steam_username = steam_username
        self.steam_password = steam_password
        self.wrf_dir = wrf_dir
        self.manifest_path = os.path.join(self.wrf_dir, "manifest.txt")
        self.force = force

    def run(self, manifest_id: str) -> bool:
        # no input manifest id downloads the latest version
        if manifest_id == "latest":
            latest = self._get_latest_manifest_id()
            if latest is None:
                raise Exception("DepotDownloader wrote no manifest file, so the latest manifest id is unknown")
            manifest_id = latest
            logger.debug(f"DepotDownloader retrieved latest manifest id of: {manifest_id}")

        # Check if the manifest is already downloaded
        downloaded_manifest_id = self._read_downloaded_manifest_id()
        if downloaded_manifest_id == manifest_id and not self.force:
            logger.info(f"Already downloaded manifest {manifest_id}")
            return True

        # Before the marker goes: without a login not one file of the game is touched
        if not self.steam_username:
            raise SteamLoginError("STEAM_USERNAME is required to download from Steam")

        # It patches the files in place: stopped halfway, they are of neither version
        Path(self.manifest_path).unlink(missing_ok=True)
        self._download(manifest_id)
        self._write_downloaded_manifest_id(manifest_id)

        return True

    def _run_logged_in(self, options: list[str], name: str) -> None:
        """Runs DepotDownloader with the saved login, or with the password if there is none.

        The password goes through standard input: a command line is readable by every user of
        the machine. DepotDownloader reads it only when it has no saved login. When Steam
        rejects the saved login, DepotDownloader deletes it and stops, so a second run asks
        for the password (ADR-0022, G-0022-2).

        Raises:
            SteamLoginError: If a person has to act: Steam Guard, or no password.
            ProcessExitError: If it failed in another way.
        """
        if not self.steam_username:
            raise SteamLoginError("STEAM_USERNAME is required to download from Steam")
        command = [*options, "-username", self.steam_username, "-remember-password"]

        for is_retry in (False, True):
            watch = _LoginWatch(has_password=bool(self.steam_password))
            try:
                run_process(command, name=name, stdin_line=self.steam_password or "", stop_on=watch.must_stop)
                return
            except ProcessExitError:
                if watch.guard_asked:
                    raise SteamLoginError(
                        "Steam asks for Steam Guard, which cannot be automated. Log in once by hand: "
                        "see 'Steam login' in apps/exporter/README.md"
                    ) from None
                if watch.password_missing:
                    raise SteamLoginError(
                        "There is no saved Steam login (or it expired), and STEAM_PASSWORD is not set"
                    ) from None
                if not watch.saved_login_rejected or is_retry:
                    raise
                logger.warning("Steam rejected the saved login; logging in with the password")

    def _download(self, manifest_id: str) -> None:
        logger.debug(f"Downloading game with manifest id {manifest_id}")

        subprocess_options = [
            os.path.join(self.depot_downloader_cmd_path),
            "-app",
            self.app_id,
            "-depot",
            self.depot_id,
            "-manifest",
            manifest_id,
            "-dir",
            self.wrf_dir,
        ]
        self._run_logged_in(subprocess_options, name="download-game-files")

        # TODO, verify files are downloaded

    def _read_downloaded_manifest_id(self) -> Optional[str]:
        if not os.path.exists(self.manifest_path):
            return None

        with open(self.manifest_path, "r") as f:
            manifest_id = f.read().strip()
        return manifest_id

    def _get_latest_manifest_id(self) -> Optional[str]:
        # create temporary folder to store manifest file
        temp_dir = os.path.join(self.wrf_dir, "temp")

        subprocess_options = [
            os.path.join(self.depot_downloader_cmd_path),
            "-app",
            self.app_id,
            "-depot",
            self.depot_id,
            "-dir",
            temp_dir,
            "-manifest-only",
            "-validate",
        ]
        self._run_logged_in(subprocess_options, name="get-latest-manifest-id")

        manifest_id = None
        for filename in os.listdir(temp_dir):
            if filename.startswith("manifest"):
                # manifest formatted as manifest_<depot_id>_<manifest_id>.txt
                manifest_id = filename.replace("manifest_", "").replace(".txt", "").split("_")[-1]

        shutil.rmtree(temp_dir)
        return manifest_id

    def _write_downloaded_manifest_id(self, manifest_id: str) -> None:
        logger.debug("Writing manifest id", manifest_id, "to", self.manifest_path)
        with open(self.manifest_path, "w") as f:
            f.write(manifest_id)
