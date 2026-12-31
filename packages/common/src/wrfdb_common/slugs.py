"""The slug of each object: the last part of its page's address (ADR-0013).

These are the rules of the Data repository's `slug_map.py`, unchanged: a change of rule breaks
addresses, so it waits for a release of its own (G-0013-5). A slug follows the object's
English name:

* Pilot: `<first name>-<last name>`.
* Module: `<module group>-<module>`, or `titan-shoulder-<side>-<robot>` for a titan's shoulder.
* CharacterPreset: a factory preset by its name, an AI preset by its id.
* Everything else: the name.
"""

import re
from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from wrfdb_models.routes import ROUTES

type Object = Mapping[str, Any]
type Objects = Mapping[str, Mapping[str, Object]]
"""Type name -> object id -> object, as in Objects/<Type>.json."""


@dataclass
class Slugs:
    by_type: dict[str, dict[str, str]] = field(default_factory=dict)
    """Type name -> object id -> slug, for every object that has a page."""
    missing: list[tuple[str, str, str]] = field(default_factory=list)
    """(type name, object id, reason) of objects that should have a page and got no slug."""
    collisions: list[tuple[str, str, list[str]]] = field(default_factory=list)
    """(type name, slug, object ids) where objects of one type share a slug."""


def to_slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower().replace("'", "")).strip("-")


def preset_id_to_slug(preset_id: str) -> str:
    """`DA_Preset_Bot_AdvRaider.0` -> `advanced-raider`."""
    text = re.sub(r"^DA_Preset_", "", preset_id, flags=re.IGNORECASE)
    text = re.sub(r"\.[0-9]+$", "", text)
    text = text.replace("_", "-")  # before the \b rules, so they see word boundaries
    text = re.sub(r"([a-z])([A-Z])", r"\1-\2", text).lower()
    for short, full in (("adv", "advanced"), ("begin", "beginner"), ("interm", "intermediate")):
        text = re.sub(rf"\b{short}\b", full, text)
    text = re.sub(r"^(bot|devbot)-", "", text)
    text = re.sub(r"-(bot|devbot)-", "-", text)
    return to_slug(text)


def english(text: Object | None) -> str:
    """The English of a text object, "" if there is none; a text that is not localized has only
    its `InvariantString`."""
    if not text:
        return ""
    localized = text.get("Key") and text.get("TableNamespace")
    first, second = ("en", "InvariantString") if localized else ("InvariantString", "en")
    found = text.get(first) or text.get(second)
    if not found:
        raise ValueError("a text without en or InvariantString")
    return found


def ref_to_id(ref: str) -> str:
    """`OBJID_VirtualBot::alpha` -> `alpha`."""
    prefix, separator, object_id = ref.partition("::")
    if not separator or not prefix.startswith("OBJID_"):
        raise ValueError(f"not an object reference: {ref!r}")
    return object_id


def has_page(type_name: str, obj: Object) -> bool:
    """Whether the Site publishes the object. Only modules have a status; one without is not ready."""
    return type_name in ROUTES and (type_name != "Module" or obj.get("production_status") == "Ready")


def object_slug(type_name: str, object_id: str, objects: Objects) -> str:
    """Raises ValueError or KeyError when the object lacks what its slug is made of."""
    obj = objects[type_name][object_id]
    if type_name == "Pilot":
        names = english(obj.get("first_name")), english(obj.get("last_name") or obj.get("second_name"))
        return "-".join(map(to_slug, names)).rstrip("-")
    if type_name == "Module":
        return _module_slug(obj, objects)
    if type_name == "CharacterPreset" and not obj.get("is_factory_preset"):
        return preset_id_to_slug(object_id)
    return to_slug(english(obj.get("name")))


def _module_slug(module: Object, objects: Objects) -> str:
    group_ref = module.get("module_group_ref") or ""
    if "titan-shoulder" in group_ref and module.get("shoulder_side") and module.get("virtual_bot_ref"):
        side = "left" if module["shoulder_side"] == "L" else "right"
        return f"titan-shoulder-{side}-{object_slug('VirtualBot', ref_to_id(module['virtual_bot_ref']), objects)}"
    group = objects["ModuleGroup"].get(ref_to_id(group_ref)) if group_ref else None
    group_slug = to_slug(english(group["name"])) if group else "module"
    return f"{group_slug}-{to_slug(english(module.get('name')))}".rstrip("-")


def build_slugs(objects: Objects) -> Slugs:
    """The slugs of every object that has a page. `objects` holds every type in ROUTES."""
    slugs = Slugs()
    for type_name in ROUTES:
        ids_by_slug = defaultdict(list)
        found = slugs.by_type[type_name] = {}
        for object_id, obj in objects[type_name].items():
            if not has_page(type_name, obj):
                continue
            try:
                slug = object_slug(type_name, object_id, objects)
            except KeyError as e:
                slugs.missing.append((type_name, object_id, f"{e} not found"))
                continue
            except ValueError as e:
                slugs.missing.append((type_name, object_id, str(e)))
                continue
            if not slug:
                slugs.missing.append((type_name, object_id, "empty slug"))
                continue
            found[object_id] = slug
            ids_by_slug[slug].append(object_id)
        slugs.collisions += [(type_name, slug, ids) for slug, ids in ids_by_slug.items() if len(ids) > 1]
    return slugs
