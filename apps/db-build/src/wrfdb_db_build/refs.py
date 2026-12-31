"""The references between objects: every `OBJID_<Type>::<id>` at any depth (ADR-0010, G-0010-3)."""

import re
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

from wrfdb_common.slugs import Objects

REF = re.compile(r"OBJID_([A-Za-z]\w*)::(.+)", re.ASCII)
_PLAIN_NAME = re.compile(r"[A-Za-z_]\w*", re.ASCII)


@dataclass(frozen=True)
class Reference:
    source: str
    path: str
    """Where in the source's document, as SQLite's JSON functions write it: `$.sockets[0].name`.
    Of a reference that is itself a field's name, the field's path and `#key`."""
    target_type: str
    target: str


def find_refs(object_id: str, value: Any, path: str = "$") -> Iterator[Reference]:
    """Raises ValueError for a text that looks like a reference and is not one: no check would
    ever see it."""
    if isinstance(value, dict):
        for name, item in value.items():
            here = f"{path}.{name}" if _PLAIN_NAME.fullmatch(name) else f'{path}."{name}"'
            if name.startswith("OBJID_"):
                yield _reference(object_id, name, f"{here}#key")
            yield from find_refs(object_id, item, here)
    elif isinstance(value, list):
        for i, item in enumerate(value):
            yield from find_refs(object_id, item, f"{path}[{i}]")
    elif isinstance(value, str) and value.startswith("OBJID_"):
        yield _reference(object_id, value, path)


def _reference(object_id: str, text: str, path: str) -> Reference:
    match = REF.fullmatch(text)
    if match is None:
        raise ValueError(f"{object_id} {path}: not a reference: {text!r}")
    return Reference(object_id, path, match[1], match[2])


def dangling(refs: list[Reference], objects: Objects) -> list[str]:
    """References to an object that does not exist, or that is of another type."""
    return [
        f"{ref.source} {ref.path}: no {ref.target_type} {ref.target}"
        for ref in refs
        if ref.target not in objects.get(ref.target_type, {})
    ]
