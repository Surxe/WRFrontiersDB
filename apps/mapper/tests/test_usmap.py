"""The rewrite of a mapping file into an order that does not depend on the launch."""

import struct
import tempfile
import unittest
from pathlib import Path

from usmap_files import A_DUMP, ACTOR, COLOR, PART, ROBOT, SORTED_DUMP, STATE, THE_SAME_DUMP, usmap

from wrfdb_mapper.usmap import UsmapError, canonical, is_complete


class TestCanonical(unittest.TestCase):
    """Test cases for canonical."""

    def test_canonical_two_orders_give_the_same_bytes(self):
        self.assertNotEqual(A_DUMP, THE_SAME_DUMP)
        self.assertEqual(canonical(A_DUMP), canonical(THE_SAME_DUMP))

    def test_canonical_sorts_names_and_types_and_keeps_all_else(self):
        # SORTED_DUMP has each name once, the types by path, and values and properties as they were
        self.assertEqual(canonical(A_DUMP), SORTED_DUMP)

    def test_canonical_twice_changes_nothing(self):
        self.assertEqual(canonical(SORTED_DUMP), SORTED_DUMP)

    def test_canonical_other_content_gives_other_bytes(self):
        names = ["EColor", "EState", "Actor", "Robot", "Part", "/Script/Game", "/Script/Engine", "Red", "Blue"]
        names += ["Azure", "On", "Owner", "State", "Slots", "Colors", "Parts"]
        less = usmap(names, [COLOR, STATE], [ACTOR, ROBOT])
        flags = usmap(names, [COLOR, STATE], [ACTOR, ROBOT, (*PART[:3], 6, [])])
        self.assertEqual(len({canonical(A_DUMP), canonical(less), canonical(flags)}), 3)

    def test_canonical_cut_short_raises(self):
        for size in (0, 10, 40, len(A_DUMP) - 1):
            with self.subTest(size=size), self.assertRaises(UsmapError):
                canonical(A_DUMP[:size])

    def test_canonical_unknown_layout_raises(self):
        def header(magic=0x30C4, version=4, has_versions=0, compression=0):
            size = len(A_DUMP) - 16
            return struct.pack("<HBiBII", magic, version, has_versions, compression, size, size)

        files = {
            "magic": header(magic=1) + A_DUMP[16:],
            "version": header(version=5) + A_DUMP[16:],
            "version info": header(has_versions=1) + A_DUMP[16:],
            "compression": header(compression=1) + A_DUMP[16:],
            "extension": A_DUMP.replace(b"EATR", b"NEWX"),
            "extension version": A_DUMP.replace(b"CEXT\0", b"CEXT\1"),
        }
        for what, data in files.items():
            with self.subTest(what), self.assertRaises(UsmapError):
                canonical(data)

    def test_canonical_bytes_after_the_end_raise(self):
        body = A_DUMP[16:] + b"more"
        with self.assertRaises(UsmapError):
            canonical(struct.pack("<HBiBII", 0x30C4, 4, 0, 0, len(body), len(body)) + body)


class TestIsComplete(unittest.TestCase):
    """Test cases for is_complete."""

    def test_is_complete_only_at_full_length(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "game.usmap"
            for size, expected in ((0, False), (10, False), (40, False), (len(A_DUMP), True)):
                with self.subTest(size=size):
                    file.write_bytes(A_DUMP[:size])
                    self.assertEqual(is_complete(file), expected)


if __name__ == "__main__":
    unittest.main()
