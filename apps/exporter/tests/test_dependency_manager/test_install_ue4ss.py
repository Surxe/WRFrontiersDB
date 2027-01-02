import io
import os
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from wrfdb_exporter import dependency_manager
from wrfdb_exporter.dependency_manager import DependencyManager, install_ue4ss


def _release_zip() -> bytes:
    """A zip laid out as UE4SS's releases are, large enough to pass for an archive."""
    content = io.BytesIO()
    with zipfile.ZipFile(content, "w") as zf:
        zf.writestr("dwmapi.dll", "proxy")
        zf.writestr("ue4ss/UE4SS.dll", "x" * 2000)
        zf.writestr("ue4ss/Mods/mods.txt", "")
    return content.getvalue()


class TestInstallUe4ss(unittest.TestCase):
    """Test cases for install_ue4ss function"""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(temp.name)
        self.ue4ss_dir = Path(temp.name) / "ue4ss"
        self.asked: list[str] = []
        self.zip = _release_zip()

        def fake_release(_self, url):
            self.asked.append(url)
            asset = {"name": "UE4SS_v4.0.0.zip", "browser_download_url": "https://example.com/UE4SS_v4.0.0.zip"}
            return {"tag_name": url.rsplit("/", 1)[1], "assets": [asset]}

        def fake_download(_self, url, output_path):
            output_path.write_bytes(self.zip)

        for name, fake in (("_get_json_from_url", fake_release), ("_download_file", fake_download)):
            patcher = patch.object(DependencyManager, name, fake)
            patcher.start()
            self.addCleanup(patcher.stop)

    def _install(self, release: str, force: bool = False) -> bool:
        return install_ue4ss(release, output_path=self.ue4ss_dir, force=force)

    def test_install_ue4ss_named_release(self):
        """It installs the tag it is given, flattened, and records it."""
        self.assertTrue(self._install("v4.0.0"))

        self.assertEqual(self.asked, ["https://api.github.com/repos/UE4SS-RE/RE-UE4SS/releases/tags/v4.0.0"])
        self.assertEqual((self.ue4ss_dir / "version.txt").read_text(), "v4.0.0")
        for name in ("dwmapi.dll", "UE4SS.dll", "Mods/mods.txt"):
            self.assertTrue((self.ue4ss_dir / name).is_file(), name)

    def test_install_ue4ss_same_release_is_not_downloaded_again(self):
        self._install("v4.0.0")
        self.assertTrue(self._install("v4.0.0"))
        self.assertEqual(len(self.asked), 1)

    def test_install_ue4ss_force_downloads_again(self):
        self._install("v4.0.0")
        self._install("v4.0.0", force=True)
        self.assertEqual(len(self.asked), 2)

    def test_install_ue4ss_other_release_replaces_the_installed_one(self):
        """Also the unpinned build that checkouts from before the option have."""
        self._install("experimental-latest")
        (self.ue4ss_dir / "stale.txt").touch()
        self._install("v4.0.0")
        self.assertEqual((self.ue4ss_dir / "version.txt").read_text(), "v4.0.0")
        self.assertFalse((self.ue4ss_dir / "stale.txt").exists())

    def test_main_ue4ss_failure_is_reported(self):
        with (
            patch.object(dependency_manager, "install_batch_export"),
            patch.object(dependency_manager, "install_depot_downloader"),
            patch.object(dependency_manager, "install_ue4ss", return_value=False) as mock_install,
        ):
            self.assertFalse(dependency_manager.main("v4.0.0"))
        mock_install.assert_called_once_with("v4.0.0", force=False)


if __name__ == "__main__":
    unittest.main()
