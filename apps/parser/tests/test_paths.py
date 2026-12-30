"""The app folder and the way it is started: publishing, patch day and the Orchestrator rely on both."""

import subprocess
import sys
import unittest
from pathlib import Path

from wrfdb_parser import paths, utils
from wrfdb_parser.parse.maps import gltfpack

APP_DIR = Path(__file__).resolve().parents[1]


class TestPaths(unittest.TestCase):
    def test_app_dir(self):
        self.assertEqual(paths.APP_DIR, APP_DIR)
        self.assertEqual(Path(utils._REPO_ROOT), APP_DIR)
        self.assertEqual(gltfpack.GLTFPACK_DIR, APP_DIR / "build" / "gltfpack")

    def test_runs_as_a_module(self):
        """The Orchestrator starts it this way. --help stops it before it does anything."""
        out = subprocess.run(
            [sys.executable, "-m", "wrfdb_parser", "--help"], cwd=APP_DIR, capture_output=True, text=True
        )
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("usage:", out.stdout)


if __name__ == "__main__":
    unittest.main()
