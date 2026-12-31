"""Localized texts: which strings the objects use, and which of them do not exist."""

from collections import Counter
from collections.abc import Iterator, Mapping
from dataclasses import dataclass, field
from typing import Any

from pydantic import BaseModel, ValidationError
from wrfdb_common.slugs import Objects
from wrfdb_models import MODELS
from wrfdb_models.base import Text

type Localizations = Mapping[str, Mapping[str, Mapping[str, str]]]
"""Language to namespace to key to text, as in Localization/<lang>.json."""
type Key = tuple[str, str]
"""Namespace and key."""


@dataclass
class TextCheck:
    missing: list[str] = field(default_factory=list)
    """No English for a text in a field that consumers read."""
    missing_elsewhere: list[str] = field(default_factory=list)
    """The same, somewhere in the raw game data."""
    untranslated: Counter[str] = field(default_factory=Counter)
    """Language to how many of the texts used have no translation."""


def declared_texts(value: Any) -> Iterator[Key]:
    """The texts in the fields that the models declare as text (ADR-0014, G-0014-6)."""
    if isinstance(value, Text):
        if isinstance(value.Key, str) and isinstance(value.TableNamespace, str):
            yield value.TableNamespace, value.Key
    elif isinstance(value, BaseModel):
        for name in type(value).model_fields:
            yield from declared_texts(getattr(value, name))
    elif isinstance(value, (list, dict)):
        for item in value.values() if isinstance(value, dict) else value:
            yield from declared_texts(item)


def all_texts(value: Any) -> Iterator[Key]:
    """Every text at any depth."""
    if isinstance(value, dict):
        if isinstance(value.get("Key"), str) and isinstance(value.get("TableNamespace"), str):
            yield value["TableNamespace"], value["Key"]
        for item in value.values():
            yield from all_texts(item)
    elif isinstance(value, list):
        for item in value:
            yield from all_texts(item)


def check_texts(objects: Objects, localizations: Localizations) -> TextCheck:
    result, used = TextCheck(), set()
    for type_name, found in objects.items():
        model = MODELS.get(type_name)
        for object_id, obj in found.items():
            try:
                declared = set(declared_texts(model.model_validate(obj))) if model else set()
            except ValidationError:
                declared = set()  # the model check reports the object
            texts = set(all_texts(obj))
            used |= texts
            for namespace, key in sorted(texts):
                if key not in localizations["en"].get(namespace, {}):
                    where = result.missing if (namespace, key) in declared else result.missing_elsewhere
                    where.append(f"{type_name} {object_id}: {namespace} {key}")
    for lang, tables in localizations.items():
        if count := sum(key not in tables.get(namespace, {}) for namespace, key in used):
            result.untranslated[lang] = count
    return result
