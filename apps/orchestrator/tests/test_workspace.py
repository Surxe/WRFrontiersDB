"""Runs real DVC on small stages, with the repository's own .dvc/config."""

import fcntl
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import yaml

from wrfdb_orchestrator import workspace
from wrfdb_orchestrator.workspace import CODE_DIR, RunInputs, Workspaces

INPUTS = RunInputs("1", "2", "2026-12-22T14:59:36Z", "2026-12-22.1", "abc")

STAGES = """
stages:
  export:
    cmd: echo export >> ../../ran; mkdir export; echo ${run.manifest_id} > export/file
    deps: ["${run.code_dir}/code"]
    params: [run.manifest_id]
    outs: [export]
  database:
    cmd: echo database >> ../../ran; test ! -e ../../broken && cat export/file state.tar.gz > database
    deps: [export, state.tar.gz]
    params: [run.release]
    outs: [database]
"""


class TestWorkspaces(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.code_dir = Path(temp.name) / "code"
        (self.code_dir / "code").mkdir(parents=True)
        (self.code_dir / "code" / "a.py").write_text("a = 1\n")
        (self.code_dir / ".dvc").mkdir()
        shutil.copyfile(CODE_DIR / ".dvc" / "config", self.code_dir / ".dvc" / "config")
        shutil.copyfile(CODE_DIR / "params.yaml", self.code_dir / "params.yaml")
        (self.code_dir / "dvc.yaml").write_text(STAGES)
        self.state_file = Path(temp.name) / "state"
        self.state_file.write_text("state\n")
        self.workspaces = Workspaces(Path(temp.name) / "root")

    def _run(self, name: str = "production", manifest_id: str = "1", release: str = "2026-12-22.1", **options) -> bool:
        inputs = RunInputs(manifest_id, "2", INPUTS.patch_utc, release, "abc")
        self.workspaces.prepare(name, inputs, self.state_file, self.code_dir)
        return self.workspaces.reproduce(name, **options)

    def _ran(self) -> list[str]:
        """The stages that ran since the last call."""
        ran = self.workspaces.root / "ran"
        names = ran.read_text().split() if ran.exists() else []
        ran.unlink(missing_ok=True)
        return names

    def test_reproduce_runs_only_what_changed(self):
        self.assertTrue(self._run())
        self.assertEqual(self._ran(), ["export", "database"])
        self._run()
        self.assertEqual(self._ran(), [])
        self._run(release="2026-12-22.2")
        self.assertEqual(self._ran(), ["database"])
        (self.code_dir / "code" / "a.py").write_text("a = 2\n")
        self._run(release="2026-12-22.2")
        self.assertEqual(self._ran(), ["export"])  # with the same output, so no new database

    def test_reproduce_staging_takes_productions_outputs(self):
        self._run()
        self._ran()
        self.assertTrue(self._run("staging"))
        self.assertEqual(self._ran(), [])
        files = [self.workspaces.workspace_dir(name) / "database" for name in ("production", "staging")]
        self.assertTrue(files[0].samefile(files[1]))  # a link into the one cache

    def test_reproduce_force_runs_the_stage(self):
        self._run()
        self._ran()
        self._run(force="export")
        self.assertEqual(self._ran(), ["export"])

    def test_reproduce_until_stops_after_the_stage(self):
        self._run(until="export")
        self.assertEqual(self._ran(), ["export"])

    def test_reproduce_failed_stage_is_reported_and_runs_again(self):
        """Its earlier output is gone: whoever serves the database needs a copy (G-0016-8)."""
        self._run()
        broken = self.workspaces.root / "broken"
        broken.touch()
        self.assertFalse(self._run(release="2026-12-22.2"))
        self.assertFalse((self.workspaces.workspace_dir("production") / "database").is_file())
        broken.unlink()
        self._ran()
        self.assertTrue(self._run(release="2026-12-22.2"))
        self.assertEqual(self._ran(), ["database"])

    def test_clean_keeps_what_other_workspaces_and_the_last_releases_use(self):
        for number in range(9, 12):  # .10 is later than .9
            self._run(manifest_id=str(number), release=f"2026-12-22.{number}")
            self.workspaces.record_release("production", f"2026-12-22.{number}")
        self._run("staging", manifest_id="20")
        self._run(manifest_id="30")
        self._ran()
        self.workspaces.clean()
        self.assertEqual(
            sorted(path.name for path in self.workspaces.work_dir.iterdir()),
            ["production", "release-2026-12-22.10", "release-2026-12-22.11", "staging"],
        )
        for manifest_id, expected in (("20", []), ("10", []), ("11", []), ("30", []), ("9", ["export"])):
            with self.subTest(manifest_id=manifest_id):
                self._run(manifest_id=manifest_id, until="export")
                self.assertEqual(self._ran(), expected)

    def test_clean_drops_run_records_without_outputs(self):
        self._run(manifest_id="1")
        self._run(manifest_id="2")
        records = self.workspaces.cache_dir / "runs"
        before = sum(path.is_file() for path in records.rglob("*"))
        self.workspaces.clean()
        self.assertEqual((before, sum(path.is_file() for path in records.rglob("*"))), (4, 2))

    def test_clean_without_workspaces(self):
        self.workspaces.clean()

    def test_prepare_fills_in_the_run(self):
        self._run()
        params = yaml.safe_load((self.workspaces.workspace_dir("production") / "params.yaml").read_text())
        self.assertEqual(params["run"]["manifest_id"], "1")
        self.assertEqual(params["run"]["code_dir"], str(self.code_dir))

    def test_prepare_removes_pythons_caches_from_the_code(self):
        package_dir = self.code_dir / "apps" / "parser" / "src" / "wrfdb_parser"
        (package_dir / "parse" / "__pycache__").mkdir(parents=True)
        (package_dir / "parse" / "__pycache__" / "a.pyc").touch()
        (package_dir / "parse" / "a.py").touch()
        self.workspaces.prepare("production", INPUTS, self.state_file, self.code_dir)
        self.assertEqual([path.name for path in (package_dir / "parse").iterdir()], ["a.py"])

    def test_prepare_refuses_other_run_params(self):
        (self.code_dir / "params.yaml").write_text("run: {code_dir: , new_one: }\n")
        with self.assertRaisesRegex(ValueError, "new_one"):
            self.workspaces.prepare("production", INPUTS, self.state_file, self.code_dir)

    def test_environment_leaves_out_options(self):
        environment = self.workspaces._environment({"PATH": "/bin", "ROBOT_IDS": "name", "STEAM_USERNAME": "x"})
        self.assertEqual((environment["PATH"], environment["STEAM_USERNAME"]), ("/bin", "x"))
        self.assertNotIn("ROBOT_IDS", environment)

    def test_locked_waits_for_the_other_run(self):
        self.workspaces.root.mkdir()
        flock = fcntl.flock
        other = os.open(self.workspaces.lock_file, os.O_CREAT | os.O_WRONLY)
        flock(other, fcntl.LOCK_EX)

        def let_go(_message):
            os.close(other)

        with mock.patch.object(workspace.logger, "info", side_effect=let_go) as mock_info:
            with self.workspaces.locked():
                mock_info.assert_called_once()


class TestMain(unittest.TestCase):
    def test_main_refuses_latest(self):
        with tempfile.TemporaryDirectory() as root, self.assertRaises(SystemExit), mock.patch("sys.stderr"):
            workspace.main(
                f"run --root {root} --name dev --state x --manifest-id latest --buildid 1 --patch-utc x "
                "--release 2026-12-22.1 --code-version x".split()
            )


if __name__ == "__main__":
    unittest.main()
