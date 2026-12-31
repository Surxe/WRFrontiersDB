import unittest

from wrfdb_db_build.refs import Reference, find_refs


class TestFindRefs(unittest.TestCase):
    def test_paths_at_any_depth(self):
        document = {
            "a_ref": "OBJID_Module::X.0",
            "detail": [{"Odd name": "OBJID_Pilot::p"}, "text"],
            "self": "OBJID_Module::me",
        }
        self.assertEqual(
            list(find_refs("me", document)),
            [
                Reference("me", "$.a_ref", "Module", "X.0"),
                Reference("me", '$.detail[0]."Odd name"', "Pilot", "p"),
                Reference("me", "$.self", "Module", "me"),
            ],
        )

    def test_reference_as_a_field_name(self):
        found = list(find_refs("me", {"by_rarity": {"OBJID_Rarity::R.0": "OBJID_Module::X"}}))
        path = '$.by_rarity."OBJID_Rarity::R.0"'
        self.assertEqual(found, [Reference("me", f"{path}#key", "Rarity", "R.0"), Reference("me", path, "Module", "X")])

    def test_malformed_reference_is_an_error(self):
        for text in ("OBJID_Module:X", "OBJID_Module::", "OBJID_::X"):
            with self.subTest(text), self.assertRaisesRegex(ValueError, "not a reference"):
                list(find_refs("me", {"a": text}))


if __name__ == "__main__":
    unittest.main()
