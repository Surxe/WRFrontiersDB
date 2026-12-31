import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

import examples
from examples import ref
from wrfdb_common.database import open_database
from wrfdb_common.state import read_snapshot
from wrfdb_models import problems
from wrfdb_models.release import DataRelease

from wrfdb_db_build import __main__ as command
from wrfdb_db_build.build import BuildError, Release, build, load_assets

RELEASE = Release(DataRelease("2026-12-22", 1), manifest_id="123", code_version="v1", buildid="7")
NOW = datetime(2026, 12, 31, 12, tzinfo=UTC)
LEFT_OUT = {line for type_name, found in examples.OBJECTS.items() for line in problems(type_name, found)}
"""Fields and types that the example does not need."""


class BuildCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.out = self.folder / "out"
        self.objects = examples.objects()
        self.localizations = examples.LOCALIZATIONS
        self.assets = examples.assets()
        self.state = examples.state()

    def write_parsed(self) -> Path:
        parsed = self.folder / "parsed"
        for name, documents in (("Objects", self.objects), ("Localization", self.localizations)):
            (parsed / name).mkdir(parents=True, exist_ok=True)
            for stem, document in documents.items():
                (parsed / name / f"{stem}.json").write_text(json.dumps(document), encoding="utf-8")
        return parsed

    def build(self):
        self.report = build(self.write_parsed(), self.assets, self.state, RELEASE, self.out, NOW)
        return self.report

    def failed(self, check: str) -> list[str]:
        """What a check found, beside what the example leaves out."""
        found = self.build().failed.get(check, [])
        return [line for line in found if line not in LEFT_OUT and "the Parser wrote no" not in line]

    def query(self, sql: str, *values):
        with closing(open_database(self.out / "wrfdb-2026-12-22.1.sqlite")) as db:
            return db.execute(sql, values).fetchall()


class TestDatabase(BuildCase):
    def setUp(self):
        super().setUp()
        self.build()

    def test_example_fails_only_for_what_it_leaves_out(self):
        self.assertEqual(list(self.report.failed), ["models"])

    def test_object_has_document_slug_and_columns(self):
        ((data, *columns),) = self.query(
            "SELECT data, type, slug, module_type, module_group, module_rarity, faction, character_type"
            " FROM objects WHERE id = 'DA_Module_ChassisWyrm.0'"
        )
        self.assertEqual(json.loads(data), self.objects["Module"]["DA_Module_ChassisWyrm.0"])
        self.assertEqual(columns, ["Module", "chassis-wyrm", "Chassis", "chassis", "Common", "Evo", None])
        self.assertEqual(self.query("SELECT slug FROM objects WHERE id = 'Common'"), [(None,)])

    def test_refs_answer_what_uses_an_object(self):
        found = self.query("SELECT source, path FROM refs WHERE target = 'TS'")
        self.assertEqual(found, [("DA_Module_ChassisWyrm.0", "$.sockets[0].socket_type_ref")])

    def test_ref_path_works_in_sqlite(self):
        wrong = self.query(
            "SELECT count(*) FROM refs JOIN objects ON id = source"
            " WHERE data ->> path IS NOT 'OBJID_' || target_type || '::' || target"
        )
        self.assertEqual(wrong, [(0,)])

    def test_search_has_names_aliases_and_nicknames(self):
        sql = "SELECT name, kind, lang FROM search WHERE object_id = ? ORDER BY rowid"
        self.assertEqual(
            self.query(sql, "DA_Module_ChassisWyrm.0"),
            [
                ("Wyrm", "name", "en"),
                ("Вирм", "name", "ru"),
                ("Wyrm Chassis", "alias", "en"),
                ("Wyrm Legs", "nickname", "en"),
            ],
        )
        self.assertIn(("Кейт Синклер", "name", "ru"), self.query(sql, "kate"))

    def test_images_and_files_have_their_hash(self):
        self.assertEqual(
            self.query("SELECT * FROM textures"), [("/WRFrontiers/Content/icon", 512, 300, "0123456789abcdef", 1, 0)]
        )
        self.assertEqual(self.query("SELECT * FROM files"), [("Models/Gun.json", "fedcba9876543210")])

    def test_discounts_are_rows(self):
        self.assertEqual(self.query("SELECT * FROM discount_weeks"), [("2026-12-01", "2026-12-08", None, 1, 5)])
        self.assertEqual(self.query("SELECT week FROM discount_items WHERE object_id = 'Gun'"), [("2026-12-01",)])

    def test_past_and_next_week_are_predicted(self):
        self.assertEqual(
            self.query("SELECT week, graded FROM predictions ORDER BY week"), [("2026-12-01", 1), ("2026-12-08", 0)]
        )

    def test_meta_names_the_release(self):
        meta = dict(self.query("SELECT * FROM meta"))
        self.assertEqual(
            (meta["release"], meta["game_version"], meta["manifest_id"]), ("2026-12-22.1", "2026-12-22", "123")
        )

    def test_nothing_unfinished_is_left(self):
        self.assertEqual({f.name for f in self.out.iterdir()}, {"wrfdb-2026-12-22.1.sqlite", "report.json", "state"})
        self.assertEqual(json.loads((self.out / "report.json").read_text())["objects"]["Module"], 3)


class TestState(BuildCase):
    def next_state(self):
        return read_snapshot(self.out / "state" / self.report.state)

    def test_new_state_has_what_the_build_found(self):
        self.build()
        documents = {name: table.model_dump() for name, table in self.next_state().items()}
        self.assertEqual(documents["robot_releases"]["robots"]["VB_Wyrm"]["release_date"], "2026-12-22")
        self.assertEqual(documents["patch_manifests"]["patches"]["123"]["buildid"], "7")
        self.assertEqual(documents["slug_history"]["types"]["Pilot"]["kate"]["current"], "kate-sinclair")
        self.assertEqual(documents["build_codes"]["registry"]["sockets"]["WS"]["candidates"], ["Gun"])
        self.assertEqual(self.report.state_changes["robot_releases"].added, 1)

    def test_building_again_from_the_new_state_changes_nothing(self):
        self.build()
        self.state = self.next_state()
        self.out = self.folder / "again"
        self.build()
        for name, found in self.report.state_changes.items():
            self.assertEqual((found.added, found.changed, found.removed), (0, 0, 0), name)

    def test_renamed_object_keeps_its_old_slug(self):
        records = {"kate": {"current": "kate-smith", "previous": []}, "gone": {"current": "x", "previous": ["y"]}}
        self.state = examples.state(slug_history={"types": {"Pilot": records}})
        self.build()
        self.assertEqual(self.report.notes["new addresses"], ["Pilot kate: kate-smith is now kate-sinclair"])
        # `gone` has no page to lead to.
        self.assertEqual(self.query("SELECT * FROM previous_slugs"), [("kate", "kate-smith")])


class TestChecks(BuildCase):
    def test_object_that_breaks_its_model(self):
        del self.objects["Module"]["Gun"]["inventory_icon_path"]
        self.assertEqual(self.failed("models"), ["Module Gun: inventory_icon_path: Field required"])

    def test_type_the_parser_did_not_write(self):
        self.build()
        self.assertIn("Map: the Parser wrote no Objects/Map.json", self.report.failed["models"])

    def test_reference_to_nothing(self):
        self.objects["Module"]["Gun"]["detail"] = [{"x": ref("Module", "Nobody")}]
        self.assertEqual(self.failed("references"), ["Gun $.detail[0].x: no Module Nobody"])

    def test_reference_with_the_wrong_type(self):
        self.objects["Module"]["Gun"]["detail"] = ref("Pilot", "Common")
        self.assertEqual(self.failed("references"), ["Gun $.detail: no Pilot Common"])

    def test_name_without_english_blocks_and_other_texts_do_not(self):
        gun = self.objects["Module"]["Gun"]
        gun["name"] = {**examples.text("New", "New")}
        gun["detail"] = examples.text("Raw", "Raw")
        self.assertEqual(self.failed("texts"), ["Module Gun: Names New"])
        self.assertEqual(self.report.notes["texts not in English, in fields nobody reads"], ["Module Gun: Names Raw"])

    def test_image_without_a_file_blocks_unless_it_is_the_engines(self):
        self.objects["Module"]["Gun"]["detail"] = [
            {"icon_path": "/WRFrontiers/Content/gone"},
            {"icon_path": "/Engine/Icons/S_Light"},
            {"mesh_path": "/Game/Sparrow/SK_Gun.1"},
        ]
        self.assertEqual(self.failed("images"), ["Module Gun: /WRFrontiers/Content/gone"])
        self.assertEqual(
            self.report.notes["images of the engine, which are not exported"], ["Module Gun: /Engine/Icons/S_Light"]
        )

    def test_slug_of_a_fixed_page(self):
        self.objects["Pilot"]["kate"]["first_name"]["en"] = "Talent"
        self.objects["Pilot"]["kate"]["second_name"]["en"] = "Overview"
        self.assertEqual(self.failed("slugs"), ["Pilot kate: talent-overview is a page of the Site's own"])

    def test_discount_of_nothing(self):
        week = {"ends": "2026-12-08", "items": ["Nobody"], "announced": None, "level_discount": None}
        self.state = examples.state(discount_weeks={"weeks": {"2026-12-01": week}})
        self.assertEqual(self.failed("database"), ["discount_items: 1 rows of nothing in objects"])

    def test_canaries_that_fail(self):
        canaries = {"searches": {"Alpha": "VB_Wyrm"}, "build_codes": {"001": "Gun", "?": "Gun"}}
        self.state = examples.state(canaries=canaries)
        search, wrong, broken = self.failed("canaries")
        self.assertIn("does not find VB_Wyrm", search)
        self.assertIn("gives DA_Module_ChassisWyrm.0, not Gun", wrong)
        self.assertIn("invalid build code character", broken)

    def test_canary_that_left_the_game_only_gives_a_note(self):
        self.state = examples.state(canaries={"searches": {"Alpha": "VB_Alpha"}, "build_codes": {"0": "Alpha"}})
        self.assertEqual(self.failed("canaries"), [])
        self.assertEqual(len(self.report.notes["canaries"]), 2)


class TestNoDatabase(BuildCase):
    def assert_stops(self, message: str) -> None:
        with self.assertRaisesRegex(BuildError, message):
            self.build()
        self.assertFalse(self.out.exists())

    def test_id_shared_by_two_types(self):
        self.objects["Faction"]["Gun"] = {**self.objects["Faction"]["Evo"], "id": "Gun"}
        self.assert_stops("the id Gun is used by both Faction and Module")

    def test_slug_shared_by_two_objects(self):
        self.objects["Pilot"]["twin"] = {**self.objects["Pilot"]["kate"], "id": "twin"}
        self.assert_stops("Pilot: kate and twin have the same slug, kate-sinclair")

    def test_change_that_breaks_build_codes(self):
        self.build()
        self.state = read_snapshot(self.out / "state" / self.report.state)
        self.out = self.folder / "again"
        del self.objects["Module"]["Gun"]
        self.assert_stops("build codes: Gun is in the registry but no longer in the data")

    def test_text_that_only_looks_like_a_reference(self):
        self.objects["Module"]["Gun"]["detail"] = "OBJID_Module:Gun"
        self.assert_stops("not a reference")

    def test_robots_with_their_old_ids(self):
        self.objects["VirtualBot"]["wyrm"] = {**self.objects["VirtualBot"].pop("VB_Wyrm"), "id": "wyrm"}
        self.assert_stops("ROBOT_IDS=chassis")

    def test_missing_type(self):
        del self.objects["Pilot"]
        self.assert_stops("has no Objects/Pilot.json")

    def test_unreadable_asset_list(self):
        file = self.folder / "assets.json"
        for text in ("{}", "not json"):
            file.write_text(text)
            with self.assertRaisesRegex(BuildError, "assets.json"):
                load_assets(file)

    def test_failure_while_writing_leaves_no_file(self):
        self.localizations = {**examples.LOCALIZATIONS, "de": {"Names": {"Wyrm": None}}}
        with self.assertRaises(sqlite3.IntegrityError):
            self.build()
        self.assertEqual(list(self.out.iterdir()), [])


class TestCommand(BuildCase):
    def test_unreadable_state_stops(self):
        assets = self.folder / "assets.json"
        assets.write_text(self.assets.model_dump_json())
        arguments = [
            "--parsed",
            str(self.write_parsed()),
            "--assets",
            str(assets),
            "--state",
            str(self.folder / "none.tar.gz"),
        ]
        arguments += ["--release", "2026-12-22.1", "--manifest-id", "1", "--code-version", "v1", "--out", str(self.out)]
        self.assertEqual(command.main(arguments), 1)
        self.assertFalse(self.out.exists())

    def test_summary_says_what_blocks(self):
        self.objects["Module"]["Gun"]["detail"] = [ref("Module", f"N{i}") for i in range(12)]
        text = command.summary(self.build())
        self.assertIn("FAILED: references (12)", text)
        self.assertIn("... and 2 more", text)
        self.assertIn("BLOCKED by: models, references", text)


if __name__ == "__main__":
    unittest.main()
