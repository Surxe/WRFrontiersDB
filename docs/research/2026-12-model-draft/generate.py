"""Draft the Pydantic models of packages/models from the published data (G-0010-6).

    python3 generate.py <WRFrontiersDB-Data>/current/Objects <out dir>

Writes one module per group of types, and optional.json: every field that some objects do not
have, with counts. Kept as it was run: the models have been edited by hand since.

A field is strict when something other than drive mode reads it (the inventory's fields.json).
Everything beside a strict field is declared too, as Any, so that the list of fields is whole.
"""

import collections
import json
import re
import sys
from pathlib import Path

INVENTORY = Path(__file__).resolve().parents[1] / "2026-12-field-inventory" / "fields.json"

GROUPS = {
    "modules": "Module ModuleCategory ModuleClass ModuleGroup ModuleRarity ModuleSocketType ModuleStat "
    "ModuleStatsTable ModuleTag ModuleType Stat ArmorZone",
    "characters": "Ability Character CharacterClass CharacterModule CharacterPreset ChassisAnimation MovementType "
    "VirtualBot",
    "pilots": "Pilot PilotClass PilotPersonality PilotTalent PilotTalentType PilotType",
    "matches": "BotAIPreset BotNames DropTeam GameMode HonorReward League Map Powerup",
    "economy": "ContentUnlock Currency GroupReward ProgressionTable RarityUpgradeCost ScrapReward ShopCard UpgradeCost",
    "customization": "CustomizationRarity CustomizationType Decal Faction Material Rarity Skin Weathering",
}
NAMES = {  # class names for sub-objects
    "Module.character_module_mounts[]": "CharacterModuleMount",
    "Module.module_scalars": "ModuleScalars",
    "Module.module_scalars.levels": "ModuleLevels",
    "Module.abilities_scalars[]": "AbilityScalars",
    "Module.abilities_scalars[].levels": "AbilityLevels",
    "Module.sockets[]": "ModuleSocket",
    "CharacterModule.meshes[]": "ModuleMesh",
    "CharacterPreset.modules[]": "PresetModule",
    "CharacterPreset.pilot": "PresetPilot",
    "Map.files": "MapFiles",
    "Map.modes[]": "MapMode",
    "Pilot.levels[]": "PilotLevel",
    "Pilot.sell_price": "Price",
    "PilotTalent.pilots_with_this_talent[]": "TalentPilot",
    "PilotTalent.stats[]": "TalentStat",
}
# Open maps on Module: the references are fields, every other value is untyped (docs/schema.md, 1.6).
STAT_MAPS = {
    "Module.module_scalars.levels.constants",
    "Module.module_scalars.levels.variables[]",
    "Module.abilities_scalars[].levels.constants",
    "Module.abilities_scalars[].levels.variables[]",
}
TEXT_KEYS = {"Key", "TableNamespace", "en", "InvariantString"}


def drive_only(entry) -> bool:
    files = [f for fs in entry["read_by"].values() for f in fs]
    return all("src/scripts/movement/" in f or "map_viewer/drive/" in f for f in files)


def scalar(values, where: str) -> str:
    kinds = {type(v) for v in values}
    if kinds == {str}:
        refs = {m[1] if (m := re.match(r"OBJID_(\w+)::", v)) else None for v in values}
        return f'Annotated[str, Ref("{refs.pop()}")]' if len(refs) == 1 and None not in refs else "str"
    if kinds == {bool}:
        return "bool"
    if kinds == {int}:
        return "int"
    if kinds <= {int, float}:
        return "float"
    raise ValueError(f"{where}: strict, but mixed: {kinds}")


class Drafter:
    def __init__(self, objects_dir: Path):
        self.objects_dir = objects_dir
        entries = json.loads(INVENTORY.read_text())
        self.strict = {f"{e['type']}.{e['field']}" for e in entries if not drive_only(e)}
        self.drive = {f"{e['type']}.{e['field']}" for e in entries if drive_only(e)}
        self.optional = []

    def is_strict(self, path: str) -> bool:
        return any(s == path or s.startswith((path + ".", path + "[]")) for s in self.strict)

    def typed(self, values, path: str, classes: list) -> str:
        """The annotation for a strict value; adds the classes it needs."""
        nullable = " | None" if any(v is None for v in values) else ""
        values = [v for v in values if v is not None]
        if path in STAT_MAPS:
            return "StatValues" + nullable
        if all(isinstance(v, list) for v in values):
            return f"list[{self.typed([x for v in values for x in v], path + '[]', classes)}]" + nullable
        if all(isinstance(v, dict) for v in values):
            keys = {k for v in values for k in v}
            if keys <= TEXT_KEYS:
                return "Text" + nullable
            if keys == {"RGBA", "Hex"}:
                return "Color" + nullable
            if keys == {"image_path", "color"}:
                n = sum("color" in v for v in values)
                if n == len(values):
                    return "ColorBadge" + nullable
                entry = {"field": f"{path}.color", "present": n, "of": len(values), "read": "unread"}
                self.optional.append(entry)
                return "Badge" + nullable
            if f"{path}.{{key}}" in self.strict:
                return f"dict[str, {scalar([x for v in values for x in v.values()], path)}]" + nullable
            name = NAMES[path]
            classes.append(self.model(name, "WrfModel", values, path, classes))
            return name + nullable
        return scalar(values, path) + nullable

    def model(self, name: str, base: str, objs: list, path: str, classes: list) -> str:
        counts = collections.Counter(k for o in objs for k in o)
        order = list(dict.fromkeys(k for o in sorted(objs, key=len, reverse=True) for k in o))
        checked, loose = [], []
        for key in order:
            where, n = f"{path}.{key}", counts[key]
            values = [o[key] for o in objs if key in o]
            strict = self.is_strict(where)
            if n < len(objs):
                read = "strict" if strict else "drive" if any(d.startswith(where) for d in self.drive) else "unread"
                self.optional.append({"field": where, "present": n, "of": len(objs), "read": read})
            if key == "id" and base == "GameObject":
                continue  # on the base class
            if strict:
                kind = self.typed(values, where, classes)
                absent = f" | MISSING = MISSING  # {n} of {len(objs)}" if n < len(objs) else ""
                checked.append(f"    {key}: {kind}{absent}")
            else:
                loose.append(f"    {key}: {'dict[str, Any] | MISSING' if key == 'misc' else 'Any'} = MISSING")
        lines = [f"class {name}({base}):", *checked]
        if loose:
            lines += ([""] if checked else []) + ["    # Not checked", *loose]
        return "\n".join(lines) + "\n"

    def group(self, types: str) -> str:
        classes = []
        for t in types.split():
            objs = list(json.loads((self.objects_dir / f"{t}.json").read_text()).values())
            classes.append(self.model(t, "GameObject", objs, t, classes))
        body = "\n\n".join(classes)
        shared = [
            n
            for n in ("Badge", "Color", "ColorBadge", "GameObject", "Ref", "StatValues", "Text", "WrfModel")
            if re.search(rf"\b{n}\b", body)
        ]
        typing = [n for n in ("Annotated", "Any") if re.search(rf"\b{n}\b", body)]
        head = [f"from typing import {', '.join(typing)}", ""] if typing else []
        head += ["from pydantic import MISSING", ""] if "MISSING" in body else []
        return "\n".join([*head, f"from wrfdb_models.base import {', '.join(shared)}", "", "", body])


def main(objects_dir: str, out_dir: str) -> None:
    drafter = Drafter(Path(objects_dir))
    found = {f.stem for f in Path(objects_dir).glob("*.json")}
    listed = set(" ".join(GROUPS.values()).split())
    if found != listed:
        raise SystemExit(f"types not in GROUPS, or gone: {sorted(found ^ listed)}")
    out = Path(out_dir)
    for name, types in GROUPS.items():
        (out / f"{name}.py").write_text(drafter.group(types))
    lines = ",\n".join(json.dumps(e) for e in drafter.optional)
    (out / "optional.json").write_text(f"[\n{lines}\n]\n")


if __name__ == "__main__":
    main(*sys.argv[1:])
