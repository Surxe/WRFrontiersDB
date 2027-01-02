import json
import os
import shutil
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest import mock

from wrfdb_common.state import write_snapshot
from wrfdb_common.storage import FolderStorage
from wrfdb_models.release import DataRelease

from wrfdb_orchestrator import promotion
from wrfdb_orchestrator.gate import Result
from wrfdb_orchestrator.promotion import PromotionError, Record, live, pending, production_release, promote

from database_fixture import write_database
from state_fixture import empty_state


class PromotionCase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp_dir = Path(temp.name)
        self.own = FolderStorage(self.temp_dir / "databases" / "production")
        self.record = Record(self.temp_dir / "ops", "production")
        self.promoted_dir = self.temp_dir / "promoted" / "production"
        self.hour = 0

    def commit(self, release: str, objects: int = 1) -> DataRelease:
        """As a release does before its promotion."""
        file = self.own.root / "dbs" / "releases" / f"wrfdb-{release}.sqlite"
        write_database(file, {"Module": objects})
        sha256 = promotion.hashlib.sha256(file.read_bytes()).hexdigest()
        self.record.announce(Result(release, None, {file.name: sha256}), file.name)
        self.hour += 1
        write_snapshot(self.own.root / "state", release, empty_state(), datetime(2027, 1, 1, self.hour, tzinfo=UTC))
        return DataRelease.parse(release)

    def promote(self, release: DataRelease) -> None:
        promote(release, self.own, self.record, self.promoted_dir)

    def held(self) -> list[str]:
        """The releases in the folder, and nothing else is there."""
        names = sorted(path.name for path in self.promoted_dir.iterdir())
        names.remove("current")
        return [name.removeprefix("wrfdb-").removesuffix(".sqlite") for name in names]

    def set_back(self, release: str) -> None:
        (self.promoted_dir / "current").unlink()
        (self.promoted_dir / "current").symlink_to(f"wrfdb-{release}.sqlite")


class TestPromote(PromotionCase):
    def test_promote_keeps_three_and_links_to_the_new_one(self):
        for n in range(1, 5):
            self.promote(self.commit(f"2026-12-22.{n}", objects=n))
        self.assertEqual(self.held(), ["2026-12-22.2", "2026-12-22.3", "2026-12-22.4"])
        link = self.promoted_dir / "current"
        self.assertEqual(os.readlink(link), "wrfdb-2026-12-22.4.sqlite")  # relative, for a mounted folder
        self.assertEqual(self.own.names("dbs/patches"), ["dbs/patches/wrfdb-2026-12-22.sqlite"])
        self.assertEqual(self.own.read("dbs/patches/wrfdb-2026-12-22.sqlite"), link.read_bytes())
        self.promote(self.commit("2027-01-05.1"))
        self.assertEqual(len(self.own.names("dbs/patches")), 2)

    def test_promote_is_a_copy(self):
        """The file in storage can expire, and the one in the cache be cleaned up."""
        self.promote(self.commit("2026-12-22.1"))
        for name in self.own.names("dbs/releases") + self.own.names("dbs/patches"):
            self.assertEqual((self.own.root / name).stat().st_nlink, 1)

    def test_promote_can_be_interrupted_anywhere(self):
        for n in (1, 2, 3):
            self.promote(self.commit(f"2026-12-22.{n}"))
        release = self.commit("2026-12-22.4")
        for where in (
            mock.patch.object(promotion, "fetch_database", side_effect=OSError("x")),
            mock.patch.object(promotion, "_replace", side_effect=OSError("x")),
            mock.patch.object(FolderStorage, "replace", side_effect=OSError("x")),
            mock.patch.object(promotion, "_drop_old", side_effect=OSError("x")),
            mock.patch.object(Path, "symlink_to", side_effect=OSError("x")),
            mock.patch.object(Record, "finish", side_effect=OSError("x")),
        ):
            with where, self.assertRaisesRegex(PromotionError, "2026-12-22.4 is committed, but .* not finished: x"):
                self.promote(release)
            self.assertEqual(pending(self.record, self.own), release)
            self.assertTrue((self.promoted_dir / "current").is_file())
        self.promote(release)
        self.assertIsNone(pending(self.record, self.own))
        self.assertEqual(self.held(), ["2026-12-22.2", "2026-12-22.3", "2026-12-22.4"])
        self.assertEqual(len(self.record.entries()), 4)

    def test_promote_keeps_the_one_it_replaces_after_a_rollback(self):
        for n in (1, 2, 3):
            self.promote(self.commit(f"2026-12-22.{n}"))
        self.set_back("2026-12-22.1")
        self.promote(self.commit("2026-12-22.4"))
        self.assertEqual(self.held(), ["2026-12-22.1", "2026-12-22.3", "2026-12-22.4"])

    def test_promote_refuses_what_the_gate_did_not_examine(self):
        self.promote(self.commit("2026-12-22.1"))
        release = self.commit("2026-12-22.2")
        write_database(self.temp_dir / release.file_name, {"Module": 7})
        shutil.copyfile(self.temp_dir / release.file_name, self.own.root / "dbs" / "releases" / release.file_name)
        with self.assertRaisesRegex(PromotionError, "than the one that passed the gate"):
            self.promote(release)
        self.assertEqual(live(self.promoted_dir), "wrfdb-2026-12-22.1.sqlite")


class TestPending(PromotionCase):
    def test_pending_is_the_last_committed_without_a_record(self):
        self.assertIsNone(pending(self.record, self.own))
        write_snapshot(self.own.root / "state", "import", empty_state())
        self.assertIsNone(pending(self.record, self.own))
        self.commit("2026-12-22.9")
        release = self.commit("2026-12-22.10")
        self.assertEqual(pending(self.record, self.own), release)
        self.promote(release)
        self.assertIsNone(pending(self.record, self.own))

    def test_pending_ignores_what_was_not_committed(self):
        self.record.announce(Result("2026-12-22.1", None, {"a": "b"}), "a")
        self.assertIsNone(pending(self.record, self.own))
        self.assertEqual(self.record.promoted(), [])

    def test_lost_record_is_made_again(self):
        """A new machine has storage, but neither the record nor the databases."""
        release = self.commit("2026-12-22.1")
        self.record.file.unlink()
        self.assertEqual(pending(self.record, self.own), release)
        with mock.patch.object(promotion.logger, "warning") as mock_warning:
            self.promote(release)
        mock_warning.assert_called_once()
        (entry,) = self.record.entries()
        self.assertEqual((entry.release, entry.accepted), ("2026-12-22.1", None))


class TestProductionRelease(PromotionCase):
    def test_production_release_is_the_last_promoted(self):
        self.assertIsNone(production_release(self.record, self.own))
        release = self.commit("2026-12-22.1")
        with self.assertRaisesRegex(PromotionError, "has no promotion: run `promote`"):
            production_release(self.record, self.own)
        self.promote(release)
        self.commit("2026-12-22.2")
        self.assertEqual(production_release(self.record, self.own), release)

    def test_unreadable_record_is_an_error(self):
        self.record.file.parent.mkdir(parents=True)
        for text in ("[", json.dumps([{"release": "2026-12-22.1"}])):
            self.record.file.write_text(text)
            with self.assertRaisesRegex(PromotionError, "cannot be read"):
                production_release(self.record, self.own)


if __name__ == "__main__":
    unittest.main()
