"""The downloaded tools' folders and the way it is started: other code and saved state rely on both."""

import subprocess
import sys
import unittest
from pathlib import Path

from wrfdb_exporter import dependency_manager, paths
from wrfdb_exporter.mapper import ue4ss_deployer

APP_DIR = Path(__file__).resolve().parents[1]


class TestPaths(unittest.TestCase):
    def test_tools_stay_where_the_server_has_them(self):
        """DepotDownloader's saved Steam login is tied to its path, and the Orchestrator's
        probe.py names the same one."""
        self.assertEqual(paths.DEPOT_DOWNLOADER_DIR, APP_DIR / "src" / "steam" / "DepotDownloader")
        self.assertEqual(
            dependency_manager.BATCH_EXPORT_DIR, APP_DIR / "src" / "batch_export" / "WRFrontiersDB-CUE4Parse"
        )
        self.assertEqual(ue4ss_deployer._STAGED_DIR, APP_DIR / "src" / "mapper" / "ue4ss")
        self.assertEqual(paths.LOGS_DIR, APP_DIR / "logs")

    def test_runs_as_a_module(self):
        """The Orchestrator starts it this way. --help stops it before it does anything."""
        out = subprocess.run(
            [sys.executable, "-m", "wrfdb_exporter", "--help"], cwd=APP_DIR, capture_output=True, text=True
        )
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("usage:", out.stdout)


if __name__ == "__main__":
    unittest.main()
