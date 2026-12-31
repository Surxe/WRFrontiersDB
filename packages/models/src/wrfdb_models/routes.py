"""Where each type of object has its page on the Site (ADR-0021, decision 4).

The folders are the merged Site's. Today's Site and bot still use underscores
(`module_groups`), and change to these in phase 4; `old_folder` is for the redirects.
"""

# Only types whose objects have a page of their own.
ROUTES: dict[str, str] = {
    "CharacterClass": "character-classes",
    "CharacterPreset": "character-presets",
    "Currency": "currencies",
    "Faction": "factions",
    "Module": "modules",
    "ModuleCategory": "module-categories",
    "ModuleGroup": "module-groups",
    "Pilot": "pilots",
    "PilotClass": "pilot-classes",
    "PilotPersonality": "pilot-personalities",
    "PilotTalent": "pilot-talents",
    "PilotTalentType": "pilot-talent-types",
    "VirtualBot": "robots",
}

# Pages of the Site's own among the objects' pages: no object may have one of these slugs.
FIXED_PAGES: dict[str, frozenset[str]] = {
    "Pilot": frozenset({"talent-overview", "talent-types", "talent-complete"}),
}


def page_path(type_name: str, slug: str) -> str:
    """The path of an object's page. Every address ends in a slash (ADR-0021, decision 7)."""
    return f"/{ROUTES[type_name]}/{slug}/"


def old_folder(type_name: str) -> str:
    """The folder the type's pages had before the merged Site."""
    return ROUTES[type_name].replace("-", "_")
