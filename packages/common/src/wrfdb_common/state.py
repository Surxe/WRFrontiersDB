"""Reads and writes state snapshots (ADR-0012): `<UTC time>-<source>.tar.gz`, one JSON file for
each state table. A snapshot is written once and never changed; the latest has the highest name.

A run must never start from less than the full state, so a snapshot that lacks a table, or has
one of a newer format than this code knows, raises `StateError`.
"""

import gzip
import io
import json
import re
import tarfile
from collections.abc import Mapping
from datetime import UTC, datetime
from pathlib import Path

from pydantic import ValidationError
from wrfdb_models.state import STATE_TABLES, StateTable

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
    if texts.keys() != STATE_TABLES.keys():
        raise StateError(f"{file}: tables that differ from this code's: {sorted(texts.keys() ^ STATE_TABLES.keys())}")
    return {name: table_from_json(name, texts[name]) for name in STATE_TABLES}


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
