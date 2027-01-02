"""The images, models and maps in public storage: their names, and the list of them that
`apps/textures` hands to `apps/db-build` (ADR-0020).

An asset's name holds a hash of its content, so a name never gets other content. Only this module
makes names: a reader takes the path, hash and copies from the database.
"""

from pathlib import PurePosixPath
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

COPY_SIZES = (128, 512)
"""An image with a longer side than this also gets a copy of this size."""

Hash = Annotated[str, Field(pattern=r"^[0-9a-f]{16}$")]


class _Listed(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True)


class Texture(_Listed):
    width: int = Field(gt=0)
    height: int = Field(gt=0)
    hash: Hash
    """Of the PNG and everything made from it: one hash for all its files."""
    copies: list[int]
    """Which of COPY_SIZES exist."""


class AssetList(_Listed):
    """`assets.json`."""

    format: Literal[1] = 1
    textures: dict[str, Texture]
    """By the path that the objects carry: `/WRFrontiers/Content/.../T_Alpha`."""
    files: dict[str, Hash]
    """Every other asset, by its path in the Parser's output: `Models/BP_Weapon_Alpha.0.json`."""


def texture_name(path: str, content_hash: str, size: int | None = None) -> str:
    """The WebP file's name in storage: the full size, or one of its copies."""
    return f"textures{path}.{content_hash}{f'.{size}' if size else ''}.webp"


def original_name(path: str, content_hash: str) -> str:
    """The name in storage of the PNG, which link previews use."""
    return f"textures{path}.{content_hash}.png"


def texture_names(path: str, content_hash: str, copies: list[int]) -> list[str]:
    """Every file of an image in storage."""
    sizes = [None, *copies]
    return [original_name(path, content_hash), *(texture_name(path, content_hash, size) for size in sizes)]


def file_name(path: str, content_hash: str) -> str:
    """The name in storage of another asset: `Models/BP_Weapon_Alpha.0.<hash>.json`."""
    file = PurePosixPath(path)
    return str(file.with_name(f"{file.stem}.{content_hash}{file.suffix}"))
