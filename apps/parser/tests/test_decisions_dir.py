"""Triage decisions live in $WRF_ROOT/decisions, whichever checkout runs the tools."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

PARSER_DIR = Path(__file__).resolve().parent.parent
VERSION = "2026-01-02"


class TestDecisionsDir(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.file = self.root / "decisions" / f"{VERSION}.json"
        self.env = {**os.environ, "WRF_ROOT": str(self.root)}

    def report(self):
        log = self.root / f"parse-{VERSION}-20260102_000000.log"
        log.write_text("2026-01-02 00:00:00.000 | WARNING  | wrfdb_parser.utils:f:1 - Something odd\n")
        out = subprocess.run(
            [sys.executable, str(PARSER_DIR / "tools/warning_report.py"), str(log), "--no-baseline", "--stdout"],
            env=self.env,
            capture_output=True,
            text=True,
        )
        self.assertEqual(out.returncode, 1, out.stderr)  # 1: the log has groups
        return out.stdout

    def test_report_keeps_decisions_outside_the_repository(self):
        in_repo = PARSER_DIR / "decisions" / f"{VERSION}.json"
        self.report()
        groups = json.loads(self.file.read_text())["groups"]
        self.assertEqual([g["status"] for g in groups.values()], ["undecided"])
        self.assertFalse(in_repo.exists())

    def test_an_earlier_patch_is_found_there(self):
        self.report()
        data = json.loads(self.file.read_text())
        gid = next(iter(data["groups"]))
        data["groups"][gid].update(status="deferred", proposal="later")
        self.file.rename(self.file.with_name("2025-12-01.json")).write_text(json.dumps(data))
        self.report()
        entry = json.loads(self.file.read_text())["groups"][gid]
        self.assertEqual(entry["previous"]["version"], "2025-12-01")
        self.assertEqual(entry["previous"]["proposal"], "later")

    def test_patch_day_uses_the_same_folder(self):
        script = (PARSER_DIR / "tools/patch_day.sh").read_text()
        self.assertIn('DECISIONS_DIR="$WRF_ROOT/decisions"', script)
        self.assertNotIn("$REPO_DIR/decisions", script)


if __name__ == "__main__":
    unittest.main()
