from typing import Any

from pydantic import MISSING

from wrfdb_models.base import GameObject, Text


class ContentUnlock(GameObject):
    # Not checked
    image_path: Any = MISSING
    description: Any = MISSING
    type_name: Any = MISSING
    visible_in_ui: Any = MISSING
    group_reward_ref: Any = MISSING


class Currency(GameObject):
    name: Text
    description: Text
    how_to_use_descriptions: list[Text]
    where_to_get_descriptions: list[Text]
    wallet_icon_path: str
    large_icon_path: str

    # Not checked
    background_color: Any = MISSING
    background_image_path: Any = MISSING
    shop_display_priority: Any = MISSING


class GroupReward(GameObject):
    # Not checked
    name: Any = MISSING


class ProgressionTable(GameObject):
    # Not checked
    levels: Any = MISSING


class RarityUpgradeCost(GameObject):
    # Not checked
    rarity_ref: Any = MISSING
    costs: Any = MISSING


class ScrapReward(GameObject):
    # Not checked
    currency_ref: Any = MISSING
    amount: Any = MISSING


class ShopCard(GameObject):
    # Not checked
    width: Any = MISSING
    height: Any = MISSING
    backgrounds: Any = MISSING
    size_type: Any = MISSING


class UpgradeCost(GameObject):
    # Not checked
    currency_ref: Any = MISSING
    amount: Any = MISSING
