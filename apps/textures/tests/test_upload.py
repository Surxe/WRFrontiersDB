import contextlib
import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from botocore.exceptions import EndpointConnectionError

from wrfdb_textures import __main__ as command
from wrfdb_textures.upload import AssetBucket, AssetFolder, UploadError, upload


class FakeStorage:
    """A bucket, as far as `upload` uses one. It lists two names on a page."""

    def __init__(self):
        self.held = {}
        self.fails = False

    def get_paginator(self, operation: str):
        assert operation == "list_objects_v2"
        return self

    def paginate(self, Bucket: str):
        names = sorted(self.held)
        if not names:
            yield {}
        for i in range(0, len(names), 2):
            yield {"Contents": [{"Key": name} for name in names[i : i + 2]]}

    def put_object(self, Bucket: str, Key: str, Body, **headers):
        if self.fails:
            raise EndpointConnectionError(endpoint_url="https://storage.test")
        assert Key not in self.held, "overwritten"
        self.held[Key] = (Body.read(), headers)


class UploadCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.assets = Path(folder.name)
        self.storage = FakeStorage()

    def write(self, *names: str) -> None:
        for name in names:
            file = self.assets / "files" / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(name)

    def upload(self):
        return upload(AssetBucket(self.storage, "bucket"), self.assets / "files")


class TestUpload(UploadCase):
    def test_file_has_content_type_and_is_cached_for_a_year(self):
        self.write("textures/a.1.webp")
        self.upload()
        content, headers = self.storage.held["textures/a.1.webp"]
        self.assertEqual(content, b"textures/a.1.webp")
        self.assertEqual(headers, {"ContentType": "image/webp", "CacheControl": "public, max-age=31536000, immutable"})

    def test_only_new_names_are_sent(self):
        self.write("a.png", "b.json", "c.glb", "d.bin", "e.webp")
        self.assertEqual(self.upload().files, 5)
        self.write("f.webp")
        done = self.upload()
        self.assertEqual((done.files, done.bytes, done.held), (1, len("f.webp"), 5))

    def test_unknown_kind_of_file_stops_before_anything_is_sent(self):
        self.write("a.png", "b.txt")
        with self.assertRaisesRegex(UploadError, ".txt"):
            self.upload()
        self.assertEqual(self.storage.held, {})

    def test_empty_folder_stops(self):
        with self.assertRaises(UploadError):
            self.upload()

    def test_folder_gets_only_new_names(self):
        self.write("textures/a.1.webp", "b.json")
        store = AssetFolder(self.assets / "store")
        self.assertEqual(upload(store, self.assets / "files").files, 2)
        self.assertEqual((self.assets / "store" / "textures" / "a.1.webp").read_text(), "textures/a.1.webp")
        (self.assets / "store" / ".c.png.partial").touch()
        self.write("c.png")
        done = upload(store, self.assets / "files")
        self.assertEqual((done.files, done.held), (1, 2))


class TestCommand(UploadCase):
    def setUp(self):
        super().setUp()
        stores = {
            "DATABASES_STORE": "bucket:wrfdb-staging-databases",
            "ASSETS_STORE": "bucket:wrfdb-staging-assets",
            "PRODUCTION_DATABASES_STORE": "bucket:wrfdb-production-databases",
        }
        for patcher in (
            mock.patch.object(command, "AssetStorageSettings", mock.Mock()),
            mock.patch.object(command, "connect", lambda *_: self.storage),
            mock.patch.dict(os.environ, stores),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def run_command(self, profile: str = "staging") -> tuple[int, str]:
        with contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(out):
            code = command.main(
                ["upload", "--assets", str(self.assets), "--root", str(self.assets), "--profile", profile]
            )
        return code, out.getvalue()

    def test_unfinished_conversion_is_not_uploaded(self):
        self.write("a.png")
        code, text = self.run_command()
        self.assertEqual((code, self.storage.held), (1, {}))
        self.assertIn("not a finished output", text)

    def test_failed_upload_gives_exit_code_1(self):
        self.write("a.png")
        (self.assets / "assets.json").write_text("{}")
        self.storage.fails = True
        self.assertEqual(self.run_command()[0], 1)
        self.storage.fails = False
        self.assertEqual(self.run_command()[0], 0)

    def test_another_environments_bucket_is_refused(self):
        self.write("a.png")
        (self.assets / "assets.json").write_text("{}")
        code, text = self.run_command("production")
        self.assertEqual((code, self.storage.held), (1, {}))
        self.assertIn("but production's is", text)

    def test_folder_needs_no_credentials(self):
        self.write("a.png")
        (self.assets / "assets.json").write_text("{}")
        os.environ.update(DATABASES_STORE="folder:databases/dev", ASSETS_STORE="folder:assets/dev")
        self.assertEqual(self.run_command("dev")[0], 0)
        self.assertTrue((self.assets / "assets" / "dev" / "a.png").is_file())
        self.assertEqual(self.storage.held, {})


if __name__ == "__main__":
    unittest.main()
