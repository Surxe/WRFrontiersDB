"""Uploads what storage does not hold yet (ADR-0020, G-0020-9).

A name holds the hash of the content, so a name that is there needs no comparison, and nothing is
ever overwritten or deleted.
"""

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from wrfdb_common.storage import CONNECTIONS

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


def held_names(client: Any, bucket: str) -> Iterator[str]:
    for page in client.get_paginator("list_objects_v2").paginate(Bucket=bucket):
        for held in page.get("Contents", []):
            yield held["Key"]


def upload(client: Any, bucket: str, files_dir: Path) -> Uploaded:
    """A stopped upload is finished by running it again."""
    files = {f.relative_to(files_dir).as_posix(): f for f in sorted(files_dir.rglob("*")) if f.is_file()}
    if not files:
        raise UploadError(f"{files_dir} has no files")
    if unknown := {f.suffix for f in files.values()} - set(CONTENT_TYPES):
        raise UploadError(f"no content type for {', '.join(sorted(unknown))}")
    new = sorted(set(files) - set(held_names(client, bucket)))

    def put(name: str) -> int:
        with files[name].open("rb") as body:
            client.put_object(
                Bucket=bucket,
                Key=name,
                Body=body,
                ContentType=CONTENT_TYPES[files[name].suffix],
                CacheControl=CACHE_CONTROL,
            )
        return files[name].stat().st_size

    pool = ThreadPoolExecutor(CONNECTIONS)
    try:
        sent = sum(pool.map(put, new))
    finally:
        pool.shutdown(cancel_futures=True)  # after an error, do not send the rest
    return Uploaded(files=len(new), bytes=sent, held=len(files) - len(new))
