import json
import tempfile
import unittest
from pathlib import Path

from wrfdb_common.database import SCHEMA_VERSION, DatabaseError
from wrfdb_common.state import write_snapshot
from wrfdb_common.storage import FolderStorage, StorageError
from wrfdb_models.release import DataRelease
from wrfdb_models.state import NewsPosts

from wrfdb_orchestrator.gate import Candidate, GateError, Result, require_passed, run_gate, store_candidate

from database_fixture import ASSETS, write_assets, write_database
from state_fixture import empty_state

MANY = {"Module": 100, "Robot": 20, "Faction": 5}


class GateCase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp_dir = Path(temp.name)
        self.production = FolderStorage(self.temp_dir / "production")
        self.assets = FolderStorage(self.temp_dir / "assets")
        write_assets(self.assets.root)
        self.current: DataRelease | None = None

    def release(self, release: str, objects: dict[str, int], schema_version: int = SCHEMA_VERSION) -> None:
        """Puts a release in production."""
        write_database(self.production.root / "dbs" / "releases" / f"wrfdb-{release}.sqlite", objects, schema_version)
        self.current = DataRelease.parse(release)

    def candidate(
        self, objects: dict[str, int] = MANY, release: str = "2026-12-22.2", data: str = "{}", **report
    ) -> Candidate:
        made_dir = Path(tempfile.mkdtemp(dir=self.temp_dir))
        database = made_dir / f"wrfdb-{release}.sqlite"
        write_database(database, objects, data=data)
        (made_dir / "dvc.lock").write_text("lock")
        return Candidate(
            release=DataRelease.parse(release),
            database=database,
            snapshot=write_snapshot(made_dir / "new", release, empty_state()),
            started_from=write_snapshot(made_dir / "old", "import", empty_state()),
            lock_file=made_dir / "dvc.lock",
            result_file=made_dir / "gate.json",
            report={"failed": {}, "notes": {}} | report,
        )

    def gate(self, candidate: Candidate, *accept: str) -> Result:
        return run_gate(candidate, self.current, self.production, self.assets, accept)


class TestRunGate(GateCase):
    def test_run_gate_passes_a_good_candidate(self):
        self.release("2026-12-22.1", MANY)
        result = self.gate(self.candidate())
        self.assertEqual((result.failed, result.compared_with), ({}, "2026-12-22.1"))

    def test_run_gate_before_productions_first_release(self):
        result = self.gate(self.candidate())
        self.assertEqual((result.failed, result.compared_with), ({}, None))
        self.assertIn("production", result.notes)

    def test_run_gate_takes_over_what_the_build_found(self):
        result = self.gate(self.candidate(failed={"texts": ["a"]}, notes={"robots": ["b"]}))
        self.assertEqual(result.blocked_by, ["texts"])
        self.assertEqual(result.notes["robots"], ["b"])

    def test_run_gate_names_missing_assets(self):
        for name in ASSETS:
            with self.subTest(name):
                file = self.assets.root / name
                file.unlink()
                self.assertEqual(
                    self.gate(self.candidate()).failed, {"assets": [f"{name} is not in {self.assets.root}"]}
                )
                file.touch()

    def test_run_gate_threshold_of_lost_objects(self):
        self.release("2026-12-22.1", MANY)
        for type_name, now, blocked in (
            ("Module", 90, False),  # exactly 10%
            ("Module", 89, True),
            ("Robot", 15, False),  # 25%, but only 5
            ("Robot", 14, True),
            ("Faction", 1, False),
            ("Faction", 0, True),
        ):
            with self.subTest(type_name, now=now):
                result = self.gate(self.candidate(MANY | {type_name: now}))
                self.assertEqual(result.blocked_by, ["objects"] if blocked else [])

    def test_run_gate_lists_what_differs_from_production(self):
        self.release("2026-12-22.1", {"Module": 3})
        result = self.gate(self.candidate({"Module": 2, "Pilot": 1}))
        self.assertEqual(result.notes, {"new types": ["Pilot"]})
        self.assertEqual(
            result.objects,
            {
                "Module": {"added": [], "removed": ["Module2"], "changed": []},
                "Pilot": {"added": ["Pilot0"], "removed": [], "changed": []},
            },
        )
        result = self.gate(self.candidate({"Module": 3}, data='{"a":1}'))
        self.assertEqual(result.objects["Module"]["changed"], ["Module0", "Module1", "Module2"])

    def test_run_gate_compares_with_a_database_of_another_schema(self):
        self.release("2026-12-22.1", MANY, SCHEMA_VERSION - 1)
        self.assertEqual(self.gate(self.candidate()).failed, {})

    def test_run_gate_takes_an_expired_database_from_those_kept_per_game_version(self):
        self.release("2026-12-22.1", MANY | {"Robot": 40})
        expired = self.production.root / "dbs" / "releases" / "wrfdb-2026-12-22.1.sqlite"
        kept = self.production.root / "dbs" / "patches" / "wrfdb-2026-12-22.sqlite"
        kept.parent.mkdir()
        expired.rename(kept)
        result = self.gate(self.candidate())
        self.assertEqual(result.failed, {"objects": ["Robot: 20, and 40 in production's 2026-12-22.1"]})
        kept.unlink()
        self.assertIn("cannot be compared", self.gate(self.candidate()).failed["objects"][0])

    def test_run_gate_refuses_to_compare_with_another_release(self):
        self.release("2026-12-22.1", MANY)
        self.release("2026-12-22.2", MANY)
        releases_dir = self.production.root / "dbs" / "releases"
        (releases_dir / "wrfdb-2026-12-22.1.sqlite").replace(releases_dir / "wrfdb-2026-12-22.2.sqlite")
        with self.assertRaisesRegex(DatabaseError, "is the database of 2026-12-22.1, not of 2026-12-22.2"):
            self.gate(self.candidate())

    def test_run_gate_refuses_an_older_release(self):
        self.release("2026-12-22.3", MANY)
        for release, blocked in (
            ("2026-12-22.2", True),
            ("2026-12-22.3", False),  # the gate run again
            ("2026-12-15.9", True),
            ("2026-12-22.1-staging", False),  # counts on its own
            ("2026-12-15.9-staging", True),
        ):
            with self.subTest(release):
                result = self.gate(self.candidate(release=release))
                self.assertEqual(result.blocked_by, ["version"] if blocked else [])

    def test_run_gate_refuses_a_state_that_lost_an_entry(self):
        candidate = self.candidate()
        state = {**empty_state(), "news_posts": NewsPosts(posts={"1@2": {}})}
        candidate.started_from.unlink()
        write_snapshot(candidate.started_from.parent, "import", state).rename(candidate.started_from)
        self.assertEqual(self.gate(candidate).failed, {"state": ["news_posts: posts 1@2"]})


class TestAccept(GateCase):
    def test_accepted_check_does_not_block_and_is_recorded(self):
        candidate = self.candidate(failed={"texts": ["a"], "images": ["b"]})
        self.assertEqual(self.gate(candidate, "texts").blocked_by, ["images"])
        with self.assertRaisesRegex(GateError, "blocked by: images"):
            require_passed(candidate)
        self.assertEqual(self.gate(candidate, "texts", "images").blocked_by, [])
        require_passed(candidate)
        recorded = json.loads(candidate.result_file.read_text())
        self.assertEqual((recorded["accepted"], recorded["failed"]["texts"]), (["images", "texts"], ["a"]))
        self.assertTrue(recorded["accepted_by"])

    def test_accepting_a_check_that_did_not_fail_is_an_error(self):
        candidate = self.candidate(failed={"texts": ["a"]})
        with self.assertRaisesRegex(GateError, "text: no such check failed; failed: texts"):
            self.gate(candidate, "texts", "text")
        with self.assertRaisesRegex(GateError, "has not been through the gate"):
            require_passed(candidate)


class TestRequirePassed(GateCase):
    def test_result_holds_for_that_candidate_only(self):
        candidate = self.candidate()
        self.gate(candidate)
        require_passed(candidate)
        candidate.database.write_bytes(b"built again")
        with self.assertRaisesRegex(GateError, "another candidate"):
            require_passed(candidate)

    def test_unreadable_result_is_an_error(self):
        candidate = self.candidate()
        for text in ("{", '{"release": 1}'):
            candidate.result_file.write_text(text)
            with self.assertRaises(GateError):
                require_passed(candidate)


class TestStoreCandidate(GateCase):
    def test_store_candidate_with_its_lock_file(self):
        candidate = self.candidate()
        own = FolderStorage(self.temp_dir / "own")
        for _ in range(2):  # it can be repeated
            store_candidate(candidate, own)
        self.assertEqual(
            own.all_names(), ["dbs/releases/wrfdb-2026-12-22.2.dvc.lock", "dbs/releases/wrfdb-2026-12-22.2.sqlite"]
        )
        with self.assertRaises(StorageError):
            store_candidate(self.candidate({"Module": 1}), own)


if __name__ == "__main__":
    unittest.main()
