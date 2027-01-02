"""The state a data release starts from, its id, and storing the state it leaves (ADR-0012, ADR-0015).

Every function here needs the pipeline lock (`Workspaces.locked`), so that no other writer comes
between reading what is stored and acting on it.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from wrfdb_common.profiles import Destination, Folder, Profile
from wrfdb_common.settings import AssetStorageSettings, DatabaseStorageSettings, ProductionStateSettings
from wrfdb_common.state import NAME, StateError, read_snapshot
from wrfdb_common.storage import BucketStorage, FolderStorage, Storage, connect
from wrfdb_models.release import DataRelease, Environment

STATE = "state"
RELEASES = "dbs/releases"

KEPT_COPIES = 3

# What holds a release id: a snapshot's name or a database's. A snapshot can have another source.
_SNAPSHOT_OF = re.compile(r"\d{8}T\d{6}Z-(.+)\.tar\.gz", re.ASCII)
_DATABASE_OF = re.compile(r"wrfdb-(.+)\.sqlite", re.ASCII)


@dataclass(frozen=True)
class Stores:
    """Where an environment's releases go, and where its state comes from."""

    own: Storage
    production: Storage
    """The same one in production. The others only read it (ADR-0012, decision 10)."""


def open_stores(profile: Profile) -> Stores:
    own = _open(profile.databases, _own_client)
    if profile.environment == "production":
        return Stores(own, own)
    return Stores(own, _open(profile.production_databases, _production_client))


def open_assets(profile: Profile) -> Storage:
    return _open(profile.assets, _assets_client)


def _open(destination: Destination, client: Callable[[], Any]) -> Storage:
    if isinstance(destination, Folder):
        return FolderStorage(destination.path)
    return BucketStorage(client(), destination.name)


def _own_client() -> Any:
    settings = DatabaseStorageSettings()  # pyright: ignore[reportCallIssue] - its fields come from files
    return connect(
        settings.storage_endpoint,
        settings.databases_key_id.get_secret_value(),
        settings.databases_secret_key.get_secret_value(),
    )


def _assets_client() -> Any:
    settings = AssetStorageSettings()  # pyright: ignore[reportCallIssue] - its fields come from files
    return connect(
        settings.storage_endpoint,
        settings.assets_key_id.get_secret_value(),
        settings.assets_secret_key.get_secret_value(),
    )


def _production_client() -> Any:
    settings = ProductionStateSettings()  # pyright: ignore[reportCallIssue] - its fields come from files
    return connect(
        settings.storage_endpoint,
        settings.production_databases_key_id.get_secret_value(),
        settings.production_databases_secret_key.get_secret_value(),
    )


def latest_name(storage: Storage) -> str:
    """The latest snapshot's name in storage. None at all is an error: no run starts from empty."""
    names = [name for name in storage.names(STATE) if NAME.fullmatch(Path(name).name)]
    if not names:
        raise StateError(f"no state snapshot in {storage}")
    return max(names)


def fetch_latest(storage: Storage, into_dir: Path) -> Path:
    """Gets the latest snapshot, and reads it whole to be sure that this code can."""
    name = latest_name(storage)
    file = into_dir / Path(name).name
    file.write_bytes(storage.read(name))
    read_snapshot(file)
    return file


def next_release(storage: Storage, game_version: str, environment: Environment) -> DataRelease:
    """One more than the highest number stored for the game version (G-0015-2).

    The databases alone would not do: they expire, and the number would be given out again. The
    snapshots do not (in production).
    """
    first = DataRelease(game_version, 1, environment)
    stored = (*_releases(storage, STATE, _SNAPSHOT_OF), *_releases(storage, RELEASES, _DATABASE_OF))
    highest = max((release.n for release in stored if release.game_version == first.game_version), default=0)
    return DataRelease(game_version, highest + 1, environment)


def current_release(production: Storage) -> DataRelease | None:
    """Production's latest release whose state was stored, or None before the first one.

    A stored database alone does not count: its Site build can still have failed (ADR-0014).
    """
    return max(_releases(production, STATE, _SNAPSHOT_OF), key=lambda release: release.order, default=None)


def _releases(storage: Storage, folder: str, pattern: re.Pattern[str]) -> Iterator[DataRelease]:
    for name in storage.names(folder):
        if match := pattern.fullmatch(Path(name).name):
            try:
                yield DataRelease.parse(match[1])
            except ValueError:
                continue  # of an import or a command, not of a release


def store_snapshot(stores: Stores, snapshot: Path, started_from: Path, copies_dir: Path | None) -> str:
    """Stores a run's new snapshot, and keeps the latest ones in `copies_dir`. Can be repeated.

    `started_from`: the snapshot the run was given. If production's latest is another one by now,
    storing this one would undo what that one added.
    """
    read_snapshot(snapshot)
    name = f"{STATE}/{snapshot.name}"
    if not NAME.fullmatch(snapshot.name):
        raise StateError(f"not a snapshot name: {snapshot.name}")
    if stores.own is stores.production:
        latest = latest_name(stores.own)
        if latest != name:
            if stores.own.read(latest) != started_from.read_bytes():
                raise StateError(f"the run did not start from the latest snapshot, {latest}: run it again")
            if latest > name:
                raise StateError(f"{name} would not be the latest snapshot: {latest} is later")
    stores.own.put(name, snapshot)
    if copies_dir is not None:
        FolderStorage(copies_dir).put(snapshot.name, snapshot)
        copies = sorted(f for f in copies_dir.iterdir() if NAME.fullmatch(f.name))
        for old in copies[:-KEPT_COPIES]:
            old.unlink()
    return name
