"""The Exporter with the options that the new pipeline's stages give it (dvc.yaml)."""

import argparse
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from optionsconfig import ArgumentWriter

from wrfdb_exporter import run
from wrfdb_exporter.options_schema import OPTIONS_SCHEMA
from wrfdb_exporter.steam import run_depot_downloader


class TestDownloadStage(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp_dir = Path(temp.name)
        (self.temp_dir / "manifest.txt").write_text("123")
        (self.temp_dir / "DepotDownloader").touch()
        environ = {k: v for k, v in os.environ.items() if not k.startswith("STEAM_")}
        for patcher in (
            patch.dict(os.environ, environ, clear=True),
            patch.object(run_depot_downloader, "DEPOT_DOWNLOADER_DIR", self.temp_dir),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def _run(self, *options: str) -> bool:
        parser = argparse.ArgumentParser()
        ArgumentWriter(schema=OPTIONS_SCHEMA).add_arguments(parser)
        args = parser.parse_args(["--should-download-steam-game", "true", "--manifest-id", "123", *options])
        return run.main(args, log_file=self.temp_dir / "log")

    def test_game_that_is_there_needs_no_login(self):
        self.assertTrue(self._run("--steam-game-download-dir", str(self.temp_dir)))

    def test_missing_option_fails_the_run_with_its_name(self):
        with patch.object(run.logger, "error") as mock_error:
            self.assertFalse(self._run())
        self.assertIn("STEAM_GAME_DOWNLOAD_DIR is required", mock_error.call_args_list[0].args[0])


if __name__ == "__main__":
    unittest.main()
