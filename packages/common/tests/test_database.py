import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from wrfdb_common.database import SCHEMA_VERSION, DatabaseError, open_database


class TestOpenDatabase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.file = Path(folder.name) / "a release #1.sqlite"

    def write(self, meta: dict[str, str]) -> None:
        with closing(sqlite3.connect(self.file)) as db:
            db.execute("CREATE TABLE meta (key TEXT, value TEXT)")
            db.executemany("INSERT INTO meta VALUES (?, ?)", meta.items())
            db.commit()

    def test_finished_database_opens_read_only(self):
        self.write({"schema_version": str(SCHEMA_VERSION), "complete": "1"})
        with closing(open_database(self.file)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM meta").fetchone(), (2,))
            with self.assertRaises(sqlite3.OperationalError):
                db.execute("DELETE FROM meta")

    def test_partly_written_database_is_refused(self):
        self.write({"schema_version": str(SCHEMA_VERSION)})
        with self.assertRaisesRegex(DatabaseError, "partly written"):
            open_database(self.file)

    def test_other_schema_version_is_refused(self):
        self.write({"schema_version": str(SCHEMA_VERSION + 1), "complete": "1"})
        with self.assertRaisesRegex(DatabaseError, "schema version"):
            open_database(self.file)
        open_database(self.file, any_schema=True).close()

    def test_missing_file_is_refused_and_not_made(self):
        with self.assertRaises(DatabaseError):
            open_database(self.file)
        self.assertFalse(self.file.exists())

    def test_other_file_is_refused(self):
        self.file.write_text("not a database, but long enough to be read as one" * 20)
        with self.assertRaises(DatabaseError):
            open_database(self.file)


if __name__ == "__main__":
    unittest.main()
