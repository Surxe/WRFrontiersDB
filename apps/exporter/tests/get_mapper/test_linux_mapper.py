import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from pathlib import Path
from wrfdb_exporter.mapper import linux_mapper


class TestBuildLaunchCmd(unittest.TestCase):
    """Test cases for _build_launch_cmd."""

    def setUp(self):
        self.exe = Path("/game/WRFrontiers-Win64-Shipping.exe")

    def test_non_headless_is_bare_umu_run(self):
        cmd = linux_mapper._build_launch_cmd(self.exe, headless=False)
        self.assertEqual(cmd, ["umu-run", str(self.exe)])

    @patch('shutil.which', return_value="/usr/games/gamescope")
    def test_headless_wraps_in_gamescope(self, _mock_which):
        cmd = linux_mapper._build_launch_cmd(self.exe, headless=True)
        # gamescope --backend headless ... -- umu-run <exe>
        self.assertEqual(cmd[0], "gamescope")
        self.assertIn("--backend", cmd)
        self.assertEqual(cmd[cmd.index("--backend") + 1], "headless")
        # The umu-run invocation is passed through after the '--' separator.
        sep = cmd.index("--")
        self.assertEqual(cmd[sep + 1:], ["umu-run", str(self.exe)])

    @patch('shutil.which', return_value=None)
    def test_headless_without_gamescope_raises(self, _mock_which):
        with self.assertRaises(FileNotFoundError):
            linux_mapper._build_launch_cmd(self.exe, headless=True)


class TestExistingMapperFile(unittest.TestCase):
    """main() with the mapper file already there."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.mapper = Path(tmp.name) / "2026-08-22.usmap"
        self.mapper.write_text("usmap")
        self.options = SimpleNamespace(output_mapper_file=self.mapper, force_get_mapper=False,
                                       wine_prefix=None, proton_path=None)

    def test_is_kept_and_nothing_is_launched(self):
        with patch.object(linux_mapper, "deploy_ue4ss") as deploy, patch("subprocess.Popen") as popen:
            self.assertEqual(linux_mapper.main(self.options), self.mapper)
        deploy.assert_not_called()
        popen.assert_not_called()

    def test_force_makes_it_again(self):
        """It goes on to the next step, which needs the Wine and Proton paths."""
        self.options.force_get_mapper = True
        with self.assertRaisesRegex(ValueError, "WINE_PREFIX, PROTON_PATH must be set"):
            linux_mapper.main(self.options)


if __name__ == '__main__':
    unittest.main()
