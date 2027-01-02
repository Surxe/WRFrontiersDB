"""The mapper with a stand-in for umu-run: the game itself is never launched."""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from usmap_files import A_DUMP, THE_SAME_DUMP

from wrfdb_mapper import mapper
from wrfdb_mapper.__main__ import main
from wrfdb_mapper.usmap import canonical

APP_DIR = Path(__file__).resolve().parents[1]

# Does what the game does as far as the mapper can tell: a mapping file in its own folder.
DUMPS = """#!/bin/sh
echo "launched $1 with prefix $WINEPREFIX and proton $PROTONPATH"
cp "$DUMP" "$(dirname "$1")/5.4-WRFrontiers.usmap"
"""
DUMPS_NOTHING = "#!/bin/sh\nexit 3\n"


class TestBuildLaunchCmd(unittest.TestCase):
    """Test cases for _build_launch_cmd."""

    def setUp(self):
        self.exe = Path("/game/WRFrontiers-Win64-Shipping.exe")

    def test_non_headless_is_bare_umu_run(self):
        cmd = mapper._build_launch_cmd(self.exe, headless=False)
        self.assertEqual(cmd, ["umu-run", str(self.exe)])

    @patch("shutil.which", return_value="/usr/games/gamescope")
    def test_headless_wraps_in_gamescope(self, _mock_which):
        cmd = mapper._build_launch_cmd(self.exe, headless=True)
        # gamescope --backend headless ... -- umu-run <exe>
        self.assertEqual(cmd[0], "gamescope")
        self.assertIn("--backend", cmd)
        self.assertEqual(cmd[cmd.index("--backend") + 1], "headless")
        # The umu-run invocation is passed through after the '--' separator.
        sep = cmd.index("--")
        self.assertEqual(cmd[sep + 1 :], ["umu-run", str(self.exe)])

    @patch("shutil.which", return_value=None)
    def test_headless_without_gamescope_raises(self, _mock_which):
        with self.assertRaises(FileNotFoundError):
            mapper._build_launch_cmd(self.exe, headless=True)


class TestCommand(unittest.TestCase):
    """`python -m wrfdb_mapper`, from its arguments to the file it writes."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.win64_dir = self.dir / "game" / mapper._WIN64_REL
        self.win64_dir.mkdir(parents=True)
        (self.win64_dir / "WRFrontiers-Win64-Shipping.exe").touch()
        self.ue4ss_dir = self.dir / "ue4ss"
        self.ue4ss_dir.mkdir()
        for name in ("UE4SS.dll", "dwmapi.dll"):
            (self.ue4ss_dir / name).write_text(name)
        self.out = self.dir / "mapper" / "game.usmap"
        self.log_file = self.dir / "logs" / "umu-run.log"

    def run_mapper(self, umu_run: str, dump: bytes = A_DUMP) -> int:
        bin_dir = self.dir / "bin"
        bin_dir.mkdir(exist_ok=True)
        (self.dir / "dump").write_bytes(dump)
        (bin_dir / "umu-run").write_text(umu_run)
        (bin_dir / "umu-run").chmod(0o755)
        args = {
            "--game-dir": self.dir / "game",
            "--ue4ss-dir": self.ue4ss_dir,
            "--wine-prefix": "/prefix",
            "--proton-dir": "/proton",
            "--out": self.out,
            "--log-file": self.log_file,
        }
        with (
            patch.dict(os.environ, {"PATH": f"{bin_dir}:{os.environ['PATH']}", "DUMP": str(self.dir / "dump")}),
            patch.object(mapper, "_POLL_INTERVAL", 0.05),
        ):
            return main(["--no-headless", *(str(part) for pair in args.items() for part in pair)])

    def test_writes_the_mapping_file(self):
        self.assertEqual(self.run_mapper(DUMPS), 0)
        self.assertEqual(self.out.read_bytes(), canonical(A_DUMP))
        self.assertTrue((self.win64_dir / "dwmapi.dll").is_file())
        self.assertIn("with prefix /prefix and proton /proton", self.log_file.read_text())

    def test_replaces_an_existing_file(self):
        self.out.parent.mkdir()
        self.out.write_text("old")
        self.assertEqual(self.run_mapper(DUMPS), 0)
        self.assertEqual(self.out.read_bytes(), canonical(A_DUMP))

    def test_two_launches_give_the_same_bytes(self):
        self.assertEqual(self.run_mapper(DUMPS, A_DUMP), 0)
        first = self.out.read_bytes()
        self.assertEqual(self.run_mapper(DUMPS, THE_SAME_DUMP), 0)
        self.assertEqual(self.out.read_bytes(), first)

    def test_asks_for_native_types_only(self):
        self.assertEqual(self.run_mapper(DUMPS), 0)
        script = self.win64_dir / "Mods" / "USMapAutoStart" / "Scripts" / "main.lua"
        self.assertIn("DumpUSMAP(false)", script.read_text())

    def test_a_dump_cut_short_keeps_the_existing_file(self):
        self.out.parent.mkdir()
        self.out.write_text("old")
        self.assertEqual(self.run_mapper(DUMPS, A_DUMP[:-1]), 1)
        self.assertEqual(self.out.read_text(), "old")

    def test_waits_until_the_dump_is_complete(self):
        slowly = """#!/bin/sh
file="$(dirname "$1")/game.usmap"
head -c 40 "$DUMP" > "$file"
sleep 0.5
cp "$DUMP" "$file"
exec sleep 60
"""
        self.assertEqual(self.run_mapper(slowly), 0)
        self.assertEqual(self.out.read_bytes(), canonical(A_DUMP))

    def test_an_earlier_dump_does_not_count(self):
        (self.win64_dir / "stale.usmap").write_text("stale")
        self.assertEqual(self.run_mapper(DUMPS_NOTHING), 1)
        self.assertFalse(self.out.exists())

    def test_without_the_game_it_stops(self):
        (self.win64_dir / "WRFrontiers-Win64-Shipping.exe").unlink()
        self.assertEqual(self.run_mapper(DUMPS), 1)

    def test_without_ue4ss_it_stops(self):
        (self.ue4ss_dir / "dwmapi.dll").unlink()
        self.assertEqual(self.run_mapper(DUMPS), 1)

    def test_a_game_that_never_dumps_is_ended(self):
        with patch.object(mapper, "_DUMP_TIMEOUT", 0.2):
            self.assertEqual(self.run_mapper("#!/bin/sh\nexec sleep 60\n"), 1)
        self.assertFalse(self.out.exists())

    def test_runs_as_a_module(self):
        out = subprocess.run(
            [sys.executable, "-m", "wrfdb_mapper", "--help"], cwd=APP_DIR, capture_output=True, text=True
        )
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("usage:", out.stdout)


if __name__ == "__main__":
    unittest.main()
