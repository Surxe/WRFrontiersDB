"""Other names the discount announcements have used for an item (ADR-0017, decision 7).

Curated: only a name that no rule should guess, such as an old name or a short form. Typos and
two names run together are found by `NameIndex`. For the discount mapping only: it gives these
to `Named.aliases`.
"""

ANNOUNCED_ALIASES: dict[tuple[str, str], tuple[str, ...]] = {
    ("Module", "DA_Module_Ability_Spotlight.1"): ("Recon Boost",),  # Recon Mode
    ("Module", "DA_Module_Weapon_Trebuchet.0"): ("Treb",),
}
"""(type name, object id) -> its other names."""
