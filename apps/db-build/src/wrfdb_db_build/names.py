"""What the published objects are called: names, aliases and nicknames, for the search index.

* **Alias**: another complete name, as good as the object's own. Only robot parts have them,
  because a part is named after its robot (`Wyrm`), which says nothing on its own:
  `Wyrm Chassis`, `Wyrm Shoulder Left`. The first alias is the one to show.
* **Nickname**: a short name that counts only when no object has that exact name. A pilot's is
  the first name, a robot chassis's is `<robot> Legs`.

Neither ever makes an address. How names are matched is in `wrfdb_common.names`.
"""

import re
from collections import defaultdict
from collections.abc import Iterator
from dataclasses import dataclass, field

from wrfdb_common.names import name_key
from wrfdb_common.slugs import Object, Objects, english, ref_to_id

from wrfdb_db_build.texts import Localizations

PREMIUM_PILOT_TYPE = "DA_PilotType_Legendary.0"
"""Hero pilots, sold for real money; every other pilot is a common one."""
PARTS = ("Chassis", "Torso", "Shoulder")
SHOULDER_SIDES = {"L": "Left", "R": "Right"}

_MARK = re.compile(r"Mk\. ([IVX]+)")
_ROMAN = {"I": 1, "V": 5, "X": 10}
_EDGE_PUNCTUATION = re.compile(r"^\W+|\W+$")


@dataclass
class Nicknames:
    by_id: dict[str, str] = field(default_factory=dict)
    conflicts: list[tuple[str, list[str]]] = field(default_factory=list)
    """(nickname, object ids) that several could claim, so that nobody got it."""


def name_of(obj: Object, object_id: str) -> str:
    """The English name, or the id when there is none, which is reported by the checks."""
    try:
        return english(obj.get("name")).strip() or object_id
    except ValueError:
        return object_id


def names_by_language(type_name: str, obj: Object, localizations: Localizations) -> dict[str, str]:
    """Language to name; a language without a translation is left out. English is always there for
    an object that has a slug."""
    if type_name == "Pilot":
        first, last = (_translations(obj.get(f), localizations) for f in ("first_name", _surname_field(obj)))
        return {lang: f"{name} {last.get(lang, '')}".strip() for lang, name in first.items()}
    return _translations(obj.get("name"), localizations)


def _translations(text: Object | None, localizations: Localizations) -> dict[str, str]:
    if not text:
        return {}
    found = {"en": english(text).strip()}
    if text.get("Key") and text.get("TableNamespace"):
        for lang, tables in localizations.items():
            translated = tables.get(text["TableNamespace"], {}).get(text["Key"], "").strip()
            if translated:
                found.setdefault(lang, translated)
    return {lang: name for lang, name in found.items() if name}


def _surname_field(pilot: Object) -> str:
    return "last_name" if pilot.get("last_name") else "second_name"


# --- robot parts ----------------------------------------------------------------------------


@dataclass(frozen=True)
class RobotPart:
    module_id: str
    robot_name: str
    part: str
    """One of PARTS."""
    side: str | None
    variant: str
    """What the module's name adds to the robot's (`Mk. II`), else ""."""

    @property
    def mark(self) -> int:
        """The number of a `Mk.` variant, else 0."""
        found = _MARK.fullmatch(self.variant)
        return _roman(found[1]) if found else 0


def _roman(numeral: str) -> int:
    values = [_ROMAN[c] for c in numeral]
    return sum(-v if i + 1 < len(values) and v < values[i + 1] else v for i, v in enumerate(values))


def robot_parts(objects: Objects) -> Iterator[RobotPart]:
    """Every published part, in the order of the modules."""
    for module_id, module in objects["Module"].items():
        if module.get("production_status") != "Ready" or not module.get("virtual_bot_ref"):
            continue
        group = objects["ModuleGroup"].get(ref_to_id(module["module_group_ref"]), {})
        robot = objects["VirtualBot"].get(ref_to_id(module["virtual_bot_ref"]), {})
        try:
            name, group_name, robot_name = (english(o.get("name")).strip() for o in (module, group, robot))
        except ValueError:
            continue  # the slugs report a name that is missing
        # The end of the group's name: `Titan Chassis` is a Chassis.
        part = next((p for p in PARTS if group_name.endswith(p)), None)
        if part is None or not name:
            continue
        is_variant = robot_name and name.startswith(robot_name + " ")
        yield RobotPart(
            module_id=module_id,
            robot_name=robot_name if is_variant else name,
            part=part,
            side=SHOULDER_SIDES.get(module.get("shoulder_side", "")),
            variant=name.removeprefix(robot_name).strip() if is_variant else "",
        )


def aliases(objects: Objects) -> dict[str, list[str]]:
    """Module id to its aliases. When a robot has several modules for one part, the plain
    `<robot> <part>` goes to the lowest `Mk.`, or to all of them if they have no marks."""
    parts = list(robot_parts(objects))
    marks = defaultdict(list)
    for part in parts:
        if part.mark:
            marks[part.robot_name, part.part].append(part.mark)

    found = {}
    for part in parts:
        base = f"{part.robot_name} {part.part}"
        names = [f"{base} {part.variant}"] if part.variant else []
        if part.side:
            names += [f"{base} {part.side}", f"{part.robot_name} {part.side} {part.part}"]
        if part.mark == min(marks[part.robot_name, part.part], default=0):
            names.append(base)
        found[part.module_id] = names
    return found


# --- nicknames ------------------------------------------------------------------------------


def _first_name(pilot: Object) -> str:
    """`Marcus` for both Marcus Shedd (two fields) and Marcus Davis (one field)."""
    words = english(pilot.get("first_name")).split()
    if not words:
        return ""
    has_surname = english(pilot.get(_surname_field(pilot))).strip()
    return _EDGE_PUNCTUATION.sub("", " ".join(words) if has_surname else words[0])


def nicknames(objects: Objects) -> Nicknames:
    """Of pilots with the same first name, the only premium one gets it; else nobody does."""
    pilots = objects["Pilot"]
    claims: dict[str, list[tuple[str, str]]] = defaultdict(list)
    for pilot_id, pilot in pilots.items():
        try:
            nickname = _first_name(pilot)
            full_name = names_by_language("Pilot", pilot, {}).get("en", "")
        except ValueError:
            continue  # the slugs report it
        if name_key(nickname) and name_key(nickname) != name_key(full_name):
            claims[name_key(nickname)].append((pilot_id, nickname))
    for part in robot_parts(objects):
        if part.part == "Chassis":
            nickname = f"{part.robot_name} Legs"
            claims[name_key(nickname)].append((part.module_id, nickname))

    result = Nicknames()
    for key, holders in claims.items():
        premium = [h for h in holders if _is_premium(pilots.get(h[0], {}))]
        winners = holders if len(holders) == 1 else premium
        if len(winners) == 1:
            object_id, nickname = winners[0]
            result.by_id[object_id] = nickname
        else:
            result.conflicts.append((key, [object_id for object_id, _ in holders]))
    return result


def _is_premium(pilot: Object) -> bool:
    ref = pilot.get("pilot_type_ref")
    return bool(ref) and ref_to_id(ref) == PREMIUM_PILOT_TYPE
