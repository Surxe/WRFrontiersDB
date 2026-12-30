"""The saved state's folder, the tools and apps used by path, and the modules it is started by: the server,
the Discord bot and other apps rely on all of them."""

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from wrfdb_orchestrator import deploy_record, paths, probe, repos

APP_DIR = Path(__file__).resolve().parents[1]
APPS_DIR = APP_DIR.parent

MODULES = (
    "wrfdb_orchestrator",
    *(f"wrfdb_orchestrator.{m}" for m in ("probe", "discount", "deployed", "send_test_email")),
)


class TestPaths(unittest.TestCase):
    def test_saved_state_stays_where_the_server_has_it(self):
        """Without its state file the probe skips the next patch without an error."""
        self.assertEqual(paths.STATE_DIR, APP_DIR / "data")
        self.assertEqual(probe.DEFAULT_STATE, APP_DIR / "data" / "update_probe_state.json")
        self.assertEqual(probe.registry_path(probe.DEFAULT_STATE), APP_DIR / "data" / "version_registry.json")
        self.assertEqual(deploy_record.SITE.state_file, APP_DIR / "data" / "site_deploy_state.json")

    def test_depot_downloader_is_the_exporters(self):
        """Its saved Steam login is tied to its path; the Exporter's test_paths.py pins the same one."""
        self.assertEqual(
            probe.DEPOT_DOWNLOADER, APPS_DIR / "exporter" / "src" / "steam" / "DepotDownloader" / "DepotDownloader"
        )

    def test_apps_dir_is_this_checkouts(self):
        self.assertEqual(repos.APPS_DIR, APPS_DIR)


class TestModules(unittest.TestCase):
    def test_modules_start(self):
        """The server's units and bin/ start these. --help stops one before it does anything."""
        for module in MODULES:
            # The units run in apps/orchestrator; only bin/wrf-deployed runs from anywhere.
            with self.subTest(module=module), tempfile.TemporaryDirectory() as tmp:
                cwd = tmp if module.endswith(".deployed") else APP_DIR
                out = subprocess.run([sys.executable, "-m", module, "--help"], cwd=cwd, capture_output=True, text=True)
                self.assertEqual(out.returncode, 0, out.stderr)
                self.assertIn("usage:", out.stdout)


if __name__ == "__main__":
    unittest.main()
