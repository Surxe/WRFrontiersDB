import io
import json
import tarfile
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path

from wrfdb_models.state import ADDED_LATER, STATE_TABLES

from wrfdb_common.state import (
    Changes,
    StateError,
    changes,
    latest_snapshot,
    lost_entries,
    read_snapshot,
    table_from_json,
    write_snapshot,
)

DOCUMENTS = {
    "build_codes": {"registry": {"format": 1, "root_socket": "chassis", "sockets": {}, "modules": {}}},
    "robot_releases": {"robots": {}},
    "patch_manifests": {"patches": {"1": {"version": "2026-12-22-1", "buildid": None, "patch_released_at_utc": None}}},
    "slug_history": {"types": {}},
    "discount_weeks": {"weeks": {}},
    "news_posts": {"posts": {"272@1": {"title": "Größe"}}},
    "prediction_history": {"accuracy": {}, "weeks": {}},
    "canaries": {"searches": {}, "build_codes": {}},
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

    def test_table_added_after_the_snapshot_is_filled_in(self):
        file = write_snapshot(self.folder, "import", STATE, NOON)
        with tarfile.open(file) as archive:
            contents = {m.name: archive.extractfile(m).read() for m in archive if m.name != "canaries.json"}
        with tarfile.open(file, "w:gz") as archive:
            for name, data in contents.items():
                member = tarfile.TarInfo(name)
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))
        self.assertEqual(read_snapshot(file), {**STATE, "canaries": ADDED_LATER["canaries"]})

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


class TestChanges(unittest.TestCase):
    def test_entries_are_counted_per_table(self):
        week = {"ends": "2026-12-08", "items": ["A"], "announced": None, "level_discount": None}

        def state(weeks):
            table = table_from_json("discount_weeks", json.dumps({"format": 1, "weeks": weeks}))
            return {**STATE, "discount_weeks": table}

        before = state({"2026-12-01": week, "2026-12-08": week, "2026-12-15": week})
        after = state({"2026-12-01": week, "2026-12-08": {**week, "items": ["B"]}, "2026-12-22": week})
        found = changes(before, after)
        self.assertEqual(found["discount_weeks"], Changes(entries=3, added=1, changed=1, removed=1))
        self.assertEqual(found["patch_manifests"], Changes(entries=1, added=0, changed=0, removed=0))
        self.assertEqual(changes(None, after)["discount_weeks"].added, 3)


class TestLostEntries(unittest.TestCase):
    def state(self, name: str, document: dict):
        return {**STATE, name: table_from_json(name, json.dumps({"format": 1, **document}))}

    def test_only_tables_that_grow_count(self):
        self.assertEqual(lost_entries(STATE, self.state("news_posts", {"posts": {}})), ["news_posts: posts 272@1"])
        self.assertEqual(lost_entries(self.state("news_posts", {"posts": {}}), STATE), [])
        self.assertEqual(lost_entries(STATE, self.state("patch_manifests", {"patches": {}})), [])

    def test_object_keeps_every_slug_it_had(self):
        def state(current, *previous):
            record = {"current": current, "previous": previous}
            return self.state("slug_history", {"types": {"Module": {"Gun": record}}})

        self.assertEqual(lost_entries(state("b", "a"), state("c", "a", "b")), [])
        self.assertEqual(lost_entries(state("b", "a"), state("c", "a")), ["slug_history: Module Gun, its slug b"])
