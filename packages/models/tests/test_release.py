import unittest

from wrfdb_models.release import DataRelease


class TestDataRelease(unittest.TestCase):
    def test_id_survives_parsing(self):
        for text in ("2026-10-06.1", "2026-10-06.12", "2026-10-06-1.2", "2026-10-06.3-staging", "2026-10-06.3-dev"):
            self.assertEqual(str(DataRelease.parse(text)), text)

    def test_parse_reads_the_parts(self):
        self.assertEqual(
            DataRelease.parse("2026-10-06-1.2-staging"), DataRelease("2026-10-06-1", 2, environment="staging")
        )

    def test_file_name(self):
        self.assertEqual(DataRelease("2026-10-06", 2).file_name, "wrfdb-2026-10-06.2.sqlite")

    def test_invalid_ids_are_rejected(self):
        for text in ("", "2026-10-06", "2026-10-06.0", "2026-10-06.01", "2026-13-06.1", "2026-10-06-0.1", "x.1"):
            with self.subTest(text), self.assertRaises(ValueError):
                DataRelease.parse(text)
        for text in ("2026-10-06.1\n", "2026-10-06.1-prod", "2026-10-06.1-production", "2026-10-06.\u0661"):
            with self.subTest(text), self.assertRaises(ValueError):
                DataRelease.parse(text)
        with self.assertRaises(ValueError):
            DataRelease("2026-10-06", 0)

    def test_order_is_by_game_version_then_counter(self):
        ids = ["2026-10-06.2", "2026-10-06.10", "2026-10-06-2.1", "2026-10-06-10.1", "2026-10-20.1"]
        releases = [DataRelease.parse(text) for text in ids]
        for i, older in enumerate(releases):
            for j, newer in enumerate(releases):
                self.assertEqual(older.is_older_than(newer), i < j, (str(older), str(newer)))

    def test_order_ignores_the_environment(self):
        production, staging = DataRelease("2026-10-06", 2), DataRelease("2026-10-06", 2, environment="staging")
        self.assertNotEqual(production, staging)
        self.assertFalse(production.is_older_than(staging))
        self.assertFalse(staging.is_older_than(production))


if __name__ == "__main__":
    unittest.main()
