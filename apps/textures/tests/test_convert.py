import json
import tempfile
import unittest
from pathlib import Path

from PIL import Image
from wrfdb_models.assets import AssetList

from wrfdb_textures.convert import ConvertError, convert


class ConvertCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.parsed, self.textures, self.out = (self.folder / n for n in ("parsed", "textures", "out"))
        for name in ("Models/Gun.0.json", "Maps/EM2.collision.bin", "Rigs/CR.json"):
            file = self.parsed / name
            file.parent.mkdir(parents=True)
            file.write_text(f"content of {name}")
        self.listed = []

    def add_image(self, name: str, width: int, height: int, color=(200, 30, 30, 128)) -> None:
        file = self.textures / f"Game/{name}.png"
        file.parent.mkdir(parents=True, exist_ok=True)
        image = Image.new("RGBA", (width, height), color)
        image.putpixel((width // 2, height // 2), (0, 255, 0, 255))
        image.save(file)
        self.listed.append(f"/Game/{name}")

    def convert(self, out: Path | None = None):
        (self.parsed / "Image.json").write_text(json.dumps(self.listed))
        return convert(self.parsed, self.textures, out or self.out)

    def files(self, out: Path | None = None) -> dict[str, bytes]:
        root = (out or self.out) / "files"
        return {f.relative_to(root).as_posix(): f.read_bytes() for f in root.rglob("*") if f.is_file()}

    def image(self, name: str, size: str = "") -> Image.Image:
        content_hash = self.done.assets.textures[f"/Game/{name}"].hash
        with Image.open(self.out / f"files/textures/Game/{name}.{content_hash}{size}.webp") as image:
            image.load()
        return image


class TestTextures(ConvertCase):
    def test_copies_follow_the_longest_side(self):
        sizes = {"a": (128, 128), "b": (60, 129), "c": (512, 200), "d": (1088, 400)}
        for name, size in sizes.items():
            self.add_image(name, *size)
        self.done = self.convert()
        found = self.done.assets.textures
        self.assertEqual({n: (found[f"/Game/{n}"].width, found[f"/Game/{n}"].height) for n in sizes}, sizes)
        self.assertEqual([found[f"/Game/{n}"].copies for n in sizes], [[], [128], [128], [128, 512]])
        self.assertEqual(self.image("d").size, (1088, 400))
        self.assertEqual(self.image("d", ".512").size, (512, 188))
        self.assertEqual(self.image("d", ".128").size, (128, 47))
        self.assertEqual(len([f for f in self.files() if f.startswith("textures/")]), 4 * 2 + 4)

    def test_small_image_and_its_copy_are_lossless(self):
        self.add_image("small", 256, 100)
        self.add_image("large", 257, 100)
        self.done = self.convert()
        with Image.open(self.textures / "Game/small.png") as original:
            self.assertEqual(self.image("small").convert("RGBA").tobytes(), original.tobytes())
        for name, chunk in (("small", b"VP8L"), ("large", b"VP8 ")):  # WebP's lossless and lossy data
            for size in ("", ".128"):
                content_hash = self.done.assets.textures[f"/Game/{name}"].hash
                self.assertIn(chunk, self.files()[f"textures/Game/{name}.{content_hash}{size}.webp"])

    def test_original_is_kept_as_it_is(self):
        self.add_image("a", 10, 10)
        ((_, texture),) = self.convert().assets.textures.items()
        original = (self.textures / "Game/a.png").read_bytes()
        self.assertEqual(self.files()[f"textures/Game/a.{texture.hash}.png"], original)

    def test_changed_image_gets_other_names(self):
        self.add_image("a", 10, 10)
        old = self.convert().assets.textures["/Game/a"].hash
        self.add_image("a", 10, 10, color=(0, 0, 0, 255))
        self.assertNotEqual(self.convert().assets.textures["/Game/a"].hash, old)

    def test_same_input_gives_the_same_bytes(self):
        self.add_image("a", 600, 300)
        again = self.folder / "again"
        self.convert()
        self.convert(again)
        self.assertEqual(self.files(), self.files(again))
        self.assertEqual((self.out / "assets.json").read_bytes(), (again / "assets.json").read_bytes())

    def test_image_of_an_older_game_is_left_out(self):
        self.add_image("old", 10, 10)
        self.listed.clear()
        self.add_image("a", 10, 10)
        self.assertEqual(list(self.convert().assets.textures), ["/Game/a"])

    def test_listed_image_without_a_file_is_reported(self):
        self.add_image("a", 10, 10)
        self.listed.append("/Engine/gone")
        self.assertEqual(self.convert().not_exported, ["/Engine/gone"])


class TestFiles(ConvertCase):
    def test_other_files_are_copied_under_their_hash(self):
        self.add_image("a", 10, 10)
        listed = self.convert().assets.files
        self.assertEqual(set(listed), {"Models/Gun.0.json", "Maps/EM2.collision.bin", "Rigs/CR.json"})
        name = f"Maps/EM2.collision.{listed['Maps/EM2.collision.bin']}.bin"
        self.assertEqual(self.files()[name], b"content of Maps/EM2.collision.bin")

    def test_written_list_is_the_returned_one(self):
        self.add_image("a", 10, 10)
        done = self.convert()
        self.assertEqual(AssetList.model_validate_json((self.out / "assets.json").read_bytes()), done.assets)

    def test_earlier_output_is_replaced(self):
        self.add_image("a", 10, 10)
        self.convert()
        self.add_image("a", 11, 11)
        self.convert()
        self.assertEqual(len([f for f in self.files() if f.startswith("textures/")]), 2)


class TestStops(ConvertCase):
    def assert_stops(self, message: str) -> None:
        with self.assertRaisesRegex(ConvertError, message):
            self.convert()
        self.assertFalse((self.out / "assets.json").exists())

    def test_folder_of_something_else_is_not_replaced(self):
        self.add_image("a", 10, 10)
        self.out.mkdir()
        (self.out / "mine").write_text("mine")
        self.assert_stops("not empty")
        self.assertTrue((self.out / "mine").exists())

    def test_parse_without_maps(self):
        self.add_image("a", 10, 10)
        (self.parsed / "Maps/EM2.collision.bin").unlink()
        self.assert_stops("Maps has no files")

    def test_wrong_textures_folder(self):
        self.listed = ["/Game/a"]
        self.assert_stops("has none of the 1 images")

    def test_broken_image(self):
        self.add_image("a", 10, 10)
        file = self.textures / "Game/a.png"
        file.write_bytes(file.read_bytes()[:60])
        self.assert_stops("a.png")

    def test_path_out_of_the_folder(self):
        self.listed = ["/../a"]
        self.assert_stops("not an image path")


if __name__ == "__main__":
    unittest.main()
