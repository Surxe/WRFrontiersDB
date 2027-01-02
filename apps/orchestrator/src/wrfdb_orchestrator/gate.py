"""The swap gate: decides whether a candidate database may go live (ADR-0014).

`apps/db-build` checks the file it builds and names what failed in `report.json`. Here are the
checks that compare the candidate with production or with storage (G-0014-3):

    assets    every image, model and map it names is in the environment's own store
    objects   no type lost more than 10% and more than 5 of its objects, or all of them (G-0014-4)
    version   it is not older than production's release
    state     nothing that only ever grows has lost an entry (ADR-0012, decision 7)

The Site build, the last check, comes with promotion (G-0014-2). The result is written beside the
candidate, and holds for that very candidate only.
"""

from __future__ import annotations

import getpass
import hashlib
import json
import sqlite3
import tempfile
from collections.abc import Iterable
from contextlib import closing
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from wrfdb_common.database import DatabaseError, open_database
from wrfdb_common.state import lost_entries, read_snapshot
from wrfdb_common.storage import Storage
from wrfdb_models.assets import file_name, texture_names
from wrfdb_models.release import DataRelease

from wrfdb_orchestrator.release_state import RELEASES, current_release

LOST_SHARE = 0.10
LOST_OBJECTS = 5


class GateError(Exception):
    pass


@dataclass(frozen=True)
class Candidate:
    """What a finished run left in its workspace."""

    release: DataRelease
    database: Path
    snapshot: Path
    """The new state."""
    started_from: Path
    """The state snapshot the run was given."""
    lock_file: Path
    """DVC's record of what made it."""
    result_file: Path
    """Where the gate's result goes."""
    report: dict[str, Any]
    """Of `apps/db-build`."""

    def hashes(self) -> dict[str, str]:
        return {file.name: _sha256(file) for file in (self.database, self.snapshot)}


@dataclass
class Result:
    release: str
    compared_with: str | None
    """Production's release; None when it has none yet."""
    files: dict[str, str]
    """The candidate's files, with their hashes."""
    failed: dict[str, list[str]] = field(default_factory=dict)
    """Check to what is wrong, also when it was accepted."""
    objects: dict[str, dict[str, list[str]]] = field(default_factory=dict)
    """Type to the ids `added`, `removed` and `changed` since production's release; only types with any."""
    accepted: list[str] = field(default_factory=list)
    accepted_by: str | None = None
    notes: dict[str, list[str]] = field(default_factory=dict)

    @property
    def blocked_by(self) -> list[str]:
        return [check for check in self.failed if check not in self.accepted]

    def fail(self, check: str, found: Iterable[str]) -> None:
        self._add(self.failed, check, found)

    def note(self, subject: str, found: Iterable[str]) -> None:
        self._add(self.notes, subject, found)

    @staticmethod
    def _add(to: dict[str, list[str]], name: str, found: Iterable[str]) -> None:
        if lines := list(found):
            to.setdefault(name, []).extend(lines)


def run_gate(candidate: Candidate, production: Storage, assets: Storage, accept: Iterable[str] = ()) -> Result:
    """Runs every check and writes the result. `accept`: failed checks that the maintainer lets through."""
    candidate.result_file.unlink(missing_ok=True)
    current = current_release(production)
    result = Result(str(candidate.release), str(current) if current else None, candidate.hashes())
    for check, found in candidate.report["failed"].items():
        result.fail(check, found)
    for subject, found in candidate.report["notes"].items():
        result.note(subject, found)

    with closing(open_database(candidate.database)) as db:
        result.fail("assets", _missing_assets(db, assets))
        if current is None:
            result.note("production", ["it has no release yet: nothing to compare with"])
        else:
            result.fail("version", _older(candidate.release, current))
            _compare_objects(db, current, production, result)
    result.fail("state", lost_entries(read_snapshot(candidate.started_from), read_snapshot(candidate.snapshot)))

    accepted = sorted(set(accept))
    if needless := [check for check in accepted if check not in result.failed]:
        raise GateError(f"--accept {', '.join(needless)}: no such check failed; failed: {', '.join(result.failed)}")
    if accepted:
        result.accepted, result.accepted_by = accepted, getpass.getuser()
    unfinished = candidate.result_file.with_name(candidate.result_file.name + ".partial")
    unfinished.write_text(json.dumps(asdict(result), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    unfinished.replace(candidate.result_file)
    return result


def require_passed(candidate: Candidate) -> None:
    """Raises unless the gate has let exactly this candidate through."""
    try:
        result = Result(**json.loads(candidate.result_file.read_text(encoding="utf-8")))
    except FileNotFoundError as e:
        raise GateError(f"{candidate.release} has not been through the gate") from e
    except (OSError, ValueError, TypeError) as e:
        raise GateError(f"{candidate.result_file}: {e}") from e
    if result.files != candidate.hashes():
        raise GateError(f"the gate's last result is of another candidate, {result.release}: run the gate again")
    if result.blocked_by:
        raise GateError(f"{candidate.release} is blocked by: {', '.join(result.blocked_by)}")


def store_candidate(candidate: Candidate, own: Storage) -> str:
    """Stores the database and, before it, the record of what made it. Can be repeated."""
    name = f"{RELEASES}/{candidate.database.name}"
    own.put(name.removesuffix(".sqlite") + ".dvc.lock", candidate.lock_file)
    own.put(name, candidate.database)
    return name


def _missing_assets(db: sqlite3.Connection, assets: Storage) -> list[str]:
    held = set(assets.all_names())
    named = []
    for path, content_hash, copy_128, copy_512 in db.execute("SELECT path, hash, copy_128, copy_512 FROM textures"):
        copies = [size for size, there in ((128, copy_128), (512, copy_512)) if there]
        named += texture_names(path, content_hash, copies)
    named += [file_name(path, content_hash) for path, content_hash in db.execute("SELECT path, hash FROM files")]
    return [f"{name} is not in {assets}" for name in named if name not in held]


def _older(candidate: DataRelease, current: DataRelease) -> list[str]:
    # Staging and dev count on their own, so their numbers say nothing beside production's.
    if candidate.environment != "production":
        older = DataRelease(candidate.game_version, 1).is_older_than(DataRelease(current.game_version, 1))
    else:
        older = candidate.is_older_than(current)
    return [f"{candidate} is older than production's {current}"] if older else []


def _compare_objects(db: sqlite3.Connection, current: DataRelease, production: Storage, result: Result) -> None:
    name = f"{RELEASES}/{current.file_name}"
    if name not in production.names(RELEASES):
        result.fail("objects", [f"cannot be compared: {production} does not hold {name}"])
        return
    with tempfile.TemporaryDirectory() as temp:
        file = Path(temp) / current.file_name
        file.write_bytes(production.read(name))
        # Of any schema, or no release that changes the schema could pass.
        with closing(open_database(file, any_schema=True)) as production_db:
            before = _objects(production_db)
    after = _objects(db)
    for type_name, old in before.items():
        now = len(after.get(type_name, {}))
        lost = len(old) - now
        if now == 0 or (lost > LOST_OBJECTS and lost > len(old) * LOST_SHARE):
            result.fail("objects", [f"{type_name}: {now}, and {len(old)} in production's {current}"])
    result.note("new types", sorted(after.keys() - before.keys()))
    for type_name in sorted(before.keys() | after.keys()):
        old, new = before.get(type_name, {}), after.get(type_name, {})
        found = {
            "added": sorted(new.keys() - old.keys()),
            "removed": sorted(old.keys() - new.keys()),
            "changed": sorted(i for i in old.keys() & new.keys() if old[i] != new[i]),
        }
        if any(found.values()):
            result.objects[type_name] = found


def _objects(db: sqlite3.Connection) -> dict[str, dict[str, str]]:
    """Type to id to the object's JSON."""
    found: dict[str, dict[str, str]] = {}
    try:
        for type_name, object_id, data in db.execute("SELECT type, id, data FROM objects"):
            found.setdefault(type_name, {})[object_id] = data
    except sqlite3.Error as e:
        raise DatabaseError(f"objects cannot be read: {e}") from e
    return found


def _sha256(file: Path) -> str:
    with file.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()
