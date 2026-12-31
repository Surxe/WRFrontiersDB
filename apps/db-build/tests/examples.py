"""A small game: one robot with a weapon, a pilot, and the state that goes with them."""

import copy
import json
from typing import Any

from wrfdb_common.state import State, table_from_json
from wrfdb_models.assets import AssetList, Texture
from wrfdb_models.routes import ROUTES


def ref(type_name: str, object_id: str) -> str:
    return f"OBJID_{type_name}::{object_id}"


def text(key: str, english: str) -> dict[str, str]:
    return {"Key": key, "TableNamespace": "Names", "en": english}


def module(name: str, type_id: str, group: str, sockets=(), **extra: Any) -> dict[str, Any]:
    return {
        "production_status": "Ready",
        "inventory_icon_path": "/WRFrontiers/Content/icon",
        "module_rarity_ref": ref("ModuleRarity", "Common"),
        "character_module_mounts": [],
        "module_scalars": {"levels": {"constants": {}, "variables": []}},
        "name": text(name, name),
        "faction_ref": ref("Faction", "Evo"),
        "module_classes_refs": [],
        "module_stats_table_ref": ref("ModuleStatsTable", "Stats"),
        "module_type_ref": ref("ModuleType", type_id),
        "module_group_ref": ref("ModuleGroup", group),
        "sockets": [{"name": n, "socket_type_ref": ref("ModuleSocketType", s), "mount_way": "x"} for n, s in sockets],
        **extra,
    }


ROBOT = ref("VirtualBot", "VB_Wyrm")
OBJECTS: dict[str, dict[str, Any]] = {
    **{type_name: {} for type_name in ROUTES},
    "Faction": {
        "Evo": {"name": text("Evo", "Evo"), "description": text("Evo", "Evo"), "icon_path": "/WRFrontiers/Content/icon"}
    },
    "Module": {
        "DA_Module_ChassisWyrm.0": module("Wyrm", "Chassis", "chassis", [("Root", "TS")], virtual_bot_ref=ROBOT),
        "DA_Module_TorsoWyrm.0": module("Wyrm", "Torso", "torso", [("Gun", "WS")], virtual_bot_ref=ROBOT),
        "Gun": module("Gun", "Weapon", "gun"),
    },
    "ModuleGroup": {
        "chassis": {"name": text("Chassis", "Chassis"), "sort_order": 1},
        "torso": {"name": text("Torso", "Torso"), "sort_order": 2},
        "gun": {"name": text("Weapon", "Weapon"), "sort_order": 3},
    },
    "ModuleType": {"Chassis": {"is_root_module": True}, "Torso": {}, "Weapon": {}},
    "ModuleSocketType": {
        "TS": {"required": True, "compatible_module_types_refs": [ref("ModuleType", "Torso")]},
        "WS": {"required": False, "compatible_module_types_refs": [ref("ModuleType", "Weapon")]},
    },
    "ModuleRarity": {"Common": {}},
    "ModuleStatsTable": {"Stats": {"stats_refs": {}}},
    "Pilot": {"kate": {"first_name": text("Kate", "Kate"), "second_name": text("Sinclair", "Sinclair")}},
    "VirtualBot": {
        "VB_Wyrm": {
            "name": text("Wyrm", "Wyrm"),
            "character_type": "Mech",
            "core_module_refs": [ref("Module", "DA_Module_ChassisWyrm.0"), ref("Module", "DA_Module_TorsoWyrm.0")],
            "factory_preset_refs": [],
            "has_distinct_shoulders": False,
            "icon_path": "/WRFrontiers/Content/icon",
        }
    },
}
for _found in OBJECTS.values():
    for _id, _object in _found.items():
        _object["id"] = _id

_NAMES = ("Evo", "Wyrm", "Gun", "Chassis", "Torso", "Weapon", "Kate", "Sinclair")
LOCALIZATIONS = {
    "en": {"Names": {name: name for name in _NAMES}},
    "ru": {"Names": {"Wyrm": "Вирм", "Kate": "Кейт", "Sinclair": "Синклер"}},
}
STATE = {
    "build_codes": {"registry": {"format": 1, "root_socket": "chassis", "sockets": {}, "modules": {}}},
    "robot_releases": {"robots": {}},
    "patch_manifests": {"patches": {}},
    "slug_history": {"types": {}},
    "discount_weeks": {
        "weeks": {
            "2026-12-01": {
                "ends": "2026-12-08",
                "items": ["DA_Module_ChassisWyrm.0", "Gun"],
                "announced": None,
                "level_discount": {"start": 1, "end": 5},
            }
        }
    },
    "news_posts": {"posts": {}},
    "prediction_history": {"accuracy": {}, "weeks": {}},
    "canaries": {"searches": {"Wyrm": "VB_Wyrm"}, "build_codes": {"001": "DA_Module_ChassisWyrm.0"}},
}


def objects() -> dict[str, dict[str, Any]]:
    return copy.deepcopy(OBJECTS)


def assets() -> AssetList:
    icon = Texture(width=512, height=300, hash="0123456789abcdef", copies=[128])
    return AssetList(textures={"/WRFrontiers/Content/icon": icon}, files={"Models/Gun.json": "fedcba9876543210"})


def state(**tables: Any) -> State:
    """STATE with other tables: `canaries={...}`."""
    return {n: table_from_json(n, json.dumps({"format": 1, **d})) for n, d in {**STATE, **tables}.items()}
