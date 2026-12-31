import unittest

from pydantic import ValidationError

from wrfdb_models.assets import AssetList, file_name, original_name, texture_name

HASH = "0123456789abcdef"


class TestNames(unittest.TestCase):
    def test_texture(self):
        self.assertEqual(texture_name("/Game/T_A", HASH), f"textures/Game/T_A.{HASH}.webp")
        self.assertEqual(texture_name("/Game/T_A", HASH, 128), f"textures/Game/T_A.{HASH}.128.webp")
        self.assertEqual(original_name("/Game/T_A", HASH), f"textures/Game/T_A.{HASH}.png")

    def test_other_file_keeps_the_dots_in_its_name(self):
        self.assertEqual(file_name("Models/BP_Alpha.0.json", HASH), f"Models/BP_Alpha.0.{HASH}.json")
        self.assertEqual(file_name("Maps/EM2.collision.bin", HASH), f"Maps/EM2.collision.{HASH}.bin")


class TestAssetList(unittest.TestCase):
    def test_hash_of_another_form_is_refused(self):
        with self.assertRaises(ValidationError):
            AssetList(textures={}, files={"Models/A.json": "../x"})


if __name__ == "__main__":
    unittest.main()
