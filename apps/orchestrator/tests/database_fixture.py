"""Databases with only the tables that the gate reads, and a stand-in for the `database` stage.

As a command it writes what `apps/db-build` does: database_fixture.py <release> <state snapshot>.
"""

import json
import shutil
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

from wrfdb_common.database import SCHEMA_VERSION

HASH = "0123456789abcdef"


def write_database(file: Path, objects: dict[str, int], schema_version: int = SCHEMA_VERSION, data: str = "{}") -> None:
    """`objects`: type to how many. It names one image, with one copy, and one model."""
    file.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(file)) as db:
        db.execute("CREATE TABLE meta (key, value)")
        db.executemany(
            "INSERT INTO meta VALUES (?, ?)",
            {
                "schema_version": str(schema_version),
                "release": file.stem.removeprefix("wrfdb-"),
                "complete": "1",
            }.items(),
        )
        db.execute("CREATE TABLE objects (id, type, data)")
        db.executemany(
            "INSERT INTO objects VALUES (?, ?, ?)", ((f"{t}{i}", t, data) for t, n in objects.items() for i in range(n))
        )
        db.execute("CREATE TABLE textures (path, hash, copy_128, copy_512)")
        db.execute("INSERT INTO textures VALUES ('/icon', ?, 1, 0)", (HASH,))
        db.execute("CREATE TABLE files (path, hash)")
        db.execute("INSERT INTO files VALUES ('Models/Gun.json', ?)", (HASH,))
        db.commit()


ASSETS = [f"textures/icon.{HASH}.png", f"textures/icon.{HASH}.webp", f"textures/icon.{HASH}.128.webp"] + [
    f"Models/Gun.{HASH}.json"
]


def write_assets(folder: Path) -> None:
    for name in ASSETS:
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        (folder / name).touch()


if __name__ == "__main__":
    release, state_file = sys.argv[1:]
    state = f"20270101T120000Z-{release}.tar.gz"
    write_database(Path("database") / f"wrfdb-{release}.sqlite", {"Module": 3})
    (Path("database") / "state").mkdir()
    shutil.copyfile(state_file, Path("database") / "state" / state)
    failed = {"images": ["no file of /gone"]} if Path("../../bad-images").exists() else {}
    report = {
        "release": release,
        "database": f"wrfdb-{release}.sqlite",
        "state": state,
        "failed": failed,
        "notes": {"robots": ["VB_New is new"]},
        "state_changes": {
            "slug_history": {"entries": 9, "added": 2, "changed": 1, "removed": 0},
            "news_posts": {"entries": 5, "added": 0, "changed": 0, "removed": 0},
        },
    }
    (Path("database") / "report.json").write_text(json.dumps(report))
