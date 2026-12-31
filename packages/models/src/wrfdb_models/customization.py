from typing import Any

from pydantic import MISSING

from wrfdb_models.base import Badge, Color, GameObject, Text


class CustomizationRarity(GameObject):
    # Not checked
    rarity_ref: Any = MISSING


class CustomizationType(GameObject):
    # Not checked
    name: Any = MISSING
    type_tip: Any = MISSING
    group_reward_ref: Any = MISSING


class Decal(GameObject):
    # Not checked
    name: Any = MISSING
    description: Any = MISSING
    icon_path: Any = MISSING
    customization_type_ref: Any = MISSING
    customization_rarity_ref: Any = MISSING


class Faction(GameObject):
    image_path: str
    badge: Badge
    name: Text
    color: Color


class Material(GameObject):
    # Not checked
    name: Any = MISSING
    description: Any = MISSING
    icon_path: Any = MISSING
    customization_type_ref: Any = MISSING
    customization_rarity_ref: Any = MISSING


class Rarity(GameObject):
    name: Text
    color: Color


class Skin(GameObject):
    # Not checked
    name: Any = MISSING
    description: Any = MISSING
    icon_path: Any = MISSING
    customization_rarity_ref: Any = MISSING


class Weathering(GameObject):
    # Not checked
    name: Any = MISSING
    description: Any = MISSING
    icon_path: Any = MISSING
    customization_type_ref: Any = MISSING
    customization_rarity_ref: Any = MISSING
