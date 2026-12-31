from typing import Annotated, Any

from pydantic import MISSING, model_validator

from wrfdb_models.base import Color, GameObject, Ref, StatValues, Text, WrfModel


class CharacterModuleMount(WrfModel):
    character_module_ref: Annotated[str, Ref("CharacterModule")]
    mount: str


class ModuleLevels(WrfModel):
    constants: StatValues
    variables: list[StatValues] | MISSING = MISSING  # 257 of 265


class ModuleScalars(WrfModel):
    primary_stat_ref: Annotated[str, Ref("ModuleStat")] | MISSING = MISSING  # 32 of 277
    secondary_stat_ref: Annotated[str, Ref("ModuleStat")] | MISSING = MISSING  # 32 of 277
    levels: ModuleLevels | MISSING = MISSING  # 265 of 277

    # Not checked
    default_scalars: Any = MISSING
    module_name: Any = MISSING


class AbilityLevels(WrfModel):
    variables: list[StatValues] | MISSING = MISSING  # 69 of 78

    # Not checked
    constants: Any = MISSING


class AbilityScalars(WrfModel):
    primary_stat_ref: Annotated[str, Ref("ModuleStat")] | MISSING = MISSING  # 69 of 179
    secondary_stat_ref: Annotated[str, Ref("ModuleStat")] | MISSING = MISSING  # 69 of 179
    levels: AbilityLevels | MISSING = MISSING  # 78 of 179

    # Not checked
    default_scalars: Any = MISSING
    module_name: Any = MISSING


class ModuleSocket(WrfModel):
    name: str
    socket_type_ref: Annotated[str, Ref("ModuleSocketType")]
    mount_way: str


class Module(GameObject):
    production_status: str | MISSING = MISSING  # 236 of 277
    inventory_icon_path: str
    module_rarity_ref: Annotated[str, Ref("ModuleRarity")]
    character_module_mounts: list[CharacterModuleMount]
    module_scalars: ModuleScalars
    abilities_scalars: list[AbilityScalars] | MISSING = MISSING  # 124 of 277
    name: Text | MISSING = MISSING  # 276 of 277
    faction_ref: Annotated[str, Ref("Faction")]
    module_classes_refs: list[Annotated[str, Ref("ModuleClass")]]
    module_stats_table_ref: Annotated[str, Ref("ModuleStatsTable")] | MISSING = MISSING  # 276 of 277
    module_type_ref: Annotated[str, Ref("ModuleType")]
    sockets: list[ModuleSocket] | MISSING = MISSING  # 173 of 277
    module_group_ref: Annotated[str, Ref("ModuleGroup")]
    virtual_bot_ref: Annotated[str, Ref("VirtualBot")] | MISSING = MISSING  # 159 of 277
    shoulder_side: str | MISSING = MISSING  # 20 of 277
    module_tags_refs: list[Annotated[str, Ref("ModuleTag")]] | MISSING = MISSING  # 139 of 277
    description: Text | MISSING = MISSING  # 93 of 277

    # Not checked
    module_socket_type_refs: Any = MISSING
    text_tags: Any = MISSING

    @model_validator(mode="after")
    def _ready_is_complete(self):
        """Only modules that are not published may lack these."""
        if self.production_status == "Ready":
            levels = self.module_scalars.levels
            needed = {
                "name": self.name,
                "module_stats_table_ref": self.module_stats_table_ref,
                "module_scalars.levels": levels,
                "module_scalars.levels.variables": MISSING if levels is MISSING else levels.variables,
            }
            if lacking := [field for field, value in needed.items() if value is MISSING]:
                raise ValueError(f"a Ready module needs {', '.join(lacking)}")
        return self


class ModuleCategory(GameObject):
    name: Text
    description: Text
    icon_path: str

    # Not checked
    sort_order: Any = MISSING
    is_visual: Any = MISSING
    module_type_ui_stats: Any = MISSING
    ui_stats_refs: Any = MISSING


class ModuleClass(GameObject):
    character_class_ref: Annotated[str, Ref("CharacterClass")]


class ModuleGroup(GameObject):
    name: Text
    sort_order: int
    description: Text | MISSING = MISSING  # 2 of 11

    # Not checked
    titan: Any = MISSING
    virtual_bot_module: Any = MISSING


class ModuleRarity(GameObject):
    rarity_ref: Annotated[str, Ref("Rarity")]
    sort_order: int


class ModuleSocketType(GameObject):
    name: Text
    b_can_be_changed_by_user: bool | MISSING = MISSING  # 15 of 27
    compatible_module_types_refs: list[Annotated[str, Ref("ModuleType")]]
    required: bool | MISSING = MISSING  # 18 of 27
    exclusive_module_type_ref: Annotated[str, Ref("ModuleType")]

    # Not checked
    short_name: Any = MISSING
    icon_path: Any = MISSING
    tag_color: Any = MISSING
    tag_background_color: Any = MISSING


class ModuleStat(GameObject):
    stat_name: Text | MISSING = MISSING  # 93 of 106
    unit_name: Text | MISSING = MISSING  # 54 of 106
    unit_pattern: Text | MISSING = MISSING  # 56 of 106
    unit_scaler: float | MISSING = MISSING  # 36 of 106
    short_key: str
    unit_exponent: float | MISSING = MISSING  # 6 of 106
    decimal_places: int | MISSING = MISSING  # 14 of 106

    # Not checked
    max_stat_value_ui: Any = MISSING
    max_stat_titan_value_ui: Any = MISSING
    unit_baseline: Any = MISSING
    more_is_better: Any = MISSING


class ModuleStatsTable(GameObject):
    stats_refs: dict[str, Annotated[str, Ref("ModuleStat")]]


class ModuleTag(GameObject):
    name: Text
    text_color: Color
    background_color: Color


class ModuleType(GameObject):
    module_category_ref: Annotated[str, Ref("ModuleCategory")]
    exclusive_module_socket_type_ref: Annotated[str, Ref("ModuleSocketType")] | MISSING = MISSING  # 26 of 34
    is_root_module: bool | MISSING = MISSING  # 6 of 34
    character_type: str | MISSING = MISSING  # 26 of 34

    # Not checked
    name: Any = MISSING
    blueprint_name: Any = MISSING
    description: Any = MISSING
    tag_color: Any = MISSING
    tag_background_color: Any = MISSING


class Stat(GameObject):
    module_stat_ref: Annotated[str, Ref("ModuleStat")]


class ArmorZone(GameObject):
    stat_key: str

    # Not checked
    role: Any = MISSING
    module_stat_ref: Any = MISSING
