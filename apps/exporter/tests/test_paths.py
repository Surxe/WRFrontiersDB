"""The downloaded tools' folders and the launcher: other code and saved state rely on both."""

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

    def test_launcher_needs_no_install(self):
        """src/run.py finds the package beside it, not an installed one."""
        code = (
            "import runpy, sys; sys.path.insert(0, 'src'); runpy.run_path('src/run.py'); "
            "import wrfdb_exporter; print(wrfdb_exporter.__file__)"
        )
        out = subprocess.run([sys.executable, "-c", code], cwd=APP_DIR, capture_output=True, text=True, check=True)
        self.assertEqual(Path(out.stdout.strip()), APP_DIR / "src" / "wrfdb_exporter" / "__init__.py")


if __name__ == "__main__":
    unittest.main()
