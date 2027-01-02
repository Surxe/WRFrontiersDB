"""Runs real DVC on small stages, with the repository's own .dvc/config."""

import contextlib
import fcntl
import io
import json
import os
import shutil
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest import mock

import yaml

from wrfdb_common.state import write_snapshot
from wrfdb_common.storage import FolderStorage, StorageError

from wrfdb_orchestrator import workspace
from wrfdb_orchestrator.gate import Result
from wrfdb_orchestrator.release_report import CACHED, FAILED, RAN, UNCHANGED, ReleaseReport
from wrfdb_orchestrator.workspace import CODE_DIR, RunInputs, Workspaces

import database_fixture
from database_fixture import write_assets
from state_fixture import empty_state

INPUTS = RunInputs("1", "2", "2026-12-22T14:59:36Z", "2026-12-22.1", "abc")

IMPORTED = datetime(2026, 12, 31, tzinfo=UTC)
STATE = empty_state()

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

    def test_clean_knows_the_order_of_releases(self):
        """A tenth build of a day is later than the second, and staging ids are marked."""
        releases = ["2026-10-06-10.1", "2026-10-06-2.1", "2026-10-06-9.2-staging"]
        self._run()
        for release in releases:
            self.workspaces.record_release("production", release)
        self.workspaces.clean()
        self.assertFalse((self.workspaces.work_dir / "release-2026-10-06-2.1").exists())
        self.assertTrue((self.workspaces.work_dir / "release-2026-10-06-10.1").exists())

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


# Makes what db-build makes, as far as the runner reads it.
DATABASE_STAGE = """
stages:
  parse:
    cmd: test ! -e ../../broken && (cat ../../warning || true) && echo "WRFrontiersDB-Parser@run.py finished" && echo ${run.manifest_id} > parsed
    params: [run.manifest_id]
    outs: [parsed]
  database:
    cmd: ${run.python} ${run.code_dir}/database_fixture.py ${run.release} state.tar.gz
    deps: [parsed, state.tar.gz]
    params: [run.release]
    outs: [database]
"""


class TestStateOfARun(unittest.TestCase):
    """`run` and `store-state` with the folder storage and real DVC."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        code_dir = Path(temp.name) / "code"
        (code_dir / ".dvc").mkdir(parents=True)
        shutil.copyfile(CODE_DIR / ".dvc" / "config", code_dir / ".dvc" / "config")
        shutil.copyfile(CODE_DIR / "params.yaml", code_dir / "params.yaml")
        (code_dir / "dvc.yaml").write_text(DATABASE_STAGE)
        shutil.copyfile(Path(database_fixture.__file__), code_dir / "database_fixture.py")
        prepare = Workspaces.prepare
        for patcher in (
            mock.patch.object(Workspaces, "prepare", lambda *args: prepare(*args, code_dir)),
            # Needs apps/textures, which is not installed for these tests.
            mock.patch.object(workspace, "_upload_assets", self._upload_assets),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        self.root = Path(temp.name) / "root"
        self.other_stores: dict[str, str] = {}
        self.state_dir = self.root / "databases" / "production" / "state"

    def _main(self, command: str, name: str = "production", *options: str) -> int:
        stores = {
            "DATABASES_STORE": f"folder:databases/{name}",
            "ASSETS_STORE": f"folder:assets/{name}",
            "PRODUCTION_DATABASES_STORE": "folder:databases/production",
        }
        with mock.patch.dict(os.environ, stores | self.other_stores):
            return workspace.main([command, "--root", str(self.root), "--profile", name, *options])

    def _upload_assets(self, _workspaces, profile) -> None:
        write_assets(profile.assets.path)

    def _run(self, name: str = "production", manifest_id: str = "1") -> int:
        options = f"--manifest-id {manifest_id} --buildid 2 --patch-utc x --game-version 2026-12-22 --code-version x"
        return self._main("run", name, *options.split())

    def _release(
        self, name: str = "production", *options: str, manifest_id: str = "1", of: str = "--game-version 2026-12-22"
    ) -> tuple[int, ReleaseReport]:
        inputs = f"--manifest-id {manifest_id} --buildid 2 --patch-utc x {of} --code-version x"
        with (
            mock.patch.object(workspace, "load_email_settings", lambda: None),
            mock.patch.object(workspace, "deliver") as mock_deliver,
            contextlib.redirect_stdout(io.StringIO()),
        ):
            code = self._main("release", name, *inputs.split(), *options)
        mock_deliver.assert_called_once()
        return code, mock_deliver.call_args.args[0]

    def _stored(self, name: str = "production") -> list[str]:
        return [Path(n).name for n in FolderStorage(self.root / "databases" / name).names("state")]

    def test_run_without_a_state_writes_nothing(self):
        self.assertEqual(self._run(), 1)
        self.assertEqual([path.name for path in self.root.iterdir()], ["pipeline.lock"])

    def test_destination_of_another_environment_stops_before_anything(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        self.assertEqual(self._run("staging"), 0)
        before = sorted(self.root.rglob("*"))
        self.other_stores = {"DATABASES_STORE": "folder:databases/production"}
        self.assertEqual(self._run("staging"), 1)
        self.assertEqual(self._main("store-state", "staging"), 1)
        self.assertEqual(sorted(self.root.rglob("*")), before)

    def test_run_with_an_unreadable_state_writes_nothing(self):
        self.state_dir.mkdir(parents=True)
        (self.state_dir / "20270101T000000Z-import.tar.gz").write_bytes(b"not a snapshot")
        self.assertEqual(self._run(), 1)
        self.assertFalse((self.root / "work").exists())

    def test_store_state_then_the_next_number(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        self.assertEqual(self._run(), 0)
        self.assertEqual(len(self._stored()), 1)  # a run stores nothing
        self.assertEqual(self._main("store-state"), 1)  # not without the gate
        self.assertEqual(self._main("gate"), 0)
        self.assertEqual(len(self._stored()), 1)
        for _ in range(2):  # it can be repeated
            self.assertEqual(self._main("store-state"), 0)
        new = "20270101T120000Z-2026-12-22.1.tar.gz"
        self.assertEqual(self._stored(), ["20261231T000000Z-import.tar.gz", new])
        self.assertEqual([path.name for path in (self.root / "state-copies").iterdir()], [new])
        self.assertEqual(self._run(), 0)
        report = json.loads((self.root / "work" / "production" / "database" / "report.json").read_text())
        self.assertEqual(report["release"], "2026-12-22.2")

    def test_store_state_of_staging_leaves_production_alone(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        self.assertEqual(self._run("staging"), 0)
        self.assertEqual(self._main("gate", "staging"), 0)
        self.assertEqual(self._main("store-state", "staging"), 0)
        self.assertEqual(self._stored("staging"), ["20270101T120000Z-2026-12-22.1-staging.tar.gz"])
        self.assertEqual(len(self._stored()), 1)
        self.assertFalse((self.root / "state-copies").exists())

    def test_store_state_refuses_what_a_failed_run_left(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        self._run()
        self.assertEqual(self._main("gate"), 0)
        (self.root / "broken").touch()
        self.assertEqual(self._run(manifest_id="2"), 1)
        self.assertTrue((self.root / "work" / "production" / "database" / "report.json").exists())
        self.assertEqual(self._main("store-state"), 1)
        self.assertEqual(len(self._stored()), 1)

    def test_blocked_candidate_is_not_stored_until_it_is_accepted(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        (self.root / "bad-images").touch()
        self.assertEqual(self._run(), 0)
        self.assertEqual(self._main("gate"), 1)
        self.assertEqual(self._main("store-state"), 1)
        self.assertEqual(FolderStorage(self.root / "databases").names("production/dbs/releases"), [])
        self.assertEqual(self._main("gate", "production", "--accept", "images"), 0)
        self.assertEqual(self._main("store-state"), 0)
        self.assertEqual(len(FolderStorage(self.root / "databases").names("production/dbs/releases")), 2)

    def test_release_reports_what_ran_and_what_the_gate_said(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        code, report = self._release("staging")
        self.assertEqual((code, report.subject()), (0, "[staging] WRFrontiersDB 2026-12-22.1-staging - PROMOTED"))
        self.assertEqual({n: s.outcome for n, s in report.stages.items()}, {"parse": RAN, "database": RAN})
        self.assertEqual(
            [file.name for file in report.log_files()],
            ["01-parse.log", "02-database.log", "03-gate.log", "04-promotion.log", "run.log", "parse-warnings.md"],
        )
        self.assertEqual(report.run_dir.parent, self.root / "ops" / "logs" / "staging")
        # Parsed by staging just now, so production takes it from the cache.
        code, report = self._release()
        self.assertEqual((code, report.subject()), (0, "WRFrontiersDB 2026-12-22.1 - PROMOTED"))
        self.assertEqual({n: s.outcome for n, s in report.stages.items()}, {"parse": CACHED, "database": RAN})
        self.assertIsNotNone(report.parse_warnings)  # of the log that staging's parse left

    def test_release_marks_parse_warnings_that_production_did_not_have(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        (self.root / "warning").write_text("WARNING | m:f:1 - old\n")
        self._release("staging")
        self._release()  # reuses the parse, as it does when a branch was tried in staging first
        (self.root / "warning").write_text("WARNING | m:f:1 - old\nWARNING | m:f:2 - something else\n")
        groups = self._release("dev", manifest_id="2")[1].parse_warnings.groups
        self.assertEqual({group.title.split(" ")[-1]: group.new for group in groups}, {"old": False, "else": True})

    def test_blocked_release_prints_the_command_that_lets_it_through(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        (self.root / "bad-images").touch()
        code, report = self._release()
        self.assertEqual((code, report.result), (1, "BLOCKED by images"))
        self.assertTrue(report.next_steps[-1].startswith("python -m wrfdb_orchestrator.workspace release --root "))
        self.assertTrue(report.next_steps[-1].endswith(" --accept images"))
        code, report = self._release("production", "--accept", "images")
        self.assertEqual((code, report.result), (0, "PROMOTED, accepted: images"))
        self.assertEqual(report.release, "2026-12-22.1")  # the same candidate
        self.assertEqual({s.outcome for s in report.stages.values()}, {UNCHANGED})

    def _live(self, name: str = "production") -> str:
        return (self.root / "promoted" / name / "current").readlink().name

    def _recorded(self, name: str = "production") -> list[dict]:
        return json.loads((self.root / "ops" / "promotions" / f"{name}.json").read_text())

    def test_release_is_live_and_the_next_is_compared_with_it(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        code, report = self._release()
        self.assertEqual((code, report.gate.compared_with, self._live()), (0, None, "wrfdb-2026-12-22.1.sqlite"))
        self.assertIn("current is wrfdb-2026-12-22.1.sqlite", report.next_steps[0])
        self.assertTrue((self.root / "work" / "release-2026-12-22.1" / "dvc.lock").is_file())
        code, report = self._release("staging")
        self.assertEqual((code, report.gate.compared_with), (0, "2026-12-22.1"))
        self.assertEqual(
            (self._live("staging"), self._live()), ("wrfdb-2026-12-22.1-staging.sqlite", "wrfdb-2026-12-22.1.sqlite")
        )
        # Or staging would push production's outputs out of the cache.
        self.assertEqual(len(list((self.root / "work").glob("release-*"))), 1)

    def test_accepted_check_is_in_the_record(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        (self.root / "bad-images").touch()
        self._release()
        self.assertFalse((self.root / "ops" / "promotions").exists())
        self.assertFalse((self.root / "promoted").exists())
        self._release("production", "--accept", "images")
        (entry,) = self._recorded()
        self.assertEqual((entry["release"], entry["accepted"]), ("2026-12-22.1", ["images"]))
        self.assertTrue(entry["accepted_by"] and entry["promoted_at"])

    def test_interrupted_promotion_is_finished_by_the_next_run(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        (self.root / "bad-images").touch()
        with mock.patch.object(FolderStorage, "replace", side_effect=StorageError("no space left")):
            code, report = self._release("production", "--accept", "images")
        self.assertEqual(code, 1)
        self.assertIn("2026-12-22.1 is committed, but its promotion is not finished: no space", report.subject())
        self.assertIn("workspace promote --root", report.body())
        self.assertEqual(len(self._stored()), 2)
        (self.root / "bad-images").unlink()
        with mock.patch.object(workspace.logger, "warning"):
            self.assertEqual(self._main("gate", "staging"), 1)  # not compared with nothing
        code, report = self._release()
        self.assertEqual((code, report.release, report.gate.compared_with), (0, "2026-12-22.2", "2026-12-22.1"))
        self.assertIn("finished the promotion of 2026-12-22.1", report.body())
        self.assertEqual([entry["accepted"] for entry in self._recorded()], [["images"], []])

    def test_promote_leaves_a_manual_rollback_alone(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        self.assertEqual(self._main("promote"), 0)  # nothing yet
        self._release()
        self._release()
        current = self.root / "promoted" / "production" / "current"
        current.unlink()
        current.symlink_to("wrfdb-2026-12-22.1.sqlite")
        self.assertEqual(self._main("promote"), 0)
        self.assertEqual(self._run(), 0)
        code, report = self._release(of="--release 2026-12-22.2")
        self.assertEqual((code, report.result), (0, "WAS PROMOTED BEFORE"))
        self.assertEqual(self._live(), "wrfdb-2026-12-22.1.sqlite")
        self._release()
        self.assertEqual(self._live(), "wrfdb-2026-12-22.3.sqlite")

    def test_failed_and_stopped_releases_are_reported(self):
        code, report = self._release()
        self.assertEqual(code, 1)
        self.assertIn("STOPPED: no state snapshot", report.subject())
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        (self.root / "broken").touch()
        code, report = self._release()
        self.assertEqual((code, report.result, report.stages["parse"].outcome), (1, "FAILED at parse", FAILED))
        self.assertIsNotNone(report.parse_warnings)
        self.assertIn("exited with 1", report.body().split("The end of the failed stage's log:")[1])
        self.other_stores = {"DATABASES_STORE": "folder:elsewhere"}
        self.assertIn("STOPPED: DATABASES_STORE", self._release()[1].subject())

    def test_crashed_release_is_reported_before_it_crashes(self):
        write_snapshot(self.state_dir, "import", STATE, IMPORTED)
        with (
            mock.patch.object(Workspaces, "reproduce", side_effect=ZeroDivisionError("x")),
            mock.patch.object(workspace, "load_email_settings", lambda: None),
            self.assertRaises(ZeroDivisionError),
        ):
            options = "--manifest-id 1 --buildid 2 --patch-utc x --game-version 2026-12-22 --code-version x"
            self._main("release", "production", *options.split())
        (report_file,) = (self.root / "ops" / "logs" / "production").glob("*/report.txt")
        self.assertIn("CRASHED: ZeroDivisionError: x", report_file.read_text().splitlines()[0])

    def test_old_logs_are_dropped(self):
        logs_dir = self.root / "ops" / "logs" / "dev"
        today = f"{datetime.now():%Y-%m-%d_%H%M%S}"
        for name in ("2026-01-01_000000", today, "notes"):
            (logs_dir / name).mkdir(parents=True)
        parse_logs_dir = self.root / "ops" / "parse-logs"
        for name in (f"a/{today}", "b/2026-01-01_000000"):
            (parse_logs_dir / name).mkdir(parents=True)
            (parse_logs_dir / name / "parse.log").touch()
        Workspaces(self.root).drop_old_logs("dev")
        self.assertEqual(sorted(d.name for d in logs_dir.iterdir()), [today, "notes"])
        self.assertEqual([d.name for d in parse_logs_dir.iterdir()], ["a"])


class TestAccepting(unittest.TestCase):
    def test_accepting_replaces_earlier_flags(self):
        result = Result("2026-12-22.1", None, {}, failed={"images": ["a"], "texts": ["b"]})
        self.assertEqual(
            workspace._accepting(["gate", "--accept", "texts", "--root", "/a b", "--accept=texts"], result),
            "python -m wrfdb_orchestrator.workspace gate --root '/a b' --accept images --accept texts",
        )


class TestMain(unittest.TestCase):
    def test_main_refuses_latest(self):
        with tempfile.TemporaryDirectory() as root, self.assertRaises(SystemExit), mock.patch("sys.stderr"):
            workspace.main(
                f"run --root {root} --profile dev --state x --manifest-id latest --buildid 1 --patch-utc x "
                "--release 2026-12-22.1-dev --code-version x".split()
            )

    def test_main_refuses_an_id_of_another_environment(self):
        with (
            tempfile.TemporaryDirectory() as root,
            self.assertRaises(SystemExit),
            mock.patch("sys.stderr", new_callable=io.StringIO) as mock_stderr,
        ):
            workspace.main(
                f"run --root {root} --profile dev --state x --manifest-id 1 --buildid 1 --patch-utc x "
                "--release 2026-12-22.1 --code-version x".split()
            )
        self.assertIn("is an id of production, not of dev", mock_stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
