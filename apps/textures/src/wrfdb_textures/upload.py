"""Uploads what storage does not hold yet (ADR-0020, G-0020-9).

A name holds the hash of the content, so a name that is there needs no comparison, and nothing is
ever overwritten or deleted.
"""

from abc import ABC, abstractmethod
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from wrfdb_common.storage import CONNECTIONS, FolderStorage

CACHE_CONTROL = "public, max-age=31536000, immutable"
CONTENT_TYPES = {
    ".bin": "application/octet-stream",
    ".glb": "model/gltf-binary",
    ".json": "application/json",
    ".png": "image/png",
    ".webp": "image/webp",
}


class UploadError(Exception):
    pass


@dataclass(frozen=True)
class Uploaded:
    files: int
    bytes: int
    held: int
    """Files that were there already."""


class AssetStore(ABC):
    @abstractmethod
    def held_names(self) -> set[str]: ...

    @abstractmethod
    def add(self, name: str, file: Path) -> None: ...


class AssetFolder(AssetStore):
    """Takes the place of a bucket in dev, which never writes to one (ADR-0008, G-0008-1)."""

    def __init__(self, root: Path) -> None:
        self.storage = FolderStorage(root)

    def __str__(self) -> str:
        return str(self.storage)

    def held_names(self) -> set[str]:
        root = self.storage.root
        # A hidden file is what a stopped copy left.
        return {f.relative_to(root).as_posix() for f in root.rglob("*") if f.is_file() and not f.name.startswith(".")}

    def add(self, name: str, file: Path) -> None:
        self.storage.put(name, file)


class AssetBucket(AssetStore):
    def __init__(self, client: Any, bucket: str) -> None:
        self.client = client
        self.bucket = bucket

    def __str__(self) -> str:
        return f"bucket {self.bucket}"

    def held_names(self) -> set[str]:
        pages = self.client.get_paginator("list_objects_v2").paginate(Bucket=self.bucket)
        return {held["Key"] for page in pages for held in page.get("Contents", [])}

    def add(self, name: str, file: Path) -> None:
        with file.open("rb") as body:
            self.client.put_object(
                Bucket=self.bucket,
                Key=name,
                Body=body,
                ContentType=CONTENT_TYPES[file.suffix],
                CacheControl=CACHE_CONTROL,
            )


def upload(store: AssetStore, files_dir: Path) -> Uploaded:
    """A stopped upload is finished by running it again."""
    files = {f.relative_to(files_dir).as_posix(): f for f in sorted(files_dir.rglob("*")) if f.is_file()}
    if not files:
        raise UploadError(f"{files_dir} has no files")
    if unknown := {f.suffix for f in files.values()} - set(CONTENT_TYPES):
        raise UploadError(f"no content type for {', '.join(sorted(unknown))}")
    new = sorted(set(files) - store.held_names())

    def put(name: str) -> int:
        store.add(name, files[name])
        return files[name].stat().st_size

    pool = ThreadPoolExecutor(CONNECTIONS)
    try:
        sent = sum(pool.map(put, new))
    finally:
        pool.shutdown(cancel_futures=True)  # after an error, do not send the rest
    return Uploaded(files=len(new), bytes=sent, held=len(files) - len(new))
