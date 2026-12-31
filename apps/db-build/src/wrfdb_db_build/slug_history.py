"""Keeps every slug an object has had, for the redirects (ADR-0013)."""

from collections.abc import Mapping

from wrfdb_models.routes import FIXED_PAGES
from wrfdb_models.state import SlugHistory, SlugRecord

type SlugsByType = Mapping[str, Mapping[str, str]]
"""Type name to object id to slug."""


def update_history(recorded: SlugHistory, slugs: SlugsByType) -> SlugHistory:
    """An object that is gone keeps its record: it may come back."""
    types = {name: dict(records) for name, records in recorded.types.items()}
    for type_name, found in slugs.items():
        records = types.setdefault(type_name, {})
        for object_id, slug in found.items():
            old = records.get(object_id)
            if old is None:
                records[object_id] = SlugRecord(current=slug)
            elif old.current != slug:
                previous = [s for s in (*old.previous, old.current) if s != slug]
                records[object_id] = SlugRecord(current=slug, previous=previous)
    return SlugHistory(types=types)


def renamed(recorded: SlugHistory, slugs: SlugsByType) -> list[str]:
    return [
        f"{type_name} {object_id}: {old.current} is now {slug}"
        for type_name, found in slugs.items()
        for object_id, slug in found.items()
        if (old := recorded.types.get(type_name, {}).get(object_id)) and old.current != slug
    ]


def slug_problems(slugs: SlugsByType, history: SlugHistory) -> list[str]:
    problems = [
        f"{type_name} {object_id}: {slug} is a page of the Site's own"
        for type_name, found in slugs.items()
        for object_id, slug in found.items()
        if slug in FIXED_PAGES.get(type_name, ())
    ]
    for type_name, records in history.types.items():
        for object_id, record in records.items():
            if len({record.current, *record.previous}) != len(record.previous) + 1:
                problems.append(f"{type_name} {object_id}: its history has a slug twice")
    return problems
