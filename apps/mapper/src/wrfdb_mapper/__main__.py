"""Launches the game once and writes its mapping file.

    python -m wrfdb_mapper --game-dir <folder> --ue4ss-dir <folder> \\
        --wine-prefix <folder> --proton-dir <folder> --out <file.usmap>

It always makes the file again. The exit code is 1 when there is no new one.
"""

import argparse
import sys
from pathlib import Path

from loguru import logger

from wrfdb_mapper.mapper import make_mapping_file


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="wrfdb_mapper", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--game-dir", type=Path, required=True, help="the Exporter's STEAM_GAME_DOWNLOAD_DIR")
    parser.add_argument("--ue4ss-dir", type=Path, required=True, help="UE4SS, as the Exporter's dependency step has it")
    parser.add_argument("--wine-prefix", type=Path, required=True, help="Wine's folder; made on the first launch")
    parser.add_argument("--proton-dir", type=Path, required=True, help="the WRF-TLS custom Proton build")
    parser.add_argument("--out", type=Path, required=True, help="the mapping file (.usmap); replaced if it is there")
    parser.add_argument(
        "--log-file", type=Path, default=Path("logs/umu-run.log"), help="the launcher's output (default: %(default)s)"
    )
    parser.add_argument(
        "--headless",
        action=argparse.BooleanOptionalAction,
        default=True,
        help="launch in gamescope's headless backend, without a window (default: yes)",
    )
    args = parser.parse_args(argv)
    try:
        make_mapping_file(
            game_dir=args.game_dir,
            output_file=args.out,
            ue4ss_dir=args.ue4ss_dir,
            wine_prefix=args.wine_prefix,
            proton_dir=args.proton_dir,
            log_file=args.log_file,
            headless=args.headless,
        )
    except (OSError, RuntimeError) as e:  # TimeoutError and FileNotFoundError are OSErrors
        logger.error(f"STOP: {e}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
