"""The saved state's folder, the tools and apps used by path, and the launchers: the server,
the Discord bot and other apps rely on all of them."""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from wrfdb_orchestrator import deploy_record, paths, probe, repos

APP_DIR = Path(__file__).resolve().parents[1]
APPS_DIR = APP_DIR.parent

# Launcher -> the function it must run.
LAUNCHERS = {"run": "cli", "probe": "main", "discount": "cli", "deployed": "main", "send_test_email": "cli"}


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


class TestLaunchers(unittest.TestCase):
    def test_launchers_need_no_install(self):
        """Each src/<name>.py finds the package beside it, not an installed one, and starts it.
        --help stops it before it does anything."""
        env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
        for name, entry in LAUNCHERS.items():
            launcher = APP_DIR / "src" / f"{name}.py"
            with self.subTest(launcher=name):
                code = (
                    f"import runpy, sys; sys.path.insert(0, {str(launcher.parent)!r}); "
                    f"ns = runpy.run_path({str(launcher)!r}); print(ns[{entry!r}].__code__.co_filename)"
                )
                out = subprocess.run(
                    [sys.executable, "-c", code], cwd=APP_DIR, env=env, capture_output=True, text=True, check=True
                )
                self.assertEqual(Path(out.stdout.strip()), APP_DIR / "src" / "wrfdb_orchestrator" / f"{name}.py")

                # The units run in apps/orchestrator; only bin/wrf-deployed runs from anywhere.
                with tempfile.TemporaryDirectory() as tmp:
                    cwd = tmp if name == "deployed" else APP_DIR
                    out = subprocess.run(
                        [sys.executable, str(launcher), "--help"], cwd=cwd, env=env, capture_output=True, text=True
                    )
                self.assertEqual(out.returncode, 0, out.stderr)
                self.assertIn("usage:", out.stdout)


if __name__ == "__main__":
    unittest.main()
