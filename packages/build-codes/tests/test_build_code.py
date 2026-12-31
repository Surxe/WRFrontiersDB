"""The Python codec. `build_code.test.ts` tests the TypeScript one in the same way."""

import json
import os
import unittest
from pathlib import Path

import wrfdb_build_codes
from wrfdb_build_codes import FORMAT, BuildCodec, BuildCodeError, TooNew, build_code, slot_key

ROOT = Path(__file__).resolve().parents[3]
INDEX_DIR = Path(os.environ.get("WRFDB_DATA_DIR") or ROOT.parent / "WRFrontiersDB-Data") / "index"
PUBLISHED = ("eDZHG01", {
    "chassis": "DA_Module_ChassisTyr.2",
    "torso": "DA_Module_TorsoHeike.1",
    "Shoulder_L": "DA_Module_ShoulderScorpion.0",
    "Shoulder_L.Shoulder_Weapon_0": "DA_Module_Weapon_Scatter.0",
    "Shoulder_R": "DA_Module_ShoulderInquisitor.0",
    "Ability": "DA_Module_Ability_AmmoGenerator.1",
})  # fmt: skip


def load(file: Path) -> dict:
    return json.loads(file.read_text(encoding="utf-8"))


VECTORS = load(Path(__file__).with_name("vectors.json"))


class VectorCase(unittest.TestCase):
    def check(self, registry: dict, vectors: dict):
        codec = BuildCodec(registry)
        self.assertTrue(vectors["vectors"])
        for v in vectors["vectors"]:
            with self.subTest(code=v["code"]):
                self.assertEqual(codec.encode(v["build"]), v["code"])
                self.assertEqual(codec.decode(v["code"]), v["build"])
        for v in vectors["encode_errors"]:
            with self.subTest(name=v["name"]):
                with self.assertRaises(BuildCodeError) as caught:
                    codec.encode(v["build"])
                self.assertEqual(type(caught.exception).__name__, v["error"])
                self.assertFalse(codec.can_encode(v["build"]))
        for v in vectors["decode_errors"]:
            with self.subTest(code=v["code"]):
                with self.assertRaises(BuildCodeError) as caught:
                    codec.decode(v["code"])
                self.assertEqual(type(caught.exception).__name__, v["error"])

    def test_vectors(self):
        self.check(VECTORS["registry"], VECTORS)

    @unittest.skipUnless(INDEX_DIR.is_dir(), f"no published registry at {INDEX_DIR}")
    def test_published_registry(self):
        registry = load(INDEX_DIR / "build_codes.json")
        self.check(registry, load(INDEX_DIR / "build_code_vectors.json"))
        code, build = PUBLISHED
        self.assertEqual(BuildCodec(registry).decode(code), build)


class TestStableApi(unittest.TestCase):
    """Other apps rely on these names (README); removing one breaks them."""

    def test_names(self):
        self.assertEqual(set(wrfdb_build_codes.__all__), set(build_code.__all__))
        self.assertEqual(
            set(build_code.__all__), {"FORMAT", "Build", "BuildCodec", "BuildCodeError", "TooNew", "slot_key"}
        )
        self.assertTrue(issubclass(TooNew, BuildCodeError))

    def test_another_format_is_refused(self):
        for other in (FORMAT + 1, None):
            with self.assertRaises(BuildCodeError):
                BuildCodec({**VECTORS["registry"], "format": other})


class TestPositions(unittest.TestCase):
    def test_every_position_round_trips(self):
        positions = list(range(build_code.END))
        code = "".join(map(build_code.position_to_chars, positions))
        self.assertEqual(build_code.code_to_positions(code), positions)

    def test_positions_out_of_range_are_refused(self):
        for position in (-1, build_code.END):
            with self.assertRaises(BuildCodeError):
                build_code.position_to_chars(position)


class TestSlotKey(unittest.TestCase):
    def test_torso_socket_is_implied(self):
        self.assertEqual(slot_key(()), "chassis")
        self.assertEqual(slot_key(("Root",)), "torso")
        self.assertEqual(slot_key(("Root", "Shoulder_L", "Shoulder_Weapon_0")), "Shoulder_L.Shoulder_Weapon_0")
