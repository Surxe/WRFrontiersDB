"""Promotion: makes a passed release the live one on this machine (ADR-0014, G-0014-2).

    <WRF_ROOT>/promoted/<environment>/     the databases that services read (ADR-0015, G-0015-7):
        wrfdb-<release>.sqlite             the live one and the two before it
        current                            a relative link to the live one (ADR-0009, G-0009-4)
    <WRF_ROOT>/ops/promotions/<environment>.json     the record: every release promoted, in order

A release is committed when its state snapshot is stored. One that is committed and not recorded as
promoted is pending, and is promoted again until it is recorded. Nothing else ever moves `current`,
so one that was set back by hand stays as it is until the next release.

The Site's deployment and the services' reload are not here yet. Every function needs the pipeline
lock (`Workspaces.locked`).
"""

from __future__ import annotations

import hashlib
import json
import os
from collections.abc import Iterable
from dataclasses import asdict, dataclass, replace
from datetime import UTC, datetime
from pathlib import Path

from loguru import logger
from wrfdb_common.database import DatabaseError
from wrfdb_common.storage import Storage, StorageError
from wrfdb_models.release import DataRelease, Environment

from wrfdb_orchestrator.gate import Result
from wrfdb_orchestrator.release_state import fetch_database, last_committed, patch_name

KEPT_DATABASES = 3
CURRENT = "current"


class PromotionError(Exception):
    pass


@dataclass(frozen=True)
class Promotion:
    """One release in the record."""

    release: str
    sha256: str | None
    """Of the database that passed the gate. None, as is `accepted`, when the record was lost."""
    accepted: list[str] | None
    """The failed checks that the maintainer let through."""
    accepted_by: str | None
    promoted_at: str | None = None
    """None: passed the gate, and about to be promoted."""


class Record:
    """An environment's promotions. Operational state, outside git (ADR-0012, decision 12)."""

    def __init__(self, ops_dir: Path, environment: Environment) -> None:
        self.file = ops_dir / "promotions" / f"{environment}.json"

    def entries(self) -> list[Promotion]:
        try:
            return [Promotion(**entry) for entry in json.loads(self.file.read_text(encoding="utf-8"))]
        except FileNotFoundError:
            return []
        except (OSError, ValueError, TypeError) as e:
            raise PromotionError(f"the record of promotions cannot be read: {self.file}: {e}") from e

    def promoted(self) -> list[DataRelease]:
        """In the order of their promotion."""
        return [DataRelease.parse(entry.release) for entry in self.entries() if entry.promoted_at]

    def announce(self, result: Result, database: str) -> None:
        """Notes what a retry has to know, before the release is committed."""
        entries = [entry for entry in self.entries() if entry.promoted_at]
        if all(entry.release != result.release for entry in entries):
            new = Promotion(result.release, result.files[database], result.accepted, result.accepted_by)
            self._write([*entries, new])

    def finish(self, release: DataRelease) -> None:
        entries = [entry for entry in self.entries() if entry.release != str(release)]
        self._write([*entries, replace(self.announced(release), promoted_at=f"{datetime.now(UTC):%Y-%m-%dT%H:%M:%SZ}")])

    def announced(self, release: DataRelease) -> Promotion:
        known = (entry for entry in self.entries() if entry.release == str(release))
        return next(known, Promotion(str(release), None, None, None))

    def _write(self, entries: Iterable[Promotion]) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        text = json.dumps([asdict(entry) for entry in entries], indent=2) + "\n"
        unfinished = self.file.with_name(f".{self.file.name}.partial")
        unfinished.write_text(text, encoding="utf-8")
        _replace(unfinished, self.file)


def production_release(record: Record, production: Storage) -> DataRelease | None:
    """What the gate compares with: production's last promotion, or None before its first release."""
    if promoted := record.promoted():
        return promoted[-1]
    if committed := last_committed(production):
        # Without this the gate would compare with nothing, and say that all is well.
        raise PromotionError(
            f"{production} holds the state of {committed}, but {record.file} has no promotion: "
            "run `promote` for production first"
        )
    return None


def pending(record: Record, own: Storage) -> DataRelease | None:
    """The last committed release, if it was not promoted (ADR-0012, G-0012-6)."""
    committed = last_committed(own)
    return None if committed is None or committed in record.promoted() else committed


def live(promoted_dir: Path) -> str | None:
    """The name of the file that `current` points at."""
    try:
        return (promoted_dir / CURRENT).readlink().name
    except FileNotFoundError:
        return None


def promote(release: DataRelease, own: Storage, record: Record, promoted_dir: Path) -> None:
    """Every step can be repeated. Raises PromotionError when one failed: then run it again."""
    try:
        _promote(release, own, record, promoted_dir)
    except (OSError, DatabaseError, StorageError) as e:
        raise PromotionError(f"{release} is committed, but its promotion is not finished: {e}") from e


def _promote(release: DataRelease, own: Storage, record: Record, promoted_dir: Path) -> None:
    promoted_dir.mkdir(parents=True, exist_ok=True)
    target = promoted_dir / release.file_name
    unfinished = target.with_name(f".{target.name}.partial")
    # From storage: by the time of a retry the workspace can hold another run.
    fetch_database(own, release, unfinished)
    expected = record.announced(release).sha256
    if expected is None:
        logger.warning(f"{record.file} does not say what the gate examined or accepted for {release}")
    elif hashlib.sha256(unfinished.read_bytes()).hexdigest() != expected:
        raise PromotionError(f"{own} holds another database of {release} than the one that passed the gate")
    _replace(unfinished, target)
    own.replace(patch_name(release), target)

    before = live(promoted_dir)
    _drop_old(promoted_dir, record, [target.name, before])
    link = promoted_dir / f".{CURRENT}.partial"
    link.unlink(missing_ok=True)
    link.symlink_to(target.name)
    link.replace(promoted_dir / CURRENT)
    record.finish(release)
    logger.info(f"{release} is promoted: {promoted_dir / CURRENT} is {target.name}, and was {before or 'nothing'}")


def _drop_old(promoted_dir: Path, record: Record, in_use: list[str | None]) -> None:
    """Keeps the new database, the one it replaces and the latest others. The one it replaces is not
    always the last promoted: it can have been set back by hand."""
    order = [*in_use, *(release.file_name for release in reversed(record.promoted()))]
    held = [name for name in dict.fromkeys(order) if name and (promoted_dir / name).is_file()]
    for file in promoted_dir.glob("wrfdb-*.sqlite"):
        if file.name not in held[:KEPT_DATABASES]:
            file.unlink()
    for file in promoted_dir.glob(".wrfdb-*.partial"):
        file.unlink()


def _replace(unfinished: Path, target: Path) -> None:
    """A rename, with the content on the disk first: a power cut must not leave an empty file."""
    with unfinished.open("rb") as f:
        os.fsync(f.fileno())
    unfinished.replace(target)
