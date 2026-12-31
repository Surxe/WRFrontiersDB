"""The images that the objects show, and which of them there is no file of."""

from collections.abc import Container, Iterator
from dataclasses import dataclass, field
from typing import Any

from wrfdb_common.slugs import Objects

GAME, ENGINE = "/WRFrontiers/Content/", "/Engine/"
"""How the Parser starts the path of an image. The paths it leaves raw start with /Game/."""


@dataclass
class ImageCheck:
    missing: list[str] = field(default_factory=list)
    of_the_engine: list[str] = field(default_factory=list)
    """Unreal's own icons. Only the game's files are exported, and these are placeholders."""


def image_paths(value: Any) -> Iterator[str]:
    """Every image path at any depth."""
    if isinstance(value, dict):
        for item in value.values():
            yield from image_paths(item)
    elif isinstance(value, list):
        for item in value:
            yield from image_paths(item)
    elif isinstance(value, str) and value.startswith((GAME, ENGINE)):
        yield value


def check_images(objects: Objects, textures: Container[str]) -> ImageCheck:
    result = ImageCheck()
    for type_name, found in objects.items():
        for object_id, obj in found.items():
            for path in sorted(set(image_paths(obj))):
                if path not in textures:
                    where = result.of_the_engine if path.startswith(ENGINE) else result.missing
                    where.append(f"{type_name} {object_id}: {path}")
    return result
