"""Makes the files that go to public storage, under their names there, and the list of them.

The same input gives the same bytes, as long as Pillow does not change (ADR-0016, G-0016-5). A
Pillow upgrade can change the WebP bytes, and so the names; then everything is uploaded again
(ADR-0020, G-0020-6).
"""

import hashlib
import io
import json
import shutil
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

from PIL import Image
from wrfdb_models.assets import COPY_SIZES, AssetList, Texture, file_name, original_name, texture_name

LOSSLESS_UP_TO = 256
"""Longest side. Small icons keep their sharp edges, and so do their copies."""
QUALITY = 85
THREADS = 4
"""Each holds a whole image and its encoder: 16 took 1.9 GB, and the pipeline has 2 (ADR-0006, G-0006-3)."""
FOLDERS = ("Models", "Maps", "Rigs")
"""What the Parser writes that browsers load from storage, beside the images."""
LIST_FILE = "assets.json"
FILES_DIR = "files"


class ConvertError(Exception):
    pass


@dataclass(frozen=True)
class Converted:
    assets: AssetList
    not_exported: list[str]
    """Images the Parser met that the export has no file of."""


def _webp(image: Image.Image, lossless: bool) -> bytes:
    out = io.BytesIO()
    if lossless:
        image.save(out, "WEBP", lossless=True)
    else:
        image.save(out, "WEBP", quality=QUALITY)
    return out.getvalue()


def _hash(*contents: bytes) -> str:
    """One hash for files that belong together."""
    whole = hashlib.sha256()
    for content in contents:
        whole.update(hashlib.sha256(content).digest())
    return whole.hexdigest()[:16]


def _write(file: Path, content: bytes) -> None:
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_bytes(content)


def convert_texture(path: str, png_file: Path, files_dir: Path) -> Texture:
    png = png_file.read_bytes()
    try:
        with Image.open(io.BytesIO(png), formats=["PNG"]) as opened:
            image = opened.convert("RGBA")
    except (OSError, SyntaxError) as e:
        raise ConvertError(f"{png_file}: {e}") from e
    longest = max(image.size)
    lossless = longest <= LOSSLESS_UP_TO
    webp: dict[int | None, bytes] = {None: _webp(image, lossless)}
    copies = [size for size in COPY_SIZES if longest > size]
    for size in copies:
        width, height = (max(1, round(side * size / longest)) for side in image.size)
        webp[size] = _webp(image.resize((width, height), Image.Resampling.LANCZOS), lossless)

    content_hash = _hash(png, *webp.values())
    _write(files_dir / original_name(path, content_hash), png)
    for size, content in webp.items():
        _write(files_dir / texture_name(path, content_hash, size), content)
    return Texture(width=image.width, height=image.height, hash=content_hash, copies=copies)


def _listed_images(parsed_dir: Path) -> list[str]:
    """The textures folder is never emptied, so its files may be of an older game."""
    file = parsed_dir / "Image.json"
    try:
        listed = json.loads(file.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise ConvertError(f"{file}: {e}") from e
    if not isinstance(listed, list) or not listed:
        raise ConvertError(f"{file}: not a list of images")
    for path in listed:
        if not isinstance(path, str) or not path.startswith("/") or ".." in path.split("/"):
            raise ConvertError(f"{file}: not an image path: {path!r}")
    return sorted(set(listed))


def _other_files(parsed_dir: Path) -> list[Path]:
    found = []
    for folder in FOLDERS:
        in_folder = sorted(f for f in (parsed_dir / folder).rglob("*") if f.is_file())
        if not in_folder:
            raise ConvertError(f"{parsed_dir / folder} has no files: parse with the models and the maps")
        found += in_folder
    return found


def _empty(out_dir: Path) -> None:
    if out_dir.exists():
        if not (out_dir / LIST_FILE).is_file() and any(out_dir.iterdir()):
            raise ConvertError(f"{out_dir} is not empty, and not an earlier output of this command")
        shutil.rmtree(out_dir)


def convert(parsed_dir: Path, textures_dir: Path, out_dir: Path) -> Converted:
    """Replaces `out_dir`: `assets.json`, and the files for storage in `files/`."""
    listed, others = _listed_images(parsed_dir), _other_files(parsed_dir)
    pngs = {path: textures_dir / f"{path[1:]}.png" for path in listed}
    there = {path: file for path, file in pngs.items() if file.is_file()}
    if not there:
        raise ConvertError(f"{textures_dir} has none of the {len(listed)} images")

    _empty(out_dir)
    files_dir = out_dir / FILES_DIR
    files_dir.mkdir(parents=True)
    with ThreadPoolExecutor(THREADS) as pool:  # Pillow encodes outside Python's lock
        textures = dict(zip(there, pool.map(lambda p: convert_texture(p, there[p], files_dir), there), strict=True))
    files = {}
    for file in others:
        path, content = file.relative_to(parsed_dir).as_posix(), file.read_bytes()
        files[path] = _hash(content)
        _write(files_dir / file_name(path, files[path]), content)

    assets = AssetList(textures=textures, files=files)
    (out_dir / LIST_FILE).write_text(assets.model_dump_json(indent=1) + "\n", encoding="utf-8")  # last: now complete
    return Converted(assets, [path for path in listed if path not in there])
