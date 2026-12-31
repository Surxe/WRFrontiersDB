import json
import unittest
from dataclasses import replace
from pathlib import Path

from published import load_objects, needs_data

from wrfdb_common.announced_aliases import ANNOUNCED_ALIASES
from wrfdb_common.names import Named, NameIndex, name_key
from wrfdb_common.slugs import english, has_page, ref_to_id

PREFIXES = {"VirtualBot": ["robot"], "Pilot": ["pilot"], "Module": ["module"], "PilotTalent": ["talent"]}
ABBREVIATIONS = {"r": "relic", "alp": "alpha", "2": "mk ii", "mk 2": "mk ii"}
OBJECTS = [
    Named("PilotTalent", "talent", "Vanguard"),
    Named("Pilot", "vanguard", "Vanguard"),
    Named("Pilot", "kate", "Kate Sinclair", nicknames=("Kate",)),
    Named("Pilot", "shedd", "Marcus Shedd", nicknames=("Marcus", "Railgun")),
    Named("Pilot", "davis", "Marcus Davis"),
    Named("VirtualBot", "alpha", "Alpha"),
    Named("VirtualBot", "relic-alpha", "Relic Alpha"),
    Named("Module", "chassis", "Alpha", aliases=("Alpha Chassis",)),
    Named("Module", "shoulder", "Relic Alpha Mk. II", aliases=("Relic Alpha Shoulder Mk. II",)),
    Named("Module", "railgun", "Railgun"),
    Named("Module", "gun-nut", "Gun Nut"),
    Named("Module", "phantom", "Phantom"),
]
INDEX = NameIndex(OBJECTS, PREFIXES, ABBREVIATIONS)
# Every name announced in the discount weeks whose mapping logs still existed on 2026-12-31.
ANNOUNCED_FILE = Path(__file__).with_name("announced_names.json")
DISCOUNTED_GROUPS = {"supply-gear", "cycle-gear", "light-weapon", "heavy-weapon", "titan-weapon"}


def best(query):
    found = INDEX.find(query)
    return found.best.object_id if found.best else None


class TestFind(unittest.TestCase):
    def test_name_key(self):
        self.assertEqual(name_key('"Hammer" Petrova\'s  rig'), "hammer petrovas rig")

    def test_exact_name_and_alias(self):
        self.assertEqual(best("kate-sinclair"), "kate")
        self.assertEqual(best("ALPHA chassis"), "chassis")

    def test_shared_name_goes_to_the_first_type(self):
        found = INDEX.find("vanguard")
        self.assertEqual((found.best, found.others), (OBJECTS[1], (OBJECTS[0],)))

    def test_prefix_chooses_the_type(self):
        self.assertEqual(best("talent: Vanguard"), "talent")
        self.assertIsNone(best("talent:marcus"))

    def test_unknown_prefix_is_part_of_the_name(self):
        found = INDEX.find("nonsense: railgun")
        self.assertEqual((found.best, found.is_fuzzy), (OBJECTS[9], True))

    def test_nickname_yields_to_a_real_name(self):
        self.assertEqual(best("marcus"), "shedd")
        self.assertEqual(best("railgun"), "railgun")

    def test_abbreviations_the_longest_first(self):
        for query in ("r alp shoulder 2", "r alp shoulder mk 2"):
            self.assertEqual(best(query), "shoulder", query)

    def test_typo(self):
        found = INDEX.find("Kate Sinclar")
        self.assertEqual((found.best, found.is_fuzzy), (OBJECTS[2], True))

    def test_tie_gives_suggestions(self):
        found = INDEX.find("gun")
        self.assertIsNone(found.best)
        self.assertLessEqual({OBJECTS[9], OBJECTS[10]}, set(found.suggestions))

    def test_nothing_like_it(self):
        for query in ("zzqx", "", "??", ":"):
            found = INDEX.find(query)
            self.assertEqual((found.best, found.suggestions), (None, ()), query)


class TestComplete(unittest.TestCase):
    def test_nickname_leads(self):
        self.assertEqual(INDEX.complete("marcus")[0].object_id, "shedd")

    def test_prefix_and_limit(self):
        self.assertEqual({o.type_name for o in INDEX.complete("talent:van")}, {"PilotTalent"})
        self.assertEqual(len(INDEX.complete("a", limit=2)), 2)
        self.assertEqual(INDEX.complete(""), [])


class TestFindAnnounced(unittest.TestCase):
    def test_exact_name_and_typo(self):
        self.assertEqual(INDEX.find_announced("Railgun").best, OBJECTS[9])
        found = INDEX.find_announced("Phantm")
        self.assertEqual((found.best, found.is_fuzzy), (OBJECTS[11], True))

    def test_refuses_what_find_accepts(self):
        for query in ("marcus", "r alpha", "kate sin", "relic phantom", ""):
            self.assertIsNone(INDEX.find_announced(query).best, query)

    def test_refuses_a_shared_name(self):
        found = INDEX.find_announced("Vanguard")
        self.assertEqual((found.best, found.suggestions), (None, (OBJECTS[1], OBJECTS[0])))


class TestSplitAnnounced(unittest.TestCase):
    def ids(self, name):
        return [found.best and found.best.object_id for found in INDEX.split_announced(name)]

    def test_two_names_run_together(self):
        self.assertEqual(self.ids("Phantm Railgun"), ["phantom", "railgun"])

    def test_a_whole_name_is_not_split(self):
        self.assertEqual(self.ids("Alpha Chassis"), ["chassis"])

    def test_refused_unless_every_word_is_a_different_object(self):
        for name in ("Relic Phantom", "Phantom Phantm", "Phantom Vanguard", "zzqx", ""):
            self.assertEqual(self.ids(name), [None], name)


@needs_data
class TestPublishedNames(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        robots = [Named("VirtualBot", i, english(o["name"])) for i, o in load_objects("VirtualBot").items()]
        modules = [
            Named("Module", i, english(o["name"]))
            for i, o in load_objects("Module").items()
            if has_page("Module", o) and ref_to_id(o["module_group_ref"]) in DISCOUNTED_GROUPS
        ]
        cls.objects = [
            replace(o, aliases=ANNOUNCED_ALIASES.get((o.type_name, o.object_id), ())) for o in robots + modules
        ]
        cls.index = NameIndex(cls.objects, {"VirtualBot": [], "Module": []})

    def refs(self, name):
        found = [f.best for f in self.index.split_announced(name)]
        return [o and f"{o.type_name}::{o.object_id}" for o in found]

    def test_announced_names_map_as_they_did(self):
        announced = json.loads(ANNOUNCED_FILE.read_text(encoding="utf-8"))
        self.assertEqual({name: self.refs(name) for name in announced}, {n: [ref] for n, ref in announced.items()})

    def test_every_name_that_was_pinned_maps(self):
        """The Discount Visualizer's `manual_mapping.json`: now typos, aliases and one split."""
        for name, refs in {
            "Phantm": ["VirtualBot::phantom"],
            "Orkans": ["Module::DA_Module_Weapon_Orkan.0"],
            "Supressor": ["Module::DA_Module_Ability_Atrophy.1"],
            "Bast Wave": ["Module::DA_Module_Ability_BlastWave.1"],
            "Recon Boost": ["Module::DA_Module_Ability_Spotlight.1"],
            "Treb": ["Module::DA_Module_Weapon_Trebuchet.0"],
            "Ceresm Norna": ["VirtualBot::ceres", "VirtualBot::norna"],
        }.items():
            self.assertEqual(self.refs(name), refs)

    def test_every_alias_belongs_to_an_item(self):
        self.assertLessEqual(set(ANNOUNCED_ALIASES), {(o.type_name, o.object_id) for o in self.objects})

    def test_an_item_that_does_not_exist_yet_is_refused(self):
        """Each object's name is looked up in an index without that object."""
        for obj in self.objects:
            index = NameIndex([o for o in self.objects if o != obj], {"VirtualBot": [], "Module": []})
            self.assertEqual([f.best for f in index.split_announced(obj.name)], [None], obj.name)
