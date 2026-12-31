import unittest

from wrfdb_models.state import PatchManifest, PatchManifests, RobotRelease, RobotReleases

from wrfdb_db_build.releases import record_build, record_robots

ARES = RobotRelease(
    name="Ares",
    release_date=None,
    manifest_id=None,
    pre_launch=True,
    release_context=None,
    source_article_ids=[],
)


def build(version: str, buildid: str | None = None) -> PatchManifest:
    return PatchManifest(version=version, buildid=buildid, patch_released_at_utc=None)


class TestRecordRobots(unittest.TestCase):
    def record(self, *robot_ids: str):
        robots = {robot_id: {"name": {"en": robot_id[3:]}} for robot_id in robot_ids}
        return record_robots(RobotReleases(robots={"VB_Ares": ARES}), robots, "2026-10-06-1", "123")

    def test_new_robot_gets_the_day_and_the_build(self):
        found, notes = self.record("VB_Ares", "VB_Wyrm")
        wyrm = found.robots["VB_Wyrm"]
        self.assertEqual((wyrm.name, wyrm.release_date, wyrm.manifest_id), ("Wyrm", "2026-10-06", "123"))
        self.assertEqual(notes, ["VB_Wyrm (Wyrm) is new"])

    def test_known_robot_is_left_alone(self):
        found, notes = self.record("VB_Ares")
        self.assertEqual((found.robots, notes), ({"VB_Ares": ARES}, []))

    def test_robot_that_leaves_as_another_comes_may_have_changed_id(self):
        found, notes = self.record("VB_Wyrm")
        self.assertIn("VB_Ares", found.robots)
        self.assertIn("perhaps a new one is the same robot", notes[1])


class TestRecordBuild(unittest.TestCase):
    RECORDED = PatchManifests(patches={"222": build("2026-09-29")})

    def test_new_build_is_added_in_order_of_version(self):
        found, _ = record_build(self.RECORDED, "111", build("2026-09-15", "7"))
        self.assertEqual(list(found.patches), ["111", "222"])

    def test_empty_fields_are_filled(self):
        found, notes = record_build(self.RECORDED, "222", build("2026-09-29", "8"))
        self.assertEqual((found.patches["222"].buildid, notes), ("8", []))

    def test_recorded_value_stays(self):
        found, notes = record_build(self.RECORDED, "222", build("2026-09-30"))
        self.assertEqual(found.patches["222"].version, "2026-09-29")
        self.assertEqual(notes, ["build 222: version stays 2026-09-29, though this run says 2026-09-30"])


if __name__ == "__main__":
    unittest.main()
