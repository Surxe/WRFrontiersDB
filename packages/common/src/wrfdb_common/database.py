"""Opens a release's database for reading (ADR-0009). `apps/db-build` writes it."""

import sqlite3
from contextlib import closing
from pathlib import Path

SCHEMA_VERSION = 2
"""Raised with every change to `apps/db-build`'s schema.sql that a reader can notice."""
MIN_SQLITE_VERSION = "3.38"
"""The first with `->>` always there (ADR-0009, G-0009-1)."""


class DatabaseError(Exception):
    pass


def check_sqlite() -> None:
    try:
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("""SELECT '{"a": 1}' ->> '$.a'""")
    except sqlite3.Error as e:
        raise DatabaseError(f"SQLite {sqlite3.sqlite_version} is too old, {MIN_SQLITE_VERSION} is needed") from e


def open_database(file: Path, *, any_schema: bool = False) -> sqlite3.Connection:
    """Read-only, without locks or side files (G-0009-4). Raises DatabaseError for a file that is
    not a finished database of this code's schema. `any_schema`: to compare with an older release."""
    check_sqlite()
    db = None
    try:
        db = sqlite3.connect(f"{file.resolve().as_uri()}?mode=ro&immutable=1", uri=True)
        meta = dict(db.execute("SELECT key, value FROM meta"))
        if "complete" not in meta:
            raise DatabaseError(f"{file}: only partly written")
        if not any_schema and meta.get("schema_version") != str(SCHEMA_VERSION):
            raise DatabaseError(
                f"{file}: schema version {meta.get('schema_version')}, but this code reads {SCHEMA_VERSION}"
            )
    except (sqlite3.Error, DatabaseError) as e:
        if db is not None:
            db.close()
        raise e if isinstance(e, DatabaseError) else DatabaseError(f"{file}: {e}") from e
    return db
