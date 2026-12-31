"""The registry: only ever added to, and stopped by a change that breaks codes."""

import copy
import unittest

from examples import ref
from wrfdb_build_codes import BuildCodec

from wrfdb_db_build.build_codes import empty_registry, update_registry


def module(type_id: str, sockets=(), status: str = "Ready") -> dict:
    return {
        "module_type_ref": ref("ModuleType", type_id),
        "production_status": status,
        "sockets": [{"name": name, "socket_type_ref": ref("ModuleSocketType", st)} for name, st in sockets],
    }


def socket_type(accepts: list[str], required: bool) -> dict:
    return {"required": required, "compatible_module_types_refs": [ref("ModuleType", t) for t in accepts]}


TORSO_SOCKETS = [("Shoulder_L", "SL"), ("Ability", "AB")]
BUILD = {"chassis": "C2", "torso": "T1", "Shoulder_L": "S1", "Shoulder_L.Shoulder_Weapon_0": "W2"}


def game() -> dict:
    """A small robot: chassis -> torso -> left shoulder (+ weapon) and optional gear."""
    return {
        "ModuleType": {"Chassis": {"is_root_module": True}, "Torso": {}, "Shoulder": {}, "Weapon": {}, "Ability": {}},
        "ModuleSocketType": {
            "TS": socket_type(["Torso"], True),
            "SL": socket_type(["Shoulder"], True),
            "W": socket_type(["Weapon"], False),
            "AB": socket_type(["Ability"], False),
        },
        "Module": {
            "C2": module("Chassis", [("Root", "TS")]),
            "C1": module("Chassis", [("Root", "TS")]),
            "T1": module("Torso", TORSO_SOCKETS),
            "S1": module("Shoulder", [("Shoulder_Weapon_0", "W")]),
            "W2": module("Weapon"),
            "W1": module("Weapon"),
            "A1": module("Ability"),
            "Wx": module("Weapon", status="Hidden"),
        },
    }


class TestUpdateRegistry(unittest.TestCase):
    def setUp(self):
        self.game = game()
        self.registry = empty_registry()
        self.update()

    def update(self) -> None:
        self.registry, errors = update_registry(self.game, self.registry)
        self.assertEqual(errors, [])

    def candidates(self, socket: str) -> list[str]:
        return self.registry["sockets"][socket]["candidates"]

    def test_first_registry_is_sorted_by_id(self):
        self.assertEqual(self.candidates("chassis"), ["C1", "C2"])
        self.assertEqual(self.candidates("W"), ["W1", "W2"])
        self.assertNotIn("Wx", self.registry["modules"])  # not released
        self.assertIs(self.registry["sockets"]["W"]["required"], False)

    def test_same_game_changes_nothing(self):
        before = copy.deepcopy(self.registry)
        self.update()
        self.assertEqual(self.registry, before)

    def test_released_module_is_appended_and_codes_keep_their_meaning(self):
        code = BuildCodec(self.registry).encode(BUILD)
        self.game["Module"]["W0"] = module("Weapon")
        self.game["Module"]["Wx"]["production_status"] = "Ready"
        self.update()
        self.assertEqual(self.candidates("W"), ["W1", "W2", "W0", "Wx"])
        self.assertEqual(BuildCodec(self.registry).decode(code), BUILD)

    def test_new_fit_is_appended(self):
        self.game["ModuleSocketType"]["AB"]["compatible_module_types_refs"].append(ref("ModuleType", "Weapon"))
        self.update()
        self.assertEqual(self.candidates("AB"), ["A1", "W1", "W2"])

    def test_new_optional_socket_is_appended_to_the_module(self):
        self.game["Module"]["T1"] = module("Torso", [("Torso_Weapon_0", "W"), *TORSO_SOCKETS])
        self.update()
        self.assertEqual(
            self.registry["modules"]["T1"]["sockets"],
            [["Shoulder_L", "SL"], ["Ability", "AB"], ["Torso_Weapon_0", "W"]],
        )

    def test_socket_reorder_is_ignored(self):
        self.game["Module"]["T1"] = module("Torso", list(reversed(TORSO_SOCKETS)))
        self.update()
        self.assertEqual(self.registry["modules"]["T1"]["sockets"], [["Shoulder_L", "SL"], ["Ability", "AB"]])

    def assert_breaks(self, message: str) -> None:
        before = copy.deepcopy(self.registry)
        _, errors = update_registry(self.game, self.registry)
        self.assertTrue(any(message in e for e in errors), errors)
        self.assertEqual(self.registry, before)

    def test_new_required_socket_is_an_error(self):
        self.game["Module"]["T1"] = module("Torso", [*TORSO_SOCKETS, ("Shoulder_R", "SL")])
        self.assert_breaks("gained a required socket")

    def test_lost_socket_is_an_error(self):
        self.game["Module"]["T1"] = module("Torso", TORSO_SOCKETS[:1])
        self.assert_breaks("lost its Ability socket")

    def test_socket_type_change_is_an_error(self):
        self.game["Module"]["T1"] = module("Torso", [("Shoulder_L", "SL"), ("Ability", "W")])
        self.assert_breaks("changed type")

    def test_lost_fit_is_an_error(self):
        self.game["Module"]["W1"]["module_type_ref"] = ref("ModuleType", "Ability")
        self.assert_breaks("W1 no longer fits W")

    def test_removed_module_is_an_error(self):
        del self.game["Module"]["W1"]
        self.assert_breaks("no longer in the data")

    def test_required_flag_change_is_an_error(self):
        self.game["ModuleSocketType"]["W"]["required"] = True
        self.assert_breaks("changed required")

    def test_other_format_is_an_error(self):
        self.registry["format"] = 2
        self.assert_breaks("format is 2")


if __name__ == "__main__":
    unittest.main()
