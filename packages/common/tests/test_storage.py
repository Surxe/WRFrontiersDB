import contextlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from botocore.exceptions import ClientError, EndpointConnectionError

from wrfdb_common.storage import BucketStorage, FolderStorage, Storage, StorageError, connect


class FakeClient:
    """A bucket, as far as `BucketStorage` uses one. It lists one name on a page."""

    def __init__(self):
        self.held = {}

    def get_paginator(self, operation: str):
        assert operation == "list_objects_v2"
        return self

    def paginate(self, Bucket: str, Prefix: str = ""):
        yield {}
        for name in reversed(self.held):
            if name.startswith(Prefix):
                yield {"Contents": [{"Key": name}]}

    def get_object(self, Bucket: str, Key: str):
        if Key not in self.held:
            raise ClientError(
                {"Error": {"Code": "NoSuchKey"}, "ResponseMetadata": {"HTTPStatusCode": 404}}, "GetObject"
            )
        return {"Body": io.BytesIO(self.held[Key])}

    def put_object(self, Bucket: str, Key: str, Body, IfNoneMatch: str | None = None):
        assert IfNoneMatch in ("*", None)
        if IfNoneMatch and Key in self.held:
            error = {"Error": {"Code": "PreconditionFailed"}, "ResponseMetadata": {"HTTPStatusCode": 412}}
            raise ClientError(error, "PutObject")
        self.held[Key] = Body.read()


class StorageTests:
    """What both kinds of storage do."""

    storage: Storage
    temp_dir: Path

    def _put(self, name: str, text: str) -> None:
        file = self.temp_dir / "file"
        file.write_text(text)
        self.storage.put(name, file)

    def test_names_are_of_the_folder_only(self):
        for name in ("state/b", "state/a", "dbs/releases/c", "state-copies/d"):
            self._put(name, name)
        self.assertEqual(self.storage.names("state"), ["state/a", "state/b"])
        self.assertEqual(self.storage.names("none"), [])
        self.assertEqual(self.storage.read("state/b"), b"state/b")
        self.assertEqual(self.storage.all_names(), ["dbs/releases/c", "state-copies/d", "state/a", "state/b"])

    def test_put_never_overwrites(self):
        self._put("state/a", "one")
        self._put("state/a", "one")  # a repeated upload is fine
        with self.assertRaisesRegex(StorageError, "never overwritten"):
            self._put("state/a", "two")
        self.assertEqual(self.storage.read("state/a"), b"one")

    def test_replace_overwrites(self):
        file = self.temp_dir / "file"
        for text in ("one", "two"):
            file.write_text(text)
            self.storage.replace("dbs/patches/a", file)
        self.assertEqual(self.storage.read("dbs/patches/a"), b"two")
        self.assertEqual(self.storage.all_names(), ["dbs/patches/a"])

    def test_read_of_a_missing_name_is_an_error(self):
        with self.assertRaises(StorageError):
            self.storage.read("state/a")


class TestFolderStorage(StorageTests, unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp_dir = Path(temp.name)
        self.storage = FolderStorage(self.temp_dir / "storage")

    def test_unfinished_file_is_not_listed(self):
        (self.temp_dir / "storage" / "state").mkdir(parents=True)
        (self.temp_dir / "storage" / "state" / ".a.partial").touch()
        self.assertEqual(self.storage.names("state"), [])
        self.assertEqual(self.storage.all_names(), [])
        self._put("state/a", "one")
        self.assertEqual([f.name for f in (self.temp_dir / "storage" / "state").iterdir()], ["a"])


class TestBucketStorage(StorageTests, unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp_dir = Path(temp.name)
        self.client = FakeClient()
        self.storage = BucketStorage(self.client, "bucket")

    def test_unreachable_storage_is_an_error(self):
        unreachable = EndpointConnectionError(endpoint_url="https://storage.test")
        with mock.patch.object(self.client, "put_object", side_effect=unreachable):
            with self.assertRaises(StorageError):
                self._put("state/a", "one")


class TestConnect(unittest.TestCase):
    def test_no_checksum_that_r2_does_not_support(self):
        client = connect("https://storage.test", "key-id", "secret-key")
        sent = {}
        client.meta.events.register("before-send.s3.PutObject", lambda request, **_: sent.update(request.headers))
        with mock.patch("botocore.httpsession.URLLib3Session.send", side_effect=InterruptedError):
            with contextlib.suppress(Exception):
                client.put_object(Bucket="bucket", Key="a", Body=b"a", IfNoneMatch="*")
        self.assertIn("Authorization", sent)
        self.assertIn("If-None-Match", sent)
        self.assertEqual([name for name in sent if "checksum" in name.lower()], [])


if __name__ == "__main__":
    unittest.main()
