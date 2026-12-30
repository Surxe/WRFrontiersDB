"""The app folder and the launcher: publishing, patch day and the Orchestrator rely on both."""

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

    def test_launcher_uses_the_package_beside_it(self):
        code = (
            "import runpy, sys; sys.path.insert(0, 'src'); runpy.run_path('src/run.py'); "
            "import wrfdb_parser; print(wrfdb_parser.__file__)"
        )
        out = subprocess.run([sys.executable, "-c", code], cwd=APP_DIR, capture_output=True, text=True, check=True)
        self.assertEqual(Path(out.stdout.strip()), APP_DIR / "src" / "wrfdb_parser" / "__init__.py")


if __name__ == "__main__":
    unittest.main()
