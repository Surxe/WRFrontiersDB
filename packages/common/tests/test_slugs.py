import unittest

from published import load, load_objects, needs_data
from wrfdb_models.routes import ROUTES

from wrfdb_common.slugs import build_slugs, english, preset_id_to_slug, ref_to_id, to_slug


def name(text):
    return {"Key": "k", "TableNamespace": "t", "en": text}


def slugs_of(**types):
    return build_slugs({type_name: types.get(type_name, {}) for type_name in ROUTES})


GROUPS = {"light-weapon": {"name": name("Light Weapon")}, "titan-shoulder": {"name": name("Titan Shoulder")}}


class TestText(unittest.TestCase):
    def test_to_slug(self):
        self.assertEqual(to_slug("  O'Reilly -- Jean_Luc!! "), "oreilly-jean-luc")

    def test_preset_id_to_slug(self):
        for preset_id, slug in {
            "DA_Preset_Bot_AdvRaider.0": "advanced-raider",
            "DA_Preset_Guardian.0": "guardian",
            "DA_Preset_Begin_DevBot_Titan.3": "beginner-dev-titan",
        }.items():
            self.assertEqual(preset_id_to_slug(preset_id), slug)

    def test_english_depends_on_being_localized(self):
        self.assertEqual(english({**name("English"), "InvariantString": "raw"}), "English")
        self.assertEqual(english({"InvariantString": "raw", "en": "x"}), "raw")
        self.assertEqual(english(None), "")
        with self.assertRaises(ValueError):
            english({"Key": "k", "TableNamespace": "t"})

    def test_ref_to_id(self):
        self.assertEqual(ref_to_id("OBJID_VirtualBot::alpha"), "alpha")
        with self.assertRaises(ValueError):
            ref_to_id("alpha")


class TestBuildSlugs(unittest.TestCase):
    def test_pilot_has_first_and_last_name(self):
        pilots = {
            "a": {"first_name": name("Jean-Luc"), "second_name": name("O'Reilly")},
            "b": {"first_name": name("Cher")},
        }
        self.assertEqual(slugs_of(Pilot=pilots).by_type["Pilot"], {"a": "jean-luc-oreilly", "b": "cher"})

    def test_module_has_its_group_and_must_be_ready(self):
        ref = "OBJID_ModuleGroup::light-weapon"
        modules = {
            "a": {"name": name("Laser Cannon"), "production_status": "Ready", "module_group_ref": ref},
            "b": {"name": name("Prototype"), "module_group_ref": ref},
            "c": {"name": name("Orphan"), "production_status": "Ready"},
        }
        found = slugs_of(Module=modules, ModuleGroup=GROUPS).by_type["Module"]
        self.assertEqual(found, {"a": "light-weapon-laser-cannon", "c": "module-orphan"})

    def test_titan_shoulder_has_its_side_and_the_robots_slug(self):
        shoulder = {
            "production_status": "Ready",
            "shoulder_side": "R",
            "module_group_ref": "OBJID_ModuleGroup::titan-shoulder",
            "virtual_bot_ref": "OBJID_VirtualBot::Codename",
        }
        found = slugs_of(Module={"a": shoulder}, ModuleGroup=GROUPS, VirtualBot={"Codename": {"name": name("Norna")}})
        self.assertEqual(found.by_type["Module"], {"a": "titan-shoulder-right-norna"})
        self.assertEqual(found.by_type["VirtualBot"], {"Codename": "norna"})

        without_robot = slugs_of(Module={"a": shoulder}, ModuleGroup=GROUPS)
        self.assertEqual(without_robot.missing, [("Module", "a", "'Codename' not found")])

    def test_character_preset_by_name_or_by_id(self):
        presets = {
            "DA_Preset_X.0": {"name": name("Assembler"), "is_factory_preset": True},
            "DA_Preset_Guardian.0": {"name": name("Ignored")},
        }
        found = slugs_of(CharacterPreset=presets).by_type["CharacterPreset"]
        self.assertEqual(found, {"DA_Preset_X.0": "assembler", "DA_Preset_Guardian.0": "guardian"})

    def test_problems_are_reported(self):
        found = slugs_of(Faction={"a": {"name": name("X")}, "b": {"name": name("x!")}, "c": {"name": name("??")}})
        self.assertEqual(found.collisions, [("Faction", "x", ["a", "b"])])
        self.assertEqual(found.missing, [("Faction", "c", "empty slug")])

    @needs_data
    def test_published_addresses_are_unchanged(self):
        found = build_slugs({type_name: load_objects(type_name) for type_name in ROUTES})
        merged = {object_id: slug for slugs in found.by_type.values() for object_id, slug in slugs.items()}
        # Rarities have no pages; Data's map keeps their old entries until it is next rebuilt.
        published = {i: slug for i, slug in load("index/slug_map.json").items() if not i.startswith("DA_Rarity_")}
        self.assertEqual(merged, published)
        self.assertEqual((found.missing, found.collisions), ([], []))
