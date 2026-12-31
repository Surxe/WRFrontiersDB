from typing import Annotated, Any

from pydantic import MISSING

from wrfdb_models.base import ColorBadge, GameObject, Ref, Text, WrfModel


class Price(WrfModel):
    currency_ref: Annotated[str, Ref("Currency")]
    amount: int


class PilotLevel(WrfModel):
    talent_type_ref: Annotated[str, Ref("PilotTalentType")]
    reputation_cost: int | MISSING = MISSING  # 332 of 415
    talents_refs: list[Annotated[str, Ref("PilotTalent")]]

    # Not checked
    upgrade_cost: Any = MISSING


class Pilot(GameObject):
    first_name: Text
    second_name: Text | MISSING = MISSING  # 8 of 83
    image_path: str
    bio: Text
    pilot_type_ref: Annotated[str, Ref("PilotType")]
    pilot_class_ref: Annotated[str, Ref("PilotClass")]
    personality_ref: Annotated[str, Ref("PilotPersonality")]
    sell_price: Price
    levels: list[PilotLevel]

    # Not checked
    faction_ref: Any = MISSING


class PilotClass(GameObject):
    name: Text
    badge: ColorBadge


class PilotPersonality(GameObject):
    icon_path: str
    name: Text


class TalentStat(WrfModel):
    stat_ref: Annotated[str, Ref("ModuleStat")]
    value: float


class TalentPilot(WrfModel):
    pilot_ref: Annotated[str, Ref("Pilot")]
    talent_index: int


class PilotTalent(GameObject):
    name: Text
    description: Text
    image_path: str
    stats: list[TalentStat]
    pilots_with_this_talent: list[TalentPilot]
    talent_type_ref: Annotated[str, Ref("PilotTalentType")]
    level: int

    # Not checked
    ui_description: Any = MISSING
    short_ui_description: Any = MISSING
    reactivation_policy: Any = MISSING
    buffs: Any = MISSING
    default_properties: Any = MISSING
    target_buffs: Any = MISSING
    cooldown: Any = MISSING
    buff_class: Any = MISSING
    effect_offset: Any = MISSING


class PilotTalentType(GameObject):
    name: Text
    description: Text
    image_path: str


class PilotType(GameObject):
    rarity_ref: Annotated[str, Ref("Rarity")]

    # Not checked
    name: Any = MISSING
    group_reward_ref: Any = MISSING
    has_extended_bio: Any = MISSING
    can_change_talents: Any = MISSING
    sort_order: Any = MISSING
