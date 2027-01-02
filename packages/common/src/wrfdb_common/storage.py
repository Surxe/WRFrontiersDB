"""Files by name, in a folder or in a bucket (ADR-0012, ADR-0015). Nothing is overwritten,
except with `replace`.

Needs the extra `storage` (boto3).
"""

import os
import shutil
from abc import ABC, abstractmethod
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

CONNECTIONS = 16


class StorageError(Exception):
    pass


class Storage(ABC):
    """Names are relative, with `/` between folders: `state/<snapshot>`."""

    @abstractmethod
    def names(self, folder: str) -> list[str]:
        """The full names of what is in a folder, sorted. Empty when there is no such folder."""

    @abstractmethod
    def all_names(self) -> list[str]:
        """The full names of everything in storage, sorted."""

    @abstractmethod
    def read(self, name: str) -> bytes: ...

    @abstractmethod
    def _create(self, name: str, file: Path) -> bool:
        """False when the name is taken, and then nothing was written."""

    def put(self, name: str, file: Path) -> None:
        """Can be repeated: the same content under the same name is fine, other content an error."""
        if not self._create(name, file) and self.read(name) != file.read_bytes():
            raise StorageError(f"{self} holds another {name}, which is never overwritten")

    @abstractmethod
    def replace(self, name: str, file: Path) -> None:
        """Overwrites what has the name. Only for the one database kept per game version, whose last
        build counts (ADR-0015, G-0015-1)."""


class FolderStorage(Storage):
    def __init__(self, root: Path) -> None:
        self.root = root

    def __str__(self) -> str:
        return str(self.root)

    def names(self, folder: str) -> list[str]:
        return self._found(self.root / folder, "*")

    def all_names(self) -> list[str]:
        return self._found(self.root, "**/*")

    def _found(self, folder: Path, pattern: str) -> list[str]:
        with self._errors():
            # A hidden file is an unfinished one.
            found = [f for f in folder.glob(pattern) if f.is_file() and not f.name.startswith(".")]
        return sorted(f.relative_to(self.root).as_posix() for f in found)

    def read(self, name: str) -> bytes:
        with self._errors():
            return (self.root / name).read_bytes()

    def _create(self, name: str, file: Path) -> bool:
        target = self.root / name
        unfinished = target.with_name(f".{target.name}.partial")
        with self._errors():
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                shutil.copyfile(file, unfinished)
                os.link(unfinished, target)  # unlike a rename, it fails when the target exists
            except FileExistsError:
                return False
            finally:
                unfinished.unlink(missing_ok=True)
        return True

    def replace(self, name: str, file: Path) -> None:
        target = self.root / name
        unfinished = target.with_name(f".{target.name}.partial")
        with self._errors():
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                shutil.copyfile(file, unfinished)
                unfinished.replace(target)
            finally:
                unfinished.unlink(missing_ok=True)

    @contextmanager
    def _errors(self) -> Iterator[None]:
        try:
            yield
        except OSError as e:
            raise StorageError(f"{self}: {e}") from e


class BucketStorage(Storage):
    def __init__(self, client: Any, bucket: str) -> None:
        self.client = client
        self.bucket = bucket

    def __str__(self) -> str:
        return f"bucket {self.bucket}"

    def names(self, folder: str) -> list[str]:
        return self._found(Prefix=f"{folder}/")

    def all_names(self) -> list[str]:
        return self._found()

    def _found(self, **options: str) -> list[str]:
        with self._errors():
            pages = self.client.get_paginator("list_objects_v2").paginate(Bucket=self.bucket, **options)
            return sorted(held["Key"] for page in pages for held in page.get("Contents", []))

    def read(self, name: str) -> bytes:
        with self._errors():
            return self.client.get_object(Bucket=self.bucket, Key=name)["Body"].read()

    def _create(self, name: str, file: Path) -> bool:
        with self._errors(), file.open("rb") as body:
            try:
                self.client.put_object(Bucket=self.bucket, Key=name, Body=body, IfNoneMatch="*")
            except ClientError as e:
                # Also when a first try was stored but its answer got lost: `put` compares.
                if e.response.get("ResponseMetadata", {}).get("HTTPStatusCode") == 412:
                    return False
                raise
        return True

    def replace(self, name: str, file: Path) -> None:
        with self._errors(), file.open("rb") as body:
            self.client.put_object(Bucket=self.bucket, Key=name, Body=body)

    @contextmanager
    def _errors(self) -> Iterator[None]:
        try:
            yield
        except (BotoCoreError, ClientError) as e:
            raise StorageError(f"{self}: {e}") from e


def connect(endpoint: str, key_id: str, secret_key: str) -> Any:
    """An S3 client with the settings that R2 needs."""
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        region_name="auto",
        aws_access_key_id=key_id,
        aws_secret_access_key=secret_key,
        config=Config(
            max_pool_connections=CONNECTIONS,
            retries={"mode": "standard", "max_attempts": 5},
            # By default boto3 adds a CRC32, which R2 does not list as supported for a whole object.
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )
