"""Makes the images, models and maps ready for public storage, and uploads them.

    python -m wrfdb_textures convert --parsed <folder> --textures <folder> --out <folder>
    python -m wrfdb_textures upload --assets <folder> --root <WRF_ROOT> --profile production|staging|dev

`convert` writes `assets.json`, which the database build reads, and the files in `files/`. `upload`
sends the ones that the environment's storage does not hold, and stops at once when a destination in
its settings, deploy/<profile>/settings.env, is not its own (ADR-0008, G-0008-10). The exit code is 1 when a command stopped.
"""

import argparse
import sys
from pathlib import Path

from botocore.exceptions import BotoCoreError, ClientError
from pydantic import ValidationError
from wrfdb_common.profiles import Bucket, Destination, ProfileError, load_profile
from wrfdb_common.redaction import redact
from wrfdb_common.settings import AssetStorageSettings
from wrfdb_common.storage import StorageError, connect
from wrfdb_models.release import ENVIRONMENTS

from wrfdb_textures.convert import FILES_DIR, LIST_FILE, ConvertError, convert
from wrfdb_textures.upload import AssetBucket, AssetFolder, AssetStore, UploadError, upload


def _convert(args: argparse.Namespace) -> None:
    done = convert(args.parsed, args.textures, args.out)
    for path in done.not_exported:
        print(f"note: no file of {path}")
    print(f"{len(done.assets.textures)} images and {len(done.assets.files)} other files")
    print(f"wrote {args.out}")


def _open(destination: Destination) -> AssetStore:
    if not isinstance(destination, Bucket):
        return AssetFolder(destination.path)
    settings = AssetStorageSettings()  # pyright: ignore[reportCallIssue] - its fields come from files
    client = connect(
        settings.storage_endpoint,
        settings.assets_key_id.get_secret_value(),
        settings.assets_secret_key.get_secret_value(),
    )
    return AssetBucket(client, destination.name)


def _upload(args: argparse.Namespace) -> None:
    profile = load_profile(args.profile, args.root)
    if not (args.assets / LIST_FILE).is_file():
        raise UploadError(f"{args.assets} has no {LIST_FILE}: not a finished output of convert")
    store = _open(profile.assets)
    done = upload(store, args.assets / FILES_DIR)
    print(f"uploaded {done.files} files ({done.bytes / 1e6:.1f} MB) to {store}; {done.held} were there")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="wrfdb_textures", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    commands = parser.add_subparsers(required=True)
    command = commands.add_parser("convert")
    command.add_argument("--parsed", type=Path, required=True, help="the Parser's OUTPUT_DIR")
    command.add_argument("--textures", type=Path, required=True, help="the Parser's TEXTURE_OUTPUT_DIR")
    command.add_argument("--out", type=Path, required=True, help="replaced if it is there")
    command.set_defaults(run=_convert)
    command = commands.add_parser("upload")
    command.add_argument("--assets", type=Path, required=True, help="what convert wrote")
    command.add_argument("--root", type=Path, required=True, help="WRF_ROOT, the data volume")
    command.add_argument("--profile", choices=ENVIRONMENTS, required=True, help="the environment")
    command.set_defaults(run=_upload)
    args = parser.parse_args(argv)
    try:
        args.run(args)
    except (ConvertError, UploadError, ProfileError, StorageError, ValidationError, BotoCoreError, ClientError) as e:
        print(f"STOP: {redact(str(e))}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
