from typing import Any

from pydantic import MISSING, model_validator

from wrfdb_models.base import Color, GameObject, Text, WrfModel


class BotAIPreset(GameObject):
    # Not checked
    skill_rate: Any = MISSING
    level_interval: Any = MISSING
    drop_teams_refs: Any = MISSING
    levels: Any = MISSING
    league_refs: Any = MISSING


class BotNames(GameObject):
    # Not checked
    bot_names_by_lang: Any = MISSING


class DropTeam(GameObject):
    # Not checked
    character_presets_refs: Any = MISSING


class GameMode(GameObject):
    # Not checked
    display_name: Any = MISSING
    description: Any = MISSING
    match_rewards: Any = MISSING
    base_protection_buff: Any = MISSING
    titan_settings: Any = MISSING
    ability_charge_settings: Any = MISSING
    default_pawn_ref: Any = MISSING
    detail: dict[str, Any] | MISSING = MISSING


class HonorReward(GameObject):
    # Not checked
    description: Any = MISSING
    name: Any = MISSING
    condition: Any = MISSING
    processing_time: Any = MISSING
    b_incremental: Any = MISSING
    honor_points: Any = MISSING
    honor_points_experimental: Any = MISSING
    titan_charge: Any = MISSING
    abilities_charge: Any = MISSING


class League(GameObject):
    # Not checked
    league_icon_path: Any = MISSING
    small_icon_path: Any = MISSING
    name: Any = MISSING
    league_id: Any = MISSING


class MapFiles(WrfModel):
    base: str
    pins: str
    collision: str
    foliage: str | MISSING = MISSING  # 6 of 12


class MapMode(WrfModel):
    id: str
    name: Text | MISSING = MISSING  # 66 of 68
    file: str | MISSING = MISSING  # 66 of 68

    # Not checked
    game_mode_ref: Any = MISSING


class Map(GameObject):
    name: Text | MISSING = MISSING  # 11 of 12
    queued: bool
    files: MapFiles
    modes: list[MapMode]

    # Not checked
    physics: Any = MISSING

    @model_validator(mode="after")
    def _queued_is_complete(self):
        """Only maps outside the queues (the Firing Range, the Tutorial) may lack these."""
        if self.queued:
            lacking = ["name"] if self.name is MISSING else []
            for mode in self.modes:
                lacking += [f"{mode.id}.{f}" for f in ("name", "file") if getattr(mode, f) is MISSING]
            if lacking:
                raise ValueError(f"a queued map needs {', '.join(lacking)}")
        return self


class Powerup(GameObject):
    icon_path: str
    icon_color: Color
    capture_message: Text | MISSING = MISSING  # 6 of 10

    # Not checked
    attached_buff: Any = MISSING
    buff_duration: Any = MISSING
    score: Any = MISSING
