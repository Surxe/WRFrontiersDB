"""The state import's rules, on small examples.

.venv/bin/python -m unittest discover -s tools/migration
"""

import copy
import json
import tempfile
import unittest
from pathlib import Path

import import_state
from import_state import ImportStateError, merge, news_posts, robot_ids, robot_releases, slug_history, tables

WEEK = {"ends": "2026-12-08", "items": ["A"], "announced": None, "level_discount": None}
PATCH = {"version": "2026-12-01", "buildid": None, "patch_released_at_utc": None}
DOCUMENTS = {
    "build_codes": {
        "registry": {
            "format": 1,
            "root_socket": "chassis",
            "sockets": {"chassis": {"required": True, "candidates": ["C1", "C2"]}},
            "modules": {"C1": {"sockets": [["Root", "T"]]}, "C2": {"sockets": []}},
        }
    },
    "robot_releases": {"robots": {}},
    "patch_manifests": {"patches": {"1": PATCH}},
    "slug_history": {"types": {"Pilot": {"p": {"current": "a", "previous": []}}}},
    "discount_weeks": {"weeks": {"2026-12-01": WEEK}},
    "news_posts": {"posts": {"272@1": {"title": "one"}}},
    "prediction_history": {"accuracy": {}, "weeks": {}},
    "canaries": {"searches": {}, "build_codes": {}},
}


def documents(**changed):
    """DOCUMENTS with other values: `week_items=[...]`."""
    found = copy.deepcopy(DOCUMENTS)
    for name, change in changed.items():
        change(found[name])
    return tables(found)


def merged(state, source, last_import=None, prefer=None):
    found = merge(state, source, last_import, prefer or {})
    return {name: table.model_dump() for name, table in found.items()}


def items(value):
    return lambda table: table["weeks"]["2026-12-01"].update(items=value)


def slug(current, *previous):
    return lambda table: table["types"]["Pilot"].update(p={"current": current, "previous": list(previous)})


def candidates(*value):
    return lambda table: table["registry"]["sockets"]["chassis"].update(candidates=list(value))


BASE = documents()


class TestMergeEntries(unittest.TestCase):
    def week(self, *args, **kwargs):
        return merged(*args, **kwargs)["discount_weeks"]["weeks"]["2026-12-01"]["items"]

    def test_the_side_that_changed_wins(self):
        changed = documents(discount_weeks=items(["B"]))
        self.assertEqual(self.week(BASE, changed, BASE), ["B"])
        self.assertEqual(self.week(changed, BASE, BASE), ["B"])

    def test_fields_are_merged_one_by_one(self):
        ours = documents(discount_weeks=lambda t: t["weeks"]["2026-12-01"].update(announced=["Alpha"]))
        theirs = documents(discount_weeks=items(["B"]))
        week = merged(ours, theirs, BASE)["discount_weeks"]["weeks"]["2026-12-01"]
        self.assertEqual((week["announced"], week["items"]), (["Alpha"], ["B"]))

    def test_both_changed_stops_and_names_the_field(self):
        ours, theirs = documents(discount_weeks=items(["B"])), documents(discount_weeks=items(["C"]))
        with self.assertRaisesRegex(ImportStateError, "discount_weeks weeks.2026-12-01.items: state .*B.*source .*C"):
            merge(ours, theirs, BASE, {})
        self.assertEqual(self.week(ours, theirs, BASE, {"discount_weeks": "source"}), ["C"])
        self.assertEqual(self.week(ours, theirs, BASE, {"discount_weeks": "state"}), ["B"])

    def test_both_made_the_same_change(self):
        changed = documents(discount_weeks=items(["B"]))
        self.assertEqual(self.week(changed, changed, BASE), ["B"])

    def test_without_the_last_import_only_an_empty_field_is_filled(self):
        filled = documents(patch_manifests=lambda t: t["patches"]["1"].update(buildid="9"))
        for state, source in ((BASE, filled), (filled, BASE)):
            self.assertEqual(merged(state, source)["patch_manifests"]["patches"]["1"]["buildid"], "9")
        with self.assertRaises(ImportStateError):
            merge(BASE, documents(discount_weeks=items(["B"])), None, {})

    def test_entries_are_added_and_never_removed(self):
        more = documents(discount_weeks=lambda t: t["weeks"].update({"2026-12-08": WEEK}))
        for state, source in ((BASE, more), (more, BASE)):
            for last_import in (None, BASE, more):
                self.assertIn("2026-12-01", merged(state, source, last_import)["discount_weeks"]["weeks"])
        self.assertIn("2026-12-08", merged(BASE, more, BASE)["discount_weeks"]["weeks"])
        self.assertIn("2026-12-08", merged(more, BASE, more)["discount_weeks"]["weeks"])

    def test_entry_the_new_system_removed_stays_removed(self):
        without = documents(discount_weeks=lambda t: t["weeks"].clear())
        self.assertEqual(merged(without, BASE, BASE)["discount_weeks"]["weeks"], {})


class TestMergeBuildCodes(unittest.TestCase):
    def chassis(self, state, source):
        return merged(state, source)["build_codes"]["registry"]["sockets"]["chassis"]["candidates"]

    def test_the_longer_registry_wins(self):
        longer = documents(build_codes=candidates("C1", "C2", "C3"))
        self.assertEqual(self.chassis(BASE, longer), ["C1", "C2", "C3"])
        self.assertEqual(self.chassis(longer, BASE), ["C1", "C2", "C3"])

    def test_anything_else_stops(self):
        ours = documents(build_codes=candidates("C1", "C2", "C3"))
        for theirs in (("C1", "C2", "C4"), ("C2", "C1", "C3"), ("C1",)):
            source = documents(build_codes=candidates(*theirs))
            if theirs == ("C1",):  # only older, so nothing to add
                self.assertEqual(self.chassis(ours, source), ["C1", "C2", "C3"])
            else:
                with self.assertRaisesRegex(ImportStateError, "registry"):
                    merge(ours, source, BASE, {})

    def test_module_with_other_sockets_stops(self):
        def other(table):
            table["registry"]["modules"]["C1"]["sockets"] = [["Root", "X"]]

        with self.assertRaisesRegex(ImportStateError, "registry"):
            merge(BASE, documents(build_codes=other), BASE, {})


class TestMergeSlugHistory(unittest.TestCase):
    def pilot(self, *args):
        found = merged(*args)["slug_history"]["types"]["Pilot"]["p"]
        return found["current"], found["previous"]

    def test_rename_in_the_old_system_keeps_the_old_slug(self):
        renamed = documents(slug_history=slug("b"))
        self.assertEqual(self.pilot(BASE, renamed, BASE), ("b", ["a"]))
        self.assertEqual(self.pilot(BASE, renamed), ("b", ["a"]))

    def test_old_system_that_is_behind_changes_nothing(self):
        ahead = documents(slug_history=slug("b", "a"))
        self.assertEqual(self.pilot(ahead, BASE, BASE), ("b", ["a"]))
        self.assertEqual(self.pilot(ahead, BASE), ("b", ["a"]))

    def test_rename_back_to_an_earlier_slug(self):
        state = documents(slug_history=slug("b", "a"))
        last_import = documents(slug_history=slug("b"))
        self.assertEqual(self.pilot(state, BASE, last_import), ("a", ["b"]))


class TestSources(unittest.TestCase):
    def test_robots_are_named_after_their_chassis(self):
        def robot(*modules):
            return {"core_module_refs": [f"OBJID_Module::DA_Module_{m}" for m in modules]}

        ids = robot_ids({"purifier": robot("ChassisInquisitor.2", "TorsoInquisitor.1")})
        self.assertEqual(ids, {"purifier": "VB_Inquisitor"})
        for robots in ({"x": robot("TorsoX.1")}, {"x": robot("ChassisX.1"), "y": robot("ChassisX.1")}):
            with self.assertRaises(ImportStateError):
                robot_ids(robots)

    def test_robots_and_titans_become_one_table(self):
        document = {"robots": {"OBJID_VirtualBot::a": 1}, "titans": {"OBJID_VirtualBot::b": 2}}
        self.assertEqual(robot_releases(document, {"a": "VB_A", "b": "VB_B"}), {"robots": {"VB_A": 1, "VB_B": 2}})

    def test_slug_map_gets_types_and_new_robot_ids(self):
        slug_map = {"purifier": "purifier", "p": "kate", "DA_Rarity_Rare.0": "rare"}
        found = slug_history(slug_map, {"VirtualBot": {"purifier": {}}, "Pilot": {"p": {}}}, {"purifier": "VB_I"})
        self.assertEqual(found["types"]["VirtualBot"], {"VB_I": {"current": "purifier", "previous": []}})
        self.assertEqual(found["types"]["Pilot"], {"p": {"current": "kate", "previous": []}})
        with self.assertRaisesRegex(ImportStateError, "unheard"):
            slug_history({"unheard": "x"}, {}, {})

    def test_each_publication_of_a_post_is_kept(self):
        with tempfile.TemporaryDirectory() as folder:
            for name, published_at, content in (("now", 2, "b"), ("old", 1, "a"), ("copy", 2, "other")):
                file = Path(folder) / name / "json" / "272-x.json"
                file.parent.mkdir(parents=True)
                file.write_text(json.dumps({"data": {"id": 272, "published_at": published_at, "content": content}}))
                (file.parent / "index.json").write_text("[]")
            posts = news_posts([Path(folder) / name for name in ("now", "old", "copy")])["posts"]
            self.assertEqual({k: p["content"] for k, p in posts.items()}, {"272@1": "a", "272@2": "b"})
            with self.assertRaisesRegex(ImportStateError, "no news posts"):
                news_posts([Path(folder) / "now", Path(folder) / "elsewhere"])

    def test_a_table_with_its_own_rule_takes_no_preference(self):
        self.assertEqual(import_state.preference("discount_weeks=source"), ("discount_weeks", "source"))
        for text in ("build_codes=source", "discount_weeks=ours", "discount_weeks"):
            with self.assertRaises(import_state.argparse.ArgumentTypeError):
                import_state.preference(text)


if __name__ == "__main__":
    unittest.main()
