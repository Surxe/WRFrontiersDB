import unittest

from wrfdb_common.abbreviations import ABBREVIATIONS, unused_abbreviations
from wrfdb_common.names import name_key


class TestAbbreviations(unittest.TestCase):
    def test_entries_are_lowercase_words(self):
        for short, full in ABBREVIATIONS.items():
            self.assertEqual((name_key(short), name_key(full)), (short, full))

    def test_unused_are_those_with_a_word_no_name_has(self):
        table = {"r": "relic", "bulg": "bulgasari", "x": "gone", "rb": "relic gone"}
        self.assertEqual(unused_abbreviations(["Relic Bulgasari"], table), ["x", "rb"])


if __name__ == "__main__":
    unittest.main()
