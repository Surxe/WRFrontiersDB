import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest import mock

from wrfdb_common.profiles import Bucket, Folder, Profile
from wrfdb_common.state import StateError, write_snapshot
from wrfdb_common.storage import BucketStorage
from wrfdb_models.release import ENVIRONMENTS, Environment

from wrfdb_orchestrator import release_state
from wrfdb_orchestrator.release_state import Stores, fetch_latest, next_release, open_stores, store_snapshot

from state_fixture import empty_state


def _at(hour: int) -> datetime:
    return datetime(2027, 1, 1, hour, tzinfo=UTC)


class ReleaseStateCase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp_dir = Path(temp.name)
        self.databases_dir = self.temp_dir / "databases"
        self.stores = open_stores(self._profile("production"))
        self.state_dir = self.databases_dir / "production" / "state"

    def _profile(self, environment: Environment) -> Profile:
        own, production = (Folder(self.databases_dir / name) for name in (environment, "production"))
        return Profile(environment, own, Folder(self.temp_dir / "assets" / environment), production)


class TestFetchLatest(ReleaseStateCase):
    def test_fetch_latest_takes_the_highest_name(self):
        write_snapshot(self.state_dir, "2026-12-22.1", empty_state(), _at(2))
        write_snapshot(self.state_dir, "import", empty_state(), _at(1))
        (self.state_dir / "zzz.tar.gz").touch()
        file = fetch_latest(self.stores.production, self.temp_dir)
        self.assertEqual(file.name, "20270101T020000Z-2026-12-22.1.tar.gz")

    def test_fetch_latest_does_not_fall_back_to_an_older_one(self):
        write_snapshot(self.state_dir, "import", empty_state(), _at(1))
        (self.state_dir / "20270101T020000Z-2026-12-22.1.tar.gz").touch()
        with self.assertRaises(StateError):
            fetch_latest(self.stores.production, self.temp_dir)


class TestNextRelease(ReleaseStateCase):
    def _next(self, *names: str, environment: Environment = "production") -> str:
        for name in names:
            file = self.databases_dir / "production" / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.touch()
        return str(next_release(self.stores.own, "2026-12-22", environment))

    def test_next_release_starts_at_one(self):
        self.assertEqual(self._next("state/20270101T000000Z-import.tar.gz"), "2026-12-22.1")

    def test_next_release_counts_as_a_number_and_per_game_version(self):
        names = [f"dbs/releases/wrfdb-2026-12-22.{n}.sqlite" for n in (2, 9, 10)]
        self.assertEqual(self._next(*names, "dbs/releases/wrfdb-2026-12-22-1.30.sqlite"), "2026-12-22.11")

    def test_next_release_remembers_an_expired_database(self):
        names = ["state/20270101T000000Z-2026-12-22.7.tar.gz", "dbs/releases/wrfdb-2026-12-22.3.sqlite"]
        self.assertEqual(self._next(*names), "2026-12-22.8")

    def test_next_release_is_marked_outside_production(self):
        for environment in ("staging", "dev"):
            name = f"dbs/releases/wrfdb-2026-12-22.1-{environment}.sqlite"
            self.assertEqual(self._next(name, environment=environment), f"2026-12-22.2-{environment}")


class TestStoreSnapshot(ReleaseStateCase):
    def setUp(self):
        super().setUp()
        self.copies_dir = self.temp_dir / "copies"
        self.started_from = write_snapshot(self.state_dir, "import", empty_state(), _at(1))

    def _store(self, hour: int, started_from: Path | None = None, stores: Stores | None = None) -> str:
        snapshot = write_snapshot(self.temp_dir / "made", "2026-12-22.1", empty_state(), _at(hour))
        return store_snapshot(stores or self.stores, snapshot, started_from or self.started_from, self.copies_dir)

    def _other_state(self, hour: int) -> Path:
        state = {**empty_state()}
        state["canaries"] = state["canaries"].model_copy(update={"searches": {}})
        return write_snapshot(self.state_dir, "canaries", state, _at(hour))

    def test_store_snapshot_keeps_three_copies(self):
        for hour in range(2, 7):
            self._store(hour)
        self.assertEqual(
            sorted(file.name[:11] for file in self.copies_dir.iterdir()), ["20270101T04", "20270101T05", "20270101T06"]
        )
        self.assertEqual(len(self.stores.own.names("state")), 6)

    def test_store_snapshot_refuses_when_another_writer_was_first(self):
        self._other_state(2)
        with self.assertRaisesRegex(StateError, "did not start from the latest"):
            self._store(3)
        self.assertEqual(len(self.stores.own.names("state")), 2)
        self.assertFalse(self.copies_dir.exists())

    def test_store_snapshot_refuses_a_name_that_is_not_the_latest(self):
        with self.assertRaisesRegex(StateError, "would not be the latest"):
            self._store(0)

    def test_store_snapshot_of_staging_does_not_depend_on_its_own(self):
        staging = open_stores(self._profile("staging"))
        self._store(2, stores=staging)
        self._other_state(3)
        self._store(4, stores=staging)
        self.assertEqual(len(staging.own.names("state")), 2)


class TestOpenStores(ReleaseStateCase):
    def test_open_stores_reads_productions_state_everywhere(self):
        for environment in ENVIRONMENTS:
            stores = open_stores(self._profile(environment))
            self.assertEqual(str(stores.production), str(self.databases_dir / "production"))
            self.assertEqual(str(stores.own), str(self.databases_dir / environment))

    def test_open_stores_of_staging_has_its_own_credentials(self):
        own, production = Bucket("wrfdb-staging-databases"), Bucket("wrfdb-production-databases")
        profile = Profile("staging", own, Bucket("wrfdb-staging-assets"), production)
        with (
            mock.patch.object(release_state, "_own_client", lambda: "own"),
            mock.patch.object(release_state, "_production_client", lambda: "read-only"),
        ):
            stores = open_stores(profile)
        opened = [(s.client, s.bucket) for s in (stores.own, stores.production) if isinstance(s, BucketStorage)]
        self.assertEqual(opened, [("own", own.name), ("read-only", production.name)])


if __name__ == "__main__":
    unittest.main()
