import json
import os
import sys
import tempfile
import types
import unittest
from unittest import mock

os.environ["SHOULD_PARSE"] = "false"
os.environ.setdefault("EXPORT_DIR", "/tmp/test_export")
os.environ.setdefault("OUTPUT_DIR", "/tmp/test_output")


from wrfdb_parser.parse.parsers import model  # noqa: E402
from wrfdb_parser.parse.maps.ueformat import UEFormatError  # noqa: E402

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from maps_fixtures import build_model  # noqa: E402


def _uemodel(version, bones):
    """Uncompressed .uemodel holding only a skeleton."""
    return build_model(bones=bones, compressed=False, version=version)


def _skel_bone(name, parent, pos, scale=(1.0, 1.0, 1.0)):
    return {"name": name, "parent": parent, "pos": list(pos), "rot": [0.0, 0.0, 0.0, 1.0], "scale": list(scale)}


class TestLoadUeformatBones(unittest.TestCase):
    BONES = [
        ("Torso", -1, (0, 0, 0), (0, 0, 0, 1), (1, 1, 1)),
        ("Shoulder_L", 0, (13.65, -216.39, 267.74), (0, 0, 0, 1), (1, 1, 2)),
    ]

    def _load(self, version):
        with tempfile.NamedTemporaryFile(suffix=".uemodel", delete=False) as f:
            f.write(_uemodel(version, self.BONES))
        try:
            return model.load_ueformat_bones(f.name)
        finally:
            os.unlink(f.name)

    def test_v10_reads_scale(self):
        bones = self._load(10)
        self.assertEqual([b["name"] for b in bones], ["Torso", "Shoulder_L"])
        self.assertEqual(bones[1]["parent"], 0)
        self.assertEqual(bones[1]["pos"], [13.65, -216.39, 267.74])
        self.assertEqual(bones[1]["rot"], [0.0, 0.0, 0.0, 1.0])
        self.assertEqual(bones[1]["scale"], [1.0, 1.0, 2.0])

    def test_pre_v10_is_rejected(self):
        with self.assertRaises(UEFormatError):
            self._load(9)

    def test_no_skeleton(self):
        with tempfile.NamedTemporaryFile(suffix=".uemodel", delete=False) as f:
            f.write(build_model([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [0, 1, 2], compressed=False))
        try:
            self.assertIsNone(model.load_ueformat_bones(f.name))
            verts, indices = model.load_ueformat_mesh(f.name)
        finally:
            os.unlink(f.name)
        self.assertEqual((verts, indices), ([0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0], [0, 1, 2]))


class TestMergeMeshBones(unittest.TestCase):
    """The mesh's own skeleton wins over the shared USkeleton's drifting ref pose."""

    def test_mesh_pose_wins_and_skel_only_bones_are_appended(self):
        # SKEL ref pose 100x off on the shoulder; Gun only exists in the SKEL.
        skel = [
            _skel_bone("Torso", -1, (0, 0, 0)),
            _skel_bone("Gun", 0, (5, 0, 0)),
            _skel_bone("Shoulder_L", 0, (0.14, -2.16, 2.68)),
        ]
        mesh = [
            {**_skel_bone("Torso", -1, (0, 0, 0)), "scale": None},
            {**_skel_bone("Shoulder_L", 0, (13.65, -216.39, 267.74)), "scale": [1.0, 1.0, 1.0]},
        ]
        sockets = [{"name": "Muzzle", "bone": 1}, {"name": "Mount", "bone": 2}, {"name": "Loose", "bone": -1}]
        bones = model._merge_mesh_bones(mesh, skel, sockets)

        self.assertEqual([b["name"] for b in bones], ["Torso", "Shoulder_L", "Gun"])
        self.assertEqual(bones[1]["pos"], [13.65, -216.39, 267.74])
        self.assertEqual(bones[2]["parent"], 0)
        self.assertEqual(bones[2]["pos"], [5, 0, 0])
        # Pre-v10 mesh bone scale falls back to the SKEL bone's.
        self.assertEqual(bones[0]["scale"], [1.0, 1.0, 1.0])
        # Sockets follow their bone by name.
        self.assertEqual([s["bone"] for s in sockets], [2, 1, -1])

    def test_parents_precede_children(self):
        skel = [_skel_bone("Root", -1, (0, 0, 0)), _skel_bone("A", 0, (1, 0, 0)), _skel_bone("B", 1, (1, 0, 0))]
        mesh = [{**_skel_bone("Root", -1, (0, 0, 0)), "scale": [1.0, 1.0, 1.0]}]
        bones = model._merge_mesh_bones(mesh, skel, [])
        for i, b in enumerate(bones):
            self.assertLess(b["parent"], i)
        self.assertEqual([(b["name"], b["parent"]) for b in bones], [("Root", -1), ("A", 0), ("B", 1)])


class TestParseModels(unittest.TestCase):
    def test_each_model_is_written_before_the_next_is_built(self):
        from wrfdb_parser.parse.parsers.character_module import CharacterModule

        modules = {"A": object(), "B/C": object(), "Empty": object()}
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = os.path.join(tmp, "Models")

            def extract(cm):
                cm_id = next(k for k, v in modules.items() if v is cm)
                written = sorted(os.listdir(out_dir))
                self.assertEqual(written, {"A": [], "B/C": ["A.json"], "Empty": ["A.json", "B_C.json"]}[cm_id])
                return None if cm_id == "Empty" else {"id": cm_id}

            with (
                mock.patch.object(CharacterModule, "objects", modules),
                mock.patch.object(model, "OPTIONS", types.SimpleNamespace(output_dir=tmp)),
                mock.patch.object(model, "extract_module_model", extract),
            ):
                self.assertEqual(model.parse_models(), 2)
            with open(os.path.join(out_dir, "B_C.json")) as f:
                self.assertEqual(f.read(), '{"id":"B/C"}')


class TestExtractAdapters(unittest.TestCase):
    """A weapon adapter's offset and mesh, from its Blueprint's static mesh."""

    REF = {"mount_way": "Left", "adapter_path": "/Game/Adapters/BP_Adapter_L.0"}

    def _extract(self, socket_name="Adapter", geometry=True):
        def write(tmp, name, data):
            path = os.path.join(tmp, "Game", "Content", "Adapters", name)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "wb") as f:
                f.write(data)

        with tempfile.TemporaryDirectory() as tmp:
            write(
                tmp,
                "BP_Adapter_L.json",
                json.dumps(
                    [
                        {"ClassDefaultObject": {"ObjectPath": "/Game/Adapters/BP_Adapter_L.1"}},
                        {"Properties": {"StaticMesh": {"ObjectPath": "/Game/Adapters/SM_Adapter_L.0"}}},
                    ]
                ).encode(),
            )
            write(
                tmp,
                "SM_Adapter_L.json",
                json.dumps(
                    [
                        {
                            "Type": "StaticMeshSocket",
                            "Properties": {
                                "SocketName": socket_name,
                                "RelativeLocation": {"X": 4.5611, "Y": 34.911, "Z": 120},
                            },
                        },
                    ]
                ).encode(),
            )
            if geometry:
                write(
                    tmp,
                    "SM_Adapter_L.uemodel",
                    build_model(vertices=[(0, 0, 0), (1.234, 0, 0), (0, 1, 0)], indices=[0, 1, 2]),
                )
            options = types.SimpleNamespace(export_dir=tmp, game_name="Game")
            with mock.patch.object(sys.modules["wrfdb_parser.utils"], "OPTIONS", options):
                return model._extract_adapters([self.REF])

    def test_reads_offset_and_mesh(self):
        self.assertEqual(
            self._extract(),
            [
                {
                    "mount_way": "Left",
                    "offset": [4.561, 34.911, 120],
                    "mesh": {
                        "asset": "SM_Adapter_L",
                        "verts": [0, 0, 0, 1.23, 0, 0, 0, 1, 0],
                        "indices": [0, 1, 2],
                        "num_tris": 1,
                    },
                }
            ],
        )

    def test_missing_geometry_keeps_the_offset(self):
        self.assertEqual(self._extract(geometry=False), [{"mount_way": "Left", "offset": [4.561, 34.911, 120]}])

    def test_no_adapter_socket_drops_the_adapter(self):
        self.assertEqual(self._extract(socket_name="Other"), [])


class TestLoadUeformatSkin(unittest.TestCase):
    """A mesh of 5 vertices whose own bones are in another order than the module's."""

    MODULE = [_skel_bone("Pelvis", -1, (0, 0, 100)), _skel_bone("Foot", 0, (0, 0, -90))]
    BONES = [
        ("Pelvis", -1, (0, 0, 100), (0, 0, 0, 1), (1, 1, 1)),
        ("Unused", 0, (7, 7, 7), (0, 0, 0, 1), (1, 1, 1)),
        ("Foot", 0, (0, 0, -90), (0, 0, 0, 1), (1, 1, 1)),
    ]

    def _load(self, weights, module=None):
        with tempfile.NamedTemporaryFile(suffix=".uemodel", delete=False) as f:
            f.write(
                build_model(
                    vertices=[(i, 0, 0) for i in range(5)], indices=[0, 1, 2], bones=self.BONES, weights=weights
                )
            )
        try:
            return model.load_ueformat_skin(f.name, module or self.MODULE)
        finally:
            os.unlink(f.name)

    def test_runs_and_blends(self):
        # Grouped by bone, as the files are.
        skin = self._load([(0, 0, 1.0), (0, 3, 0.25), (2, 1, 1.0), (2, 2, 1.0), (2, 3, 0.75), (2, 4, 1.0)])
        self.assertEqual(skin, {"runs": [0, 1, 1, 4], "blends": [[3, 1, 0.75, 0, 0.25]]})

    def test_a_vertex_without_a_bone_raises(self):
        with self.assertRaisesRegex(ValueError, "vertices without a bone"):
            self._load([(0, v, 1.0) for v in range(4)])

    def test_a_used_bone_the_module_lacks_raises(self):
        with self.assertRaisesRegex(ValueError, "no \\['Unused'\\]"):
            self._load([(1, v, 1.0) for v in range(5)])

    def test_a_bone_bound_in_another_pose_brings_it(self):
        moved = [self.MODULE[0], _skel_bone("Foot", 0, (0, 0, -80))]
        skin = self._load([(2, v, 1.0) for v in range(5)], moved)
        self.assertEqual(skin["bind"], [[1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 10]])
        self.assertNotIn("bind", self._load([(0, v, 1.0) for v in range(5)], moved))  # not used, so it may differ


if __name__ == "__main__":
    unittest.main()
