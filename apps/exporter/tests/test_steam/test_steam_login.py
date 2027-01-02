"""The Steam login, against a stand-in for DepotDownloader: no real login is made."""

import json
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from loguru import logger

from wrfdb_exporter.steam import run_depot_downloader
from wrfdb_exporter.steam.run_depot_downloader import DepotDownloader, SteamLoginError
from wrfdb_exporter.utils import ProcessExitError

PASSWORD = "pass !@#$% word"

# Logs in as DepotDownloader 3.4.0's source does (Program.cs, Steam3Session.cs,
# ConsoleAuthenticator.cs). `login` is the saved login: "valid", "expired", or no file.
STAND_IN = f"""#!{sys.executable}
import json, sys, time
from pathlib import Path

here = Path(__file__).parent
login, guard = here / "login", here / "guard"
with open(here / "calls.jsonl", "a") as calls:
    calls.write(json.dumps(sys.argv[1:]) + "\\n")

def fail(message):
    print(message, "Error: InitializeSteam failed", sep="\\n")
    sys.exit(1)

if login.exists():
    if login.read_text() == "expired":
        login.unlink()
        fail("Access token was rejected (Expired).")
else:
    password = "\\n"
    while password == "\\n":
        print('Enter account password for "user": ', end="", flush=True)
        password = sys.stdin.readline()
        print(flush=True)
    if password != {PASSWORD!r} + "\\n":
        fail("Failed to authenticate with Steam: InvalidPassword")
    if guard.exists() and guard.read_text() == "app":
        print("STEAM GUARD! Use the Steam Mobile App to confirm your sign in...", file=sys.stderr, flush=True)
        time.sleep(60)
    if guard.exists():
        print("STEAM GUARD! Please enter your 2-factor auth code from your authenticator app: ", end="", flush=True)
        assert sys.stdin.readline() == "", "the code prompt got input"
        fail("Failed to authenticate with Steam: No code was provided by the authenticator.")
    login.write_text("valid")

if (here / "broken").exists():
    fail("Download failed")
if "-manifest-only" in sys.argv:
    out = Path(sys.argv[sys.argv.index("-dir") + 1])
    out.mkdir(parents=True, exist_ok=True)
    (out / "manifest_1491005_987.txt").touch()
"""


class TestSteamLogin(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tool_dir = Path(tmp.name) / "tool"
        self.game_dir = Path(tmp.name) / "game"
        self.tool_dir.mkdir()
        self.game_dir.mkdir()
        cmd = self.tool_dir / "DepotDownloader"
        cmd.write_text(STAND_IN)
        cmd.chmod(0o755)

        patcher = patch.object(run_depot_downloader, "DEPOT_DOWNLOADER_DIR", self.tool_dir)
        patcher.start()
        self.addCleanup(patcher.stop)

        self.log: list[str] = []
        sink = logger.add(self.log.append, level="TRACE")
        self.addCleanup(logger.remove, sink)

    def tearDown(self):
        """Whatever happened, the password was on no command line and in no log."""
        self.assertNotIn(PASSWORD, "".join(self.log))
        for call in self.calls():
            self.assertNotIn(PASSWORD, call)
            self.assertNotIn("-password", call)

    def calls(self) -> list[list[str]]:
        calls_file = self.tool_dir / "calls.jsonl"
        return [json.loads(line) for line in calls_file.read_text().splitlines()] if calls_file.exists() else []

    def download(
        self, manifest_id: str = "123", username: str | None = "user", password: str | None = PASSWORD
    ) -> None:
        DepotDownloader(str(self.game_dir), username, password, force=False).run(manifest_id)

    def saved_login(self) -> str | None:
        login_file = self.tool_dir / "login"
        return login_file.read_text() if login_file.exists() else None

    def test_valid_saved_login_needs_no_password(self):
        (self.tool_dir / "login").write_text("valid")
        self.download(password=None)
        self.assertEqual(len(self.calls()), 1)

    def test_no_saved_login_uses_the_password_and_saves_one(self):
        self.download()
        self.assertEqual(len(self.calls()), 1)
        self.assertEqual(self.saved_login(), "valid")

    def test_expired_login_is_renewed_with_the_password(self):
        (self.tool_dir / "login").write_text("expired")
        self.download("latest")
        # the manifest id twice, then the game with the login that the second one saved
        self.assertEqual(len(self.calls()), 3)
        self.assertEqual(self.saved_login(), "valid")
        self.assertEqual((self.game_dir / "manifest.txt").read_text(), "987")

    def test_wrong_password_is_tried_once(self):
        with self.assertRaises(ProcessExitError):
            self.download(password="wrong")
        self.assertEqual(len(self.calls()), 1)

    def test_steam_guard_stops_the_run_and_says_so(self):
        for kind in ("code", "app"):
            with self.subTest(kind=kind):
                (self.tool_dir / "guard").write_text(kind)
                started = time.monotonic()
                with self.assertRaisesRegex(SteamLoginError, "Steam Guard"):
                    self.download()
                self.assertLess(time.monotonic() - started, 10)
        self.assertEqual(len(self.calls()), 2)

    def test_no_password_when_one_is_needed(self):
        for saved in (None, "expired"):
            with self.subTest(saved=saved):
                if saved:
                    (self.tool_dir / "login").write_text(saved)
                with self.assertRaisesRegex(SteamLoginError, "STEAM_PASSWORD is not set"):
                    self.download(password="")

    def test_no_username(self):
        with self.assertRaisesRegex(SteamLoginError, "STEAM_USERNAME"):
            self.download(username=None)
        self.assertEqual(self.calls(), [])

    def test_another_failure_is_not_retried(self):
        (self.tool_dir / "login").write_text("valid")
        (self.tool_dir / "broken").touch()
        with self.assertRaises(ProcessExitError):
            self.download()
        self.assertEqual(len(self.calls()), 1)


if __name__ == "__main__":
    unittest.main()
