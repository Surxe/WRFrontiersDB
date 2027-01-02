"""Reads and writes state snapshots (ADR-0012): `<UTC time>-<source>.tar.gz`, one JSON file for
each state table. A snapshot is written once and never changed; the latest has the highest name.

A run must never start from less than the full state, so a snapshot that lacks a table, or has
one of a newer format than this code knows, raises `StateError`. Only a table of `ADDED_LATER`
may be absent: the snapshot can be older than the table.
"""

import gzip
import io
import json
import re
import tarfile
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pydantic import ValidationError
from wrfdb_models.state import ADDED_LATER, STATE_TABLES, StateTable

type State = Mapping[str, StateTable]
"""Table name to table, for every name in STATE_TABLES."""

NAME = re.compile(r"\d{8}T\d{6}Z-[\w.-]+\.tar\.gz", re.ASCII)


class StateError(Exception):
    pass


def table_from_json(name: str, text: str | bytes) -> StateTable:
    model = STATE_TABLES[name]
    try:
        found = json.loads(text).get("format")
        known = model.model_fields["format"].default
        if not isinstance(found, int) or found > known:
            raise StateError(f"{name}: format {found!r}, but this code knows up to {known}")
        return model.model_validate_json(text)
    except (ValidationError, ValueError, AttributeError) as e:
        raise StateError(f"{name}: {e}") from e


def read_snapshot(file: Path) -> State:
    texts = {}
    try:
        with tarfile.open(file, "r:gz") as archive:
            for member in archive:
                content = archive.extractfile(member)
                if content is not None:
                    texts[member.name.removesuffix(".json")] = content.read()
    except (OSError, EOFError, tarfile.TarError) as e:
        raise StateError(f"{file}: {e}") from e
    differing = (texts.keys() ^ STATE_TABLES.keys()) - (ADDED_LATER.keys() - texts.keys())
    if differing:
        raise StateError(f"{file}: tables that differ from this code's: {sorted(differing)}")
    return {
        name: table_from_json(name, texts[name]) if name in texts else ADDED_LATER[name].model_copy(deep=True)
        for name in STATE_TABLES
    }


def write_snapshot(folder: Path, source: str, state: State, now: datetime | None = None) -> Path:
    """`source`: the data release id, or the name of the command that writes it."""
    if state.keys() != STATE_TABLES.keys():
        raise StateError(f"not every table, or unknown ones: {sorted(state.keys() ^ STATE_TABLES.keys())}")
    file = folder / f"{(now or datetime.now(UTC)):%Y%m%dT%H%M%SZ}-{source}.tar.gz"
    if not NAME.fullmatch(file.name):
        raise StateError(f"not a snapshot name: {file.name}")
    buffer = io.BytesIO()
    # Without times and owners, the same state gives the same bytes.
    with gzip.GzipFile(fileobj=buffer, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w") as archive:
            for name in STATE_TABLES:
                data = (state[name].model_dump_json(indent=1) + "\n").encode()
                member = tarfile.TarInfo(f"{name}.json")
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))
    folder.mkdir(parents=True, exist_ok=True)
    with file.open("xb") as f:
        f.write(buffer.getvalue())
    return file


def latest_snapshot(folder: Path) -> Path:
    files = [f for f in folder.glob("*.tar.gz") if NAME.fullmatch(f.name)]
    if not files:
        raise StateError(f"no state snapshot in {folder}")
    return max(files, key=lambda f: f.name)


GROW_ONLY = ("build_codes", "slug_history", "discount_weeks", "news_posts")


@dataclass(frozen=True)
class Changes:
    entries: int
    """How many there are now."""
    added: int
    changed: int
    removed: int


def _entries(table: StateTable) -> dict[str, Any]:
    document = table.model_dump(exclude={"format"})
    if "registry" in document:
        document = {k: document["registry"][k] for k in ("sockets", "modules")}
    if "types" in document:
        document = document["types"]
    return {f"{group} {key}": value for group, found in document.items() for key, value in found.items()}


def changes(before: State | None, after: State) -> dict[str, Changes]:
    """Table name to what happened to its entries, for the run report (ADR-0012, decision 9)."""
    found = {}
    for name, table in after.items():
        new, old = _entries(table), _entries(before[name]) if before else {}
        found[name] = Changes(
            entries=len(new),
            added=len(new.keys() - old.keys()),
            changed=sum(key in old and old[key] != value for key, value in new.items()),
            removed=len(old.keys() - new.keys()),
        )
    return found


def lost_entries(before: State, after: State) -> list[str]:
    """What the tables that only ever grow no longer hold (ADR-0012, decision 7). An entry may
    change, but an object keeps every slug it ever had."""
    lost = []
    for name in GROW_ONLY:
        old, new = _entries(before[name]), _entries(after[name])
        lost += [f"{name}: {key}" for key in old if key not in new]
        if name == "slug_history":
            for key in old.keys() & new.keys():
                gone = {old[key]["current"], *old[key]["previous"]} - {new[key]["current"], *new[key]["previous"]}
                lost += [f"{name}: {key}, its slug {slug}" for slug in sorted(gone)]
    return lost
