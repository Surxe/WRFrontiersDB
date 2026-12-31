"""A whole build from the published data, compared with what the old system made of it."""

import json
import tempfile
import unittest
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

import examples
from published import DATA_DIR, assets, load, needs_data, robot_ids, write_parsed
from wrfdb_common.database import open_database
from wrfdb_models.release import DataRelease
from wrfdb_models.state import ADDED_LATER

from wrfdb_db_build.build import Release, build


@needs_data
class TestPublishedData(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        parsed, out = Path(folder.name) / "parsed", Path(folder.name) / "out"
        write_parsed(parsed)
        cls.old_registry = load("index/build_codes.json")
        state = examples.state(
            build_codes={"registry": cls.old_registry},
            discount_weeks={"weeks": {}},
            canaries=ADDED_LATER["canaries"].model_dump(exclude={"format"}),
        )
        release = Release(DataRelease("2026-12-22", 1), manifest_id="1", code_version="test")
        cls.report = build(parsed, assets(), state, release, out, datetime.now(UTC))
        cls.db = open_database(out / cls.report.database)
        cls.enterClassContext(closing(cls.db))
        cls.ids = robot_ids()

    def rows(self, sql: str):
        return self.db.execute(sql).fetchall()

    def test_every_check_passes(self):
        self.assertEqual(self.report.failed, {})

    def test_slugs_are_the_published_addresses(self):
        wanted = {
            self.ids.get(object_id, object_id): slug
            for object_id, slug in load("index/slug_map.json").items()
            if not object_id.startswith("DA_Rarity_")  # they have no pages; gone when Data next rebuilds its map
        }
        self.assertEqual(dict(self.rows("SELECT id, slug FROM objects WHERE slug IS NOT NULL")), wanted)

    def test_registry_is_the_published_one(self):
        ((registry,),) = self.rows("SELECT data FROM build_code_registry")
        self.assertEqual(json.loads(registry), self.old_registry)

    def test_aliases_and_nicknames_are_the_published_ones(self):
        for kind, file in (("alias", "aliases"), ("nickname", "nicknames")):
            found = {}
            for object_id, name in self.rows(
                f"SELECT object_id, name FROM search WHERE kind = '{kind}' ORDER BY rowid"
            ):
                found.setdefault(object_id, []).append(name)
            self.assertEqual(found, load(f"index/{file}.json"))

    def test_shoulders_are_those_of_the_parsers_analysis(self):
        wanted = {
            shoulder["shoulder_module_ref"].partition("::")[2]: (
                *(group[k] for k in ("weight_drain", "light_slots", "heavy_slots")),
                shoulder["levels"],
            )
            for group in load("current/Analysis/shoulder_profiles.json")
            for shoulder in group["shoulders"]
        }
        found = {i: (*slots, json.loads(levels)) for i, *slots, levels in self.rows("SELECT * FROM shoulder_profiles")}
        self.assertEqual(found, wanted)

    def test_every_language_is_there(self):
        files = [f.stem for f in (DATA_DIR / "current/Localization").glob("*.json")]
        self.assertEqual(
            [lang for (lang,) in self.rows("SELECT DISTINCT lang FROM localizations ORDER BY 1")], sorted(files)
        )


if __name__ == "__main__":
    unittest.main()
