"""Shorthand for words of a name: `r bulg 2` is `relic bulgasari mk ii`.

Curated here. An entry counts for every name with that word (the robot, its parts, relic
weapons). `NameIndex` tries them only after a name fails as typed, so one never hides a real
name, and the longest first, so `mk 2` is `mk ii` and not `mk mk ii`.
"""

from collections.abc import Iterable, Mapping

from wrfdb_common.names import name_key

ABBREVIATIONS: Mapping[str, str] = {
    # Relic robots and weapons: `Relic Bulgasari`, `Relic Orkan`.
    "r": "relic",
    # Robots whose names are long enough that players shorten them.
    "bulg": "bulgasari",
    "lance": "lancelot",
    "scorp": "scorpion",
    "matri": "matriarch",
    "varang": "varangian",
    "cyc": "cyclops",
    # Variant marks: `Relic Bulgasari Mk. II` is `r bulg 2`, `r bulg mk2`, `r bulg mk 2`.
    "1": "mk i",
    "2": "mk ii",
    "mk1": "mk i",
    "mk2": "mk ii",
    "mk 1": "mk i",
    "mk 2": "mk ii",
}
"""Lowercase words, on both sides."""


def unused_abbreviations(names: Iterable[str], abbreviations: Mapping[str, str] = ABBREVIATIONS) -> list[str]:
    """Those whose full words no name has any more: renamed or removed in the game."""
    words = {word for name in names for word in name_key(name).split()}
    return [short for short, full in abbreviations.items() if not set(full.split()) <= words]
