import unittest

from wrfdb_models.state import SlugHistory, SlugRecord

from wrfdb_db_build.slug_history import slug_problems, update_history


class TestUpdateHistory(unittest.TestCase):
    def update(self, record: SlugRecord, slug: str) -> SlugRecord:
        history = update_history(SlugHistory(types={"Pilot": {"p": record}}), {"Pilot": {"p": slug}})
        return history.types["Pilot"]["p"]

    def test_old_slugs_are_kept_oldest_first(self):
        found = self.update(SlugRecord(current="b", previous=["a"]), "c")
        self.assertEqual((found.current, found.previous), ("c", ["a", "b"]))

    def test_slug_that_comes_back_is_no_longer_a_previous_one(self):
        found = self.update(SlugRecord(current="b", previous=["a"]), "a")
        self.assertEqual((found.current, found.previous), ("a", ["b"]))

    def test_new_and_missing_objects(self):
        gone = {"gone": SlugRecord(current="x")}
        history = update_history(SlugHistory(types={"Pilot": gone}), {"Pilot": {"new": "y"}, "Faction": {"f": "z"}})
        self.assertEqual(
            history.types,
            {"Pilot": {**gone, "new": SlugRecord(current="y")}, "Faction": {"f": SlugRecord(current="z")}},
        )

    def test_record_with_a_slug_twice_is_a_problem(self):
        for previous in (["a"], ["b", "b"]):
            history = SlugHistory(types={"Pilot": {"p": SlugRecord(current="a", previous=previous)}})
            self.assertEqual(slug_problems({}, history), ["Pilot p: its history has a slug twice"])


if __name__ == "__main__":
    unittest.main()
