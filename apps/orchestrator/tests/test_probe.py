"""wrfdb_orchestrator.probe: the DepotDownloader manifest query and the state/hand-off logic.

No network: DepotDownloader is replaced by a fake shell script whose behaviour is
picked with $FAKE_DD (ok / hang / fail / prompt / login, which has a saved login in files
beside it and reads the password as DepotDownloader 3.4.0 does).

Run: .venv/bin/python -m unittest discover -s tests -v
"""

from __future__ import annotations

import json
import os
import stat
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from wrfdb_orchestrator import probe, probe_alert
from wrfdb_orchestrator.probe import ProbeError

GID = "822505689140754553"
OLD_GID = "5201536607974914215"

# Args arrive as: -app A -depot D -username U -remember-password -loginid N -manifest-only -dir DIR
PASSWORD = "pass !@#$% word"
FAKE_DD = f"""#!/bin/sh
here=$(dirname "$0")
echo "$*" >> "$here/calls"
dir=""
while [ $# -gt 0 ]; do [ "$1" = "-dir" ] && dir="$2"; shift; done
case "$FAKE_DD" in
  hang) sleep 30 ;;
  fail) echo "Logging 'u' into Steam3... InvalidPassword"; exit 1 ;;
  prompt) read -r pw; echo "got password from stdin"; exit 1 ;;
  login)
    if [ -e "$here/expired" ]; then
      rm "$here/expired"; echo "Access token was rejected (Expired)."; exit 1
    elif [ ! -e "$here/saved" ]; then
      printf 'Enter account password for "u": '; read -r pw; echo
      [ -e "$here/offline" ] && {{ echo "Could not connect to Steam after 10 tries"; exit 1; }}
      [ "$pw" = '{PASSWORD}' ] || {{ echo "Failed to authenticate with Steam: InvalidPassword" >&2; exit 1; }}
      [ -e "$here/guard" ] && {{ echo "STEAM GUARD! Use the Steam Mobile App to confirm your sign in..." >&2; exec sleep 30; }}
      touch "$here/saved"
    fi ;;
esac
case "$FAKE_DD" in
  ok|login) printf 'Content Manifest for Depot 1491005\\n\\nManifest ID / date     : {GID} / 12/17/2026 15:35:43\\n' \\
        > "$dir/manifest_1491005_{GID}.txt" ;;
esac
"""


class FakeDepotDownloaderMixin:
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.dd = self.tmp / "DepotDownloader"
        self.dd.write_text(FAKE_DD)
        self.dd.chmod(self.dd.stat().st_mode | stat.S_IEXEC)
        self.set_behaviour("ok")

    def set_behaviour(self, behaviour):
        patcher = mock.patch.dict(os.environ, {"FAKE_DD": behaviour})
        patcher.start()
        self.addCleanup(patcher.stop)


class PasswordLoginTest(FakeDepotDownloaderMixin, unittest.TestCase):
    """The saved login is missing or expired."""

    def setUp(self):
        super().setUp()
        self.set_behaviour("login")
        self.hold_file = self.tmp / "data" / "hold"

    def query(self, password: str | None = PASSWORD, retries=3):
        return probe.query_manifest(
            "u", retries, 0, 1, depot_downloader=self.dd, password=password, hold_file=self.hold_file
        )

    def calls(self) -> list[str]:
        return (self.tmp / "calls").read_text().splitlines()

    def test_expired_login_is_renewed_with_the_password(self):
        (self.tmp / "expired").touch()
        self.assertEqual(self.query()["gid"], GID)
        self.assertEqual(len(self.calls()), 2)
        self.assertNotIn(PASSWORD, "".join(self.calls()))
        self.assertEqual(self.query(password=None)["gid"], GID)  # the login it saved

    def test_refused_password_is_sent_once_then_held(self):
        with self.assertRaisesRegex(ProbeError, "by hand") as caught:
            self.query(password="wrong one")
        self.assertNotIn("wrong one", str(caught.exception))
        self.assertEqual(len(self.calls()), 1)
        with self.assertRaises(ProbeError):
            self.query(retries=1)  # the right one now, but not sent yet
        old = time.time() - probe.PASSWORD_HOLD_SECONDS - 1
        os.utime(self.hold_file, (old, old))
        self.assertEqual(self.query()["gid"], GID)
        self.assertFalse(self.hold_file.exists())

    def test_login_by_hand_ends_the_hold(self):
        self.hold_file.parent.mkdir()
        self.hold_file.touch()
        (self.tmp / "saved").touch()
        self.assertEqual(self.query()["gid"], GID)
        self.assertFalse(self.hold_file.exists())

    def test_steam_guard_in_the_phone_app_is_not_asked_again(self):
        (self.tmp / "guard").touch()
        with self.assertRaisesRegex(ProbeError, "Steam Guard"):
            self.query()
        self.assertEqual(len(self.calls()), 1)
        self.assertTrue(self.hold_file.exists())

    def test_no_connection_does_not_hold_the_password(self):
        (self.tmp / "offline").touch()
        with self.assertRaises(ProbeError):
            self.query()
        self.assertEqual(len(self.calls()), 3)
        self.assertFalse(self.hold_file.exists())


class QueryManifestTest(FakeDepotDownloaderMixin, unittest.TestCase):
    def query(self, retries=2, username="u"):
        return probe.query_manifest(username, retries=retries, delay=0, attempt_timeout=1, depot_downloader=self.dd)

    def test_ok_returns_gid_and_build_date(self):
        result = self.query()
        self.assertEqual(result["gid"], GID)
        self.assertEqual(probe.epoch_to_utc_iso(result["manifest_date"]), "2026-12-17T15:35:43Z")

    def test_hang_times_out_each_attempt(self):
        self.set_behaviour("hang")
        start = time.monotonic()
        with self.assertRaisesRegex(ProbeError, "timed out after 1s"):
            self.query(retries=2)
        self.assertLess(time.monotonic() - start, 5)

    def test_login_failure_is_a_probe_error_with_output(self):
        self.set_behaviour("fail")
        with self.assertRaisesRegex(ProbeError, "exited 1 .*InvalidPassword"):
            self.query()

    def test_stdin_is_closed_so_an_expired_token_cannot_block(self):
        self.set_behaviour("prompt")
        with self.assertRaisesRegex(ProbeError, "exited 1"):
            self.query(retries=1)

    def test_uses_its_own_logon_id(self):
        # The fake records its argv so we can assert the probe never shares the
        # export's default logon ID (a shared ID would kick the export's session).
        argv_log = self.tmp / "argv"
        self.dd.write_text(FAKE_DD.replace('dir=""', f'echo "$@" > {argv_log}; dir=""', 1))
        self.query()
        self.assertIn(f"-loginid {probe.PROBE_LOGIN_ID}", argv_log.read_text())

    def test_missing_username_or_binary(self):
        with self.assertRaisesRegex(ProbeError, "STEAM_USERNAME"):
            self.query(username="")
        with self.assertRaisesRegex(ProbeError, "not found"):
            probe.query_manifest("u", 1, 0, 1, depot_downloader=self.tmp / "nope")


class MainTest(FakeDepotDownloaderMixin, unittest.TestCase):
    def setUp(self):
        super().setUp()
        self.state = self.tmp / "data" / "update_probe_state.json"
        patcher = mock.patch.object(probe, "DEPOT_DOWNLOADER", self.dd)
        patcher.start()
        self.addCleanup(patcher.stop)

    def run_main(self, *extra):
        with mock.patch.object(probe.query_manifest, "__defaults__", (self.dd,)):
            return probe.main(
                [
                    "--state",
                    str(self.state),
                    "--steam-username",
                    "u",
                    "--retries",
                    "1",
                    "--attempt-timeout",
                    "5",
                    *extra,
                ]
            )

    def write_state(self, gid, seen_at=1000):
        self.state.parent.mkdir(parents=True, exist_ok=True)
        self.state.write_text(json.dumps({"last_gid": gid, "timeupdated": seen_at}))

    def read_state(self):
        return json.loads(self.state.read_text())

    def test_first_run_records_baseline(self):
        self.assertEqual(self.run_main(), probe.EXIT_NO_CHANGE)
        self.assertEqual(self.read_state()["last_gid"], GID)

    def test_no_change_keeps_first_seen_time(self):
        self.write_state(GID, seen_at=1000)
        self.assertEqual(self.run_main(), probe.EXIT_NO_CHANGE)
        self.assertEqual(self.read_state()["timeupdated"], 1000)

    def test_patch_versions_by_detection_day_and_hands_off(self):
        self.write_state(OLD_GID)
        marker = self.tmp / "handed-off"
        rc = self.run_main("--on-patch-cmd", f"sh -c 'echo {{version}} > {marker}'")
        self.assertEqual(rc, probe.EXIT_UPDATE)
        today = time.strftime("%Y-%m-%d", time.gmtime())
        self.assertEqual(marker.read_text().strip(), today)  # not the 12-17 build date
        state = self.read_state()
        self.assertEqual(state["last_gid"], GID)
        self.assertAlmostEqual(state["timeupdated"], time.time(), delta=60)
        registry = json.loads((self.state.parent / "version_registry.json").read_text())
        self.assertEqual(registry[GID], today)

    def test_failed_hand_off_leaves_state_untouched(self):
        self.write_state(OLD_GID)
        self.assertEqual(self.run_main("--on-patch-cmd", "false"), probe.EXIT_ERROR)
        self.assertEqual(self.read_state()["last_gid"], OLD_GID)

    def test_probe_error_leaves_state_untouched(self):
        self.write_state(OLD_GID)
        self.set_behaviour("fail")
        self.assertEqual(self.run_main(), probe.EXIT_ERROR)
        self.assertEqual(self.read_state()["last_gid"], OLD_GID)

    def test_failures_are_emailed_and_so_is_the_recovery(self):
        self.write_state(OLD_GID)
        with mock.patch.object(probe_alert, "send_email", return_value=True) as mock_send:
            self.set_behaviour("fail")
            for _ in range(probe_alert.FAILURES_BEFORE_EMAIL - 1):
                self.run_main()
            mock_send.assert_not_called()
            self.set_behaviour("ok")
            self.run_main("--on-patch-cmd", "false")  # a failed hand-off counts too
            mock_send.assert_called_once()
            self.assertIn("starts the pipeline exited 1", mock_send.call_args.args[1])
            self.assertEqual(self.run_main(), probe.EXIT_UPDATE)
            self.assertIn("works again", mock_send.call_args.args[0])

    def test_a_refused_password_is_emailed_at_once(self):
        self.set_behaviour("login")
        with (
            mock.patch.dict(os.environ, {"STEAM_PASSWORD": "wrong one"}),
            mock.patch.object(probe_alert, "send_email", return_value=True) as mock_send,
        ):
            self.assertEqual(self.run_main(), probe.EXIT_ERROR)
        self.assertIn("by hand", mock_send.call_args.args[1])
        self.assertNotIn("wrong one", mock_send.call_args.args[1])


if __name__ == "__main__":
    unittest.main()
