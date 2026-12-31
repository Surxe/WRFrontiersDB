"""The models against small examples, and against the published data where a clone of it is found."""

import json
import os
import unittest
from pathlib import Path

from wrfdb_models import MODELS, problems

ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = Path(os.environ.get("WRFDB_DATA_DIR") or ROOT.parent / "WRFrontiersDB-Data")
OBJECTS_DIR = DATA_DIR / "current" / "Objects"

NAME = {"Key": "MAP_Dust", "TableNamespace": "Maps", "en": "Dust"}
STAT = {"id": "S", "short_key": "Armor"}


class TestProblems(unittest.TestCase):
    def test_absent_optional_field_is_accepted(self):
        self.assertEqual(problems("ModuleStat", {"S": STAT}), [])

    def test_null_in_an_optional_field_is_reported(self):
        self.assertEqual(len(problems("ModuleStat", {"S": {**STAT, "unit_scaler": None}})), 1)

    def test_missing_required_field_is_reported(self):
        self.assertEqual(problems("ModuleStat", {"S": {"id": "S"}}), ["ModuleStat S: short_key: Field required"])

    def test_values_are_not_converted(self):
        self.assertEqual(len(problems("ModuleStat", {"S": {**STAT, "decimal_places": "2"}})), 1)
        self.assertEqual(len(problems("ModuleStat", {"S": {**STAT, "decimal_places": 2.0}})), 1)

    def test_undeclared_and_unchecked_fields_are_accepted(self):
        stat = {**STAT, "a_new_field": [1], "more_is_better": "changed"}
        self.assertEqual(problems("ModuleStat", {"S": stat}), [])

    def test_reference_to_another_type_is_reported(self):
        self.assertEqual(problems("Stat", {"S": {"id": "S", "module_stat_ref": "OBJID_ModuleStat::X.0"}}), [])
        self.assertEqual(len(problems("Stat", {"S": {"id": "S", "module_stat_ref": "OBJID_Module::X.0"}})), 1)

    def test_text_without_key_or_string_is_reported(self):
        self.assertEqual(problems("ModuleStat", {"S": {**STAT, "stat_name": NAME}}), [])
        self.assertEqual(len(problems("ModuleStat", {"S": {**STAT, "stat_name": {"en": "Dust"}}})), 1)

    def test_id_that_differs_from_the_key_is_reported(self):
        self.assertEqual(problems("ModuleStat", {"T": STAT}), ["ModuleStat T: its id is S"])

    def test_queued_map_needs_names_and_files(self):
        files = {"base": "a.glb", "pins": "a.json", "collision": "a.bin"}
        game_map = {"id": "M", "queued": False, "files": files, "modes": [{"id": "CTF"}]}
        self.assertEqual(problems("Map", {"M": game_map}), [])
        (problem,) = problems("Map", {"M": {**game_map, "queued": True}})
        self.assertIn("a queued map needs name, CTF.name, CTF.file", problem)

    def test_ready_module_needs_name_levels_and_stats_table(self):
        module = {
            "id": "M",
            "inventory_icon_path": "/icon",
            "module_rarity_ref": "OBJID_ModuleRarity::R",
            "character_module_mounts": [],
            "module_scalars": {},
            "faction_ref": "OBJID_Faction::F",
            "module_classes_refs": [],
            "module_type_ref": "OBJID_ModuleType::T",
            "module_group_ref": "OBJID_ModuleGroup::G",
        }
        self.assertEqual(problems("Module", {"M": module}), [])
        (problem,) = problems("Module", {"M": {**module, "production_status": "Ready"}})
        for field in ("name", "module_stats_table_ref", "module_scalars.levels", "module_scalars.levels.variables"):
            self.assertIn(field, problem)

    def test_type_without_a_model_is_reported(self):
        self.assertEqual(problems("Unheard", {}), ["Unheard: no model"])


@unittest.skipUnless(OBJECTS_DIR.is_dir(), f"no published data at {OBJECTS_DIR}")
class TestPublishedData(unittest.TestCase):
    def test_every_type_has_a_model_and_the_reverse(self):
        self.assertEqual({f.stem for f in OBJECTS_DIR.glob("*.json")}, set(MODELS))

    def test_every_object_passes(self):
        for file in sorted(OBJECTS_DIR.glob("*.json")):
            with self.subTest(file.stem):
                self.assertEqual(problems(file.stem, json.loads(file.read_text(encoding="utf-8"))), [])


if __name__ == "__main__":
    unittest.main()
