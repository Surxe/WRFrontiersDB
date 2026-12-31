import os
import unittest
from unittest import mock

os.environ["SHOULD_PARSE"] = "false"
os.environ.setdefault("EXPORT_DIR", "/tmp/test_export")
os.environ.setdefault("OUTPUT_DIR", "/tmp/test_output")


from wrfdb_parser.parse.parsers import ability as ability_parser  # noqa: E402

WEAPON_REF = "OBJID_CharacterModule::BP_Weapon_TeslaFeed.0"


class TestAbilityWeaponHoist(unittest.TestCase):
    """WeaponInfos under detail.spawn_actor_action.ActorClass moves to weapon_char_module_ref."""

    def _parse(self, detail):
        ability = ability_parser.Ability.__new__(ability_parser.Ability)
        ability.id = "BP_Module_Test_Torso.1"
        ability.source_data = {}
        with mock.patch.object(ability_parser.Ability, "_parse_from_data", return_value={"detail": detail}):
            ability._parse()
        return ability

    def test_emptied_containers_are_dropped(self):
        ability = self._parse(
            {
                "EffectType": "Support",
                "spawn_actor_action": {"ActorClass": {"WeaponInfos": WEAPON_REF}},
            }
        )
        self.assertEqual(ability.weapon_char_module_ref, WEAPON_REF)
        self.assertEqual(ability.detail, {"EffectType": "Support"})

    def test_remaining_data_is_kept(self):
        ability = self._parse(
            {
                "spawn_actor_action": {
                    "ActorClass": {"WeaponInfos": WEAPON_REF, "LifeTime": 10.0},
                    "FlyTime": 1.0,
                },
            }
        )
        self.assertEqual(ability.weapon_char_module_ref, WEAPON_REF)
        self.assertEqual(
            ability.detail,
            {
                "spawn_actor_action": {"ActorClass": {"LifeTime": 10.0}, "FlyTime": 1.0},
            },
        )


if __name__ == "__main__":
    unittest.main()
