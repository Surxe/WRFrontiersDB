import os
import unittest
from unittest import mock

os.environ["SHOULD_PARSE"] = "false"
os.environ.setdefault("EXPORT_DIR", "/tmp/test_export")
os.environ.setdefault("OUTPUT_DIR", "/tmp/test_output")


from wrfdb_parser.parse import enrichment  # noqa: E402
from wrfdb_parser.parse.enrichment import rekey_robots_by_chassis  # noqa: E402
from wrfdb_parser.parse.parsers.module import Module  # noqa: E402
from wrfdb_parser.parse.parsers.virtual_bot import VirtualBot  # noqa: E402

PURIFIER = ["DA_Module_TorsoInquisitor.1", "DA_Module_ChassisInquisitor.2"]


class TestRobotIds(unittest.TestCase):
    def setUp(self):
        for cls in (Module, VirtualBot):
            patch = mock.patch.dict(cls.objects, clear=True)
            patch.start()
            self.addCleanup(patch.stop)

    def _add_robot(self, robot_id, module_ids):
        VirtualBot(robot_id, {"en": robot_id}, "Mech", [Module.id_to_ref(m) for m in module_ids], [], False)
        for module_id in module_ids:
            module = Module()
            module.id = module_id
            module.virtual_bot_ref = VirtualBot.id_to_ref(robot_id)
            Module.objects[module_id] = module

    def test_rekey_follows_the_chassis_not_the_name(self):
        self._add_robot("purifier", PURIFIER)
        weapon = Module()
        weapon.id = "DA_Module_Weapon.0"
        Module.objects[weapon.id] = weapon

        rekey_robots_by_chassis()

        self.assertEqual(list(VirtualBot.objects), ["VB_Inquisitor"])
        self.assertEqual(VirtualBot.objects["VB_Inquisitor"].id, "VB_Inquisitor")
        for module_id in PURIFIER:
            self.assertEqual(Module.objects[module_id].virtual_bot_ref, "OBJID_VirtualBot::VB_Inquisitor")
        self.assertFalse(hasattr(weapon, "virtual_bot_ref"))

    def test_rekey_chassis_without_the_pattern_raises(self):
        self._add_robot("odd", ["DA_Module_Legs_Odd.0", "DA_Module_TorsoOdd.1"])
        with self.assertRaisesRegex(ValueError, "Robot odd: expected one"):
            rekey_robots_by_chassis()
        self.assertEqual(list(VirtualBot.objects), ["odd"])

    def test_rekey_two_chassis_raises(self):
        self._add_robot("odd", ["DA_Module_ChassisA.0", "DA_Module_ChassisB.0"])
        with self.assertRaisesRegex(ValueError, "Robot odd: expected one"):
            rekey_robots_by_chassis()

    def test_rekey_shared_id_raises(self):
        self._add_robot("one", ["DA_Module_ChassisA.0"])
        self._add_robot("two", ["DA_Module_ChassisA.1"])
        with self.assertRaisesRegex(ValueError, "Robot two: another robot already has the id VB_A"):
            rekey_robots_by_chassis()

    def test_enrich_rekeys_only_when_asked(self):
        steps = [name for name in vars(enrichment) if name.startswith("enrich_")]
        for robot_ids, calls in (("name", 0), ("chassis", 1)):
            with (
                self.subTest(robot_ids),
                mock.patch.multiple(enrichment, **dict.fromkeys(steps, mock.DEFAULT)),
                mock.patch.object(enrichment, "Stat"),
                mock.patch.object(enrichment, "ModuleGroup"),
                mock.patch.object(enrichment, "OPTIONS", mock.Mock(robot_ids=robot_ids)),
                mock.patch.object(enrichment, "rekey_robots_by_chassis") as mock_rekey,
            ):
                enrichment.enrich()
                self.assertEqual(mock_rekey.call_count, calls)


if __name__ == "__main__":
    unittest.main()
