"""The Exporter's mapper step: when it runs apps/mapper, and with what."""

import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from wrfdb_exporter import paths, run


class TestMapperStep(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.mapper_file = Path(tmp.name) / "2026-08-22.usmap"
        self.mapper_file.write_text("usmap")
        self.options = SimpleNamespace(
            steam_game_download_dir=Path("/game"),
            output_mapper_file=self.mapper_file,
            force_get_mapper=False,
            wine_prefix=None,
            proton_path=None,
            headless=True,
        )
        # run.main() sets the module's logger.
        logger = patch.object(run, "logger", create=True)
        logger.start()
        self.addCleanup(logger.stop)
        make = patch("wrfdb_mapper.mapper.make_mapping_file", return_value=self.mapper_file)
        self.mock_make = make.start()
        self.addCleanup(make.stop)

    def test_an_existing_file_is_kept_and_nothing_is_launched(self):
        self.assertEqual(run.run_mapper_creation(self.options), self.mapper_file)
        self.mock_make.assert_not_called()

    def test_force_needs_the_wine_and_proton_paths(self):
        self.options.force_get_mapper = True
        with self.assertRaisesRegex(ValueError, "WINE_PREFIX, PROTON_PATH must be set"):
            run.get_mapper_file(self.options)

    def test_force_makes_it_again_with_the_exporters_own_folders(self):
        """The server has UE4SS, and its launcher log, in apps/exporter."""
        self.options.force_get_mapper = True
        self.options.wine_prefix, self.options.proton_path = Path("/prefix"), Path("/proton")
        self.assertEqual(run.run_mapper_creation(self.options), str(self.mapper_file))
        self.mock_make.assert_called_once_with(
            game_dir=Path("/game"),
            output_file=self.mapper_file,
            ue4ss_dir=paths.APP_DIR / "src" / "mapper" / "ue4ss",
            wine_prefix=Path("/prefix"),
            proton_dir=Path("/proton"),
            log_file=paths.APP_DIR / "logs" / "umu-run.log",
            headless=True,
        )

    def test_a_failure_fails_the_step(self):
        self.options.force_get_mapper = True
        self.options.wine_prefix, self.options.proton_path = Path("/prefix"), Path("/proton")
        self.mock_make.side_effect = TimeoutError("no dump")
        self.assertIsNone(run.run_mapper_creation(self.options))


if __name__ == "__main__":
    unittest.main()
