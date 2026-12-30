# Can be run directly for convenience, but only offers env vars, and not arguments. For running just parse with args, use run.py with --should-parse

import os

from wrfdb_parser.utils import clear_dir
from wrfdb_parser.options import OPTIONS

from wrfdb_parser.parse.parsers.module import *
from wrfdb_parser.parse.parsers.model import parse_models
from wrfdb_parser.parse.parsers.localization import *
from wrfdb_parser.parse.parsers.pilot import *
from wrfdb_parser.parse.parsers.progression_table import *
from wrfdb_parser.parse.parsers.game_mode import *
from wrfdb_parser.parse.parsers.bot_ai_preset import *
from wrfdb_parser.parse.parsers.character_preset import *
from wrfdb_parser.parse.parsers.powerup import *
from wrfdb_parser.parse.analysis import *
from wrfdb_parser.parse.enrichment import enrich
from wrfdb_parser.parse.parsers.virtual_bot import VirtualBot
from wrfdb_parser.parse.parsers.module_group import ModuleGroup
from wrfdb_parser.parse.parsers.shop_card import ShopCard, parse_shop_cards
from wrfdb_parser.parse.parsers.rarity_upgrade_cost import RarityUpgradeCost
from wrfdb_parser.parse.parsers.stat import Stat
from wrfdb_parser.parse.parsers.armor_zone import ArmorZone, parse_armor_zones
from wrfdb_parser.parse.parsers.chassis_animation import ChassisAnimation
from wrfdb_parser.parse.parsers.rig import parse_rigs
from wrfdb_parser.parse.parsers.map import Map, parse_maps
def main():
    """Main parsing function - uses global OPTIONS singleton."""
    os.makedirs(OPTIONS.output_dir, exist_ok=True)
    clear_dir(OPTIONS.output_dir)

    parse_localizations()
    parse_modules() #module relies on english localization being added to each key just as a helpful Ctrl+F reference
    parse_armor_zones()  # roles for the zones module meshes link; after parse_modules() so unnamed zones are reported
    parse_pilots()  # Pilot parser relies on module data being parsed first
    parse_progression_table()
    parse_game_modes()
    parse_bot_ai_presets()
    parse_factory_presets()
    parse_powerups()
    parse_shop_cards()
    parse_models()  # hitbox + untextured models; relies on CharacterModules parsed by parse_modules()
    parse_rigs()  # the Control Rigs the chassis animations name; relies on parse_modules()
    if OPTIONS.should_parse_maps:
        parse_maps()  # 3D maps; relies on localizations and game modes
    enrich()
    analyze()


    ProgressionTable.to_file()
    Currency.to_file()
    ContentUnlock.to_file()
    Decal.to_file()
    CustomizationType.to_file()
    CustomizationRarity.to_file()
    Rarity.to_file()
    GroupReward.to_file()
    Material.to_file()
    Weathering.to_file()
    Skin.to_file()

    Module.to_file()
    ModuleRarity.to_file()
    RarityUpgradeCost.to_file()
    CharacterModule.to_file()
    ChassisAnimation.to_file()
    Ability.to_file()
    Faction.to_file()
    ModuleClass.to_file()
    CharacterClass.to_file()
    ModuleTag.to_file()
    ModuleType.to_file()
    ModuleGroup.to_file()
    ModuleCategory.to_file()
    ModuleSocketType.to_file()
    ModuleStat.to_file()
    Stat.to_file()
    ModuleStatsTable.to_file()
    UpgradeCost.to_file()
    ScrapReward.to_file()
    MovementType.to_file()
    ArmorZone.to_file()

    Pilot.to_file()
    PilotType.to_file()
    PilotClass.to_file()
    PilotPersonality.to_file()
    PilotTalentType.to_file()
    PilotTalent.to_file()

    GameMode.to_file()
    Character.to_file()
    BotNames.to_file()
    HonorReward.to_file()

    BotAIPreset.to_file()
    DropTeam.to_file()
    CharacterPreset.to_file()
    League.to_file()

    CharacterPreset.to_file()

    VirtualBot.to_file()

    Powerup.to_file()
    ShopCard.to_file()
    if OPTIONS.should_parse_maps:
        Map.to_file()

    Localization.to_file()
    Image.to_file()