import json
import tarfile
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path

from wrfdb_models.state import STATE_TABLES

from wrfdb_common.state import StateError, latest_snapshot, read_snapshot, table_from_json, write_snapshot

DOCUMENTS = {
    "build_codes": {"registry": {"format": 1, "root_socket": "chassis", "sockets": {}, "modules": {}}},
    "robot_releases": {"robots": {}},
    "patch_manifests": {"patches": {"1": {"version": "2026-12-22-1", "buildid": None, "patch_released_at_utc": None}}},
    "slug_history": {"types": {}},
    "discount_weeks": {"weeks": {}},
    "news_posts": {"posts": {"272@1": {"title": "Größe"}}},
    "prediction_history": {"accuracy": {}, "weeks": {}},
}
STATE = {name: table_from_json(name, json.dumps({"format": 1, **d})) for name, d in DOCUMENTS.items()}
NOON, ONE = (datetime(2026, 12, 31, hour, tzinfo=UTC) for hour in (12, 13))


class TestSnapshot(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def test_what_is_written_is_read(self):
        file = write_snapshot(self.folder, "2026-12-22.1", STATE, NOON)
        self.assertEqual(file.name, "20261231T120000Z-2026-12-22.1.tar.gz")
        self.assertEqual(read_snapshot(file), STATE)

    def test_same_state_gives_the_same_bytes(self):
        a, b = (write_snapshot(self.folder, "import", STATE, now) for now in (NOON, ONE))
        self.assertEqual(a.read_bytes(), b.read_bytes())

    def test_snapshot_is_never_overwritten(self):
        write_snapshot(self.folder, "import", STATE, NOON)
        with self.assertRaises(FileExistsError):
            write_snapshot(self.folder, "import", STATE, NOON)

    def test_latest_has_the_highest_name(self):
        latest = write_snapshot(self.folder, "a", STATE, ONE)
        write_snapshot(self.folder, "b", STATE, NOON)
        (self.folder / "zzz.tar.gz").touch()
        self.assertEqual(latest_snapshot(self.folder), latest)

    def test_no_snapshot_is_an_error(self):
        with self.assertRaises(StateError):
            latest_snapshot(self.folder)

    def test_snapshot_without_every_table_is_neither_written_nor_read(self):
        partial = {name: table for name, table in STATE.items() if name != "slug_history"}
        with self.assertRaisesRegex(StateError, "slug_history"):
            write_snapshot(self.folder, "import", partial)
        file = self.folder / "partial.tar.gz"
        with tarfile.open(file, "w:gz"):
            pass
        with self.assertRaisesRegex(StateError, "slug_history"):
            read_snapshot(file)

    def test_damaged_snapshot_is_an_error(self):
        file = write_snapshot(self.folder, "import", STATE, NOON)
        file.write_bytes(file.read_bytes()[:-40])
        with self.assertRaises(StateError):
            read_snapshot(file)


class TestTableFromJson(unittest.TestCase):
    def test_newer_or_missing_format_is_refused(self):
        for table_format in ({"format": 2}, {}):
            with self.assertRaisesRegex(StateError, "robot_releases: format"):
                table_from_json("robot_releases", json.dumps({"robots": {}, **table_format}))

    def test_unknown_field_is_refused(self):
        with self.assertRaisesRegex(StateError, "extra"):
            table_from_json("robot_releases", json.dumps({"format": 1, "robots": {}, "extra": 1}))

    def test_every_table_is_covered_here(self):
        self.assertEqual(DOCUMENTS.keys(), STATE_TABLES.keys())
