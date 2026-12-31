"""Aliases of robot parts, and nicknames of pilots and chassis."""

import unittest

from wrfdb_db_build.names import aliases, name_of, names_by_language, nicknames

PREMIUM = "OBJID_PilotType::DA_PilotType_Legendary.0"
COMMON = "OBJID_PilotType::DA_PilotType_Common.0"
GROUPS = {
    "titan-chassis": {"name": {"en": "Titan Chassis"}},
    "non-titan-torsos": {"name": {"en": "Torso"}},
    "non-titan-shoulder": {"name": {"en": "Shoulder"}},
    "light-weapon": {"name": {"en": "Light Weapon"}},
}
ROBOTS = {"wyrm": {"name": {"en": "Wyrm"}}, "relic-bulgasari": {"name": {"en": "Relic Bulgasari"}}}


def hero(first: str, second: str) -> dict:
    return {"first_name": {"en": first}, "second_name": {"en": second}, "pilot_type_ref": PREMIUM}


def common(name: str, pilot_type_ref: str = COMMON) -> dict:
    return {"first_name": {"en": name}, "pilot_type_ref": pilot_type_ref}


def module(name: str, group: str, status: str = "Ready", robot: str | None = "wyrm", **extra) -> dict:
    obj = {"name": {"en": name}, "production_status": status, "module_group_ref": f"OBJID_ModuleGroup::{group}"}
    if robot:
        obj["virtual_bot_ref"] = f"OBJID_VirtualBot::{robot}"
    return obj | extra


def game(pilots: dict | None = None, modules: dict | None = None) -> dict:
    return {"Pilot": pilots or {}, "Module": modules or {}, "ModuleGroup": GROUPS, "VirtualBot": ROBOTS}


class TestNames(unittest.TestCase):
    def test_only_translated_languages_are_given(self):
        text = {"Key": "K", "TableNamespace": "N", "en": "Wyrm"}
        strings = {"en": {"N": {"K": "Wyrm"}}, "ru": {"N": {"K": "Вирм"}}, "de": {"N": {}}}
        self.assertEqual(names_by_language("Module", {"name": text}, strings), {"en": "Wyrm", "ru": "Вирм"})

    def test_object_without_a_name_goes_by_its_id(self):
        self.assertEqual(name_of({"name": {"Key": "K", "TableNamespace": "N"}}, "x"), "x")


class TestAliases(unittest.TestCase):
    def assert_aliases(self, modules: dict, expected: dict) -> None:
        self.assertEqual(aliases(game(modules=modules)), expected)

    def test_part_from_group_name(self):
        self.assert_aliases(
            {"chassis": module("Wyrm", "titan-chassis"), "torso": module("Wyrm", "non-titan-torsos")},
            {"chassis": ["Wyrm Chassis"], "torso": ["Wyrm Torso"]},
        )

    def test_shoulder_side_both_ways(self):
        self.assert_aliases(
            {"l": module("Wyrm", "non-titan-shoulder", shoulder_side="L")},
            {"l": ["Wyrm Shoulder Left", "Wyrm Left Shoulder", "Wyrm Shoulder"]},
        )

    def test_variants_and_the_plain_name_to_the_lowest_mark(self):
        robot = "relic-bulgasari"
        self.assert_aliases(
            {
                "mk2": module("Relic Bulgasari Mk. II", "non-titan-shoulder", robot=robot, shoulder_side="L"),
                "mk1": module("Relic Bulgasari Mk. I", "non-titan-shoulder", robot=robot, shoulder_side="R"),
            },
            {
                "mk2": [
                    "Relic Bulgasari Shoulder Mk. II",
                    "Relic Bulgasari Shoulder Left",
                    "Relic Bulgasari Left Shoulder",
                ],
                "mk1": [
                    "Relic Bulgasari Shoulder Mk. I",
                    "Relic Bulgasari Shoulder Right",
                    "Relic Bulgasari Right Shoulder",
                    "Relic Bulgasari Shoulder",
                ],
            },
        )

    def test_unranked_siblings_all_get_the_plain_name(self):
        sides = {side: module("Wyrm", "non-titan-shoulder", shoulder_side=side) for side in "LR"}
        self.assertEqual([a[-1] for a in aliases(game(modules=sides)).values()], ["Wyrm Shoulder", "Wyrm Shoulder"])

    def test_other_and_unpublished_modules_have_none(self):
        self.assert_aliases(
            {
                "weapon": module("Scourge", "light-weapon", robot=None),
                "robotless": module("Wyrm", "titan-chassis", robot=None),
                "unreleased": module("Wyrm", "titan-chassis", status="InDevelopment"),
            },
            {},
        )


class TestNicknames(unittest.TestCase):
    def assert_nicknames(self, pilots: dict, expected: dict, conflicts=()) -> None:
        found = nicknames(game(pilots))
        self.assertEqual((found.by_id, found.conflicts), (expected, list(conflicts)))

    def test_hero_first_name_field(self):
        self.assert_nicknames({"p": hero("Marcus", "Shedd")}, {"p": "Marcus"})

    def test_common_first_word_without_quotes(self):
        pilots = {"a": common("Marcus Davis"), "b": common('"Hammer" Petrova'), "c": common('\ufeff"Wild" Wilson')}
        self.assert_nicknames(pilots, {"a": "Marcus", "b": "Hammer", "c": "Wild"})

    def test_hero_with_whole_name_in_first_name(self):
        self.assert_nicknames({"p": common("Emma James", PREMIUM)}, {"p": "Emma"})

    def test_single_name_gets_no_nickname(self):
        self.assert_nicknames({"a": common("Echo"), "b": hero("Ever", " ")}, {})

    def test_premium_wins(self):
        self.assert_nicknames({"davis": common("Marcus Davis"), "shedd": hero("Marcus", "Shedd")}, {"shedd": "Marcus"})

    def test_two_premiums_conflict(self):
        pilots = {"a": hero("Marcus", "Shedd"), "b": hero("Marcus", "Other"), "c": common("Marcus Davis")}
        self.assert_nicknames(pilots, {}, [("marcus", ["a", "b", "c"])])

    def test_commons_only_conflict(self):
        pilots = {"a": common("Sarah Ali"), "b": common("Sarah Nguyen"), "c": common("Rex Cole")}
        self.assert_nicknames(pilots, {"c": "Rex"}, [("sarah", ["a", "b"])])

    def test_chassis_is_its_robots_legs(self):
        modules = {
            "chassis": module("Wyrm", "titan-chassis"),
            "torso": module("Wyrm", "non-titan-torsos"),
            "unreleased": module("Ghost", "titan-chassis", status="InDevelopment"),
        }
        self.assertEqual(nicknames(game(modules=modules)).by_id, {"chassis": "Wyrm Legs"})

    def test_shared_legs_conflict(self):
        found = nicknames(game(modules={i: module("Wyrm", "titan-chassis") for i in "ab"}))
        self.assertEqual((found.by_id, found.conflicts), ({}, [("wyrm legs", ["a", "b"])]))


if __name__ == "__main__":
    unittest.main()
