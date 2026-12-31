import json
import unittest
from datetime import UTC, date, datetime, timedelta

from examples import ref
from wrfdb_models.state import DiscountWeek, PredictionHistory

from wrfdb_db_build.predictions import (
    DISCOUNT,
    MIN_PRIOR_WEEKS,
    RELEASE,
    RateModel,
    calibrate,
    discounted_by_week,
    next_week,
    predict,
    rank,
    scoreboard,
    share_tied_odds,
    wait_of,
    week_label,
)

NOW = datetime(2026, 12, 31, tzinfo=UTC)


class TestNextWeek(unittest.TestCase):
    def predicted_days(self, lengths: list[int]) -> int:
        """`lengths`: of the past weeks, the newest first."""
        weeks, ends = {}, date(2027, 1, 12)
        for days in lengths:
            starts = ends - timedelta(days=days)
            weeks[starts.isoformat()] = week([], ends.isoformat())
            ends = starts
        starts, ends = next_week(weeks)
        self.assertEqual(starts, date(2027, 1, 12))
        return (ends - starts).days

    def test_one_long_week_does_not_stretch_the_next(self):
        self.assertEqual(self.predicted_days([14] + [7] * 10), 7)

    def test_mostly_long_weeks_predict_a_long_one(self):
        self.assertEqual(self.predicted_days([7] + [14] * 5 + [7] * 10), 14)

    def test_tie_takes_the_shorter_length(self):
        self.assertEqual(self.predicted_days([14] * 4 + [7] * 4), 7)

    def test_only_recent_weeks_count(self):
        self.assertEqual(self.predicted_days([7] * 8 + [14] * 20), 7)


class TestWaitOf(unittest.TestCase):
    def test_wait_is_from_the_last_discount_before_the_week(self):
        self.assertEqual(wait_of([0, 3], 5, None), (DISCOUNT, 2))
        self.assertEqual(wait_of([0, 5], 5, None), (DISCOUNT, 5))

    def test_never_discounted_waits_from_release(self):
        self.assertEqual(wait_of([], 10, 4), (RELEASE, 6))
        self.assertEqual(wait_of([], 3, None), (RELEASE, 3))

    def test_not_released_yet_is_none(self):
        self.assertIsNone(wait_of([], 4, 4))
        self.assertIsNone(wait_of([], 3, 4))


class TestRateModel(unittest.TestCase):
    def test_empty_model_gives_the_prior(self):
        self.assertAlmostEqual(RateModel().rate(DISCOUNT, 10), 0.1)

    def test_rate_counts_the_cases_seen(self):
        model = RateModel()
        model.observe({"a": [0, 2], "b": [0]}, {}, 2, {"a"})
        self.assertAlmostEqual(model.rate(DISCOUNT, 2), (1 + 1) / (2 + 10))

    def test_unreleased_robots_are_not_observed(self):
        model = RateModel()
        model.observe({"n": []}, {"n": 5}, 3, set())
        self.assertFalse(model.cases)


class TestRank(unittest.TestCase):
    def order(self, pool, week_number, releases=None, model=None, slugs=None) -> list[str]:
        return [c.robot_id for c in rank(pool, week_number, releases or {}, model or RateModel(), slugs or {})]

    def test_new_robot_is_ranked_from_release(self):
        self.assertEqual(self.order({"old": [0, 3], "new": []}, 9, {"new": 1}), ["new", "old"])

    def test_unreleased_robot_is_left_out(self):
        self.assertEqual(self.order({"old": [0, 3], "future": []}, 5, {"future": 7}), ["old"])

    def test_rate_counts_more_than_the_wait(self):
        model = RateModel()
        model.hits[DISCOUNT, 10] = 8
        model.cases[DISCOUNT, 10] = 10
        model.cases[DISCOUNT, 30] = 10
        self.assertEqual(self.order({"stale": [0], "due": [20]}, 30, model=model), ["due", "stale"])

    def test_tie_goes_by_slug_not_by_id(self):
        self.assertEqual(self.order({"VB_A": [0], "VB_B": [0]}, 5, slugs={"VB_A": "z", "VB_B": "y"}), ["VB_A", "VB_B"])


class TestCalibrate(unittest.TestCase):
    def calibrate(self, pool, top_n, releases=None):
        history = discounted_by_week(pool, {w for weeks in pool.values() for w in weeks})
        return *calibrate(pool, history, top_n, releases or {}, {}), history

    def test_weeks_without_enough_history_are_not_scored(self):
        found, model, history = self.calibrate({"a": list(range(0, 20, 2)), "b": list(range(1, 20, 2))}, 2)
        self.assertEqual(found["scored_weeks"], len(history) - MIN_PRIOR_WEEKS)
        self.assertEqual(model.cases.total(), 2 * len(history))

    def test_discount_of_a_new_robot_counts(self):
        pool = {"a": list(range(0, 17, 2)), "b": list(range(1, 17, 2)), "n": [18]}
        found, _, history = self.calibrate(pool, 1, {"n": 15})
        self.assertEqual(history[-1], (18, {"n"}))
        self.assertEqual(found["any_weeks"], found["scored_weeks"])

    def test_more_picks_never_do_worse(self):
        pool = {"a": list(range(0, 15, 2)), "b": [0, 3, 6, 9, 12], "c": [1, 5, 9, 13], "d": [2, 7, 11, 15]}
        found, _, _ = self.calibrate(pool, 3)
        shares = list(found["at_least_one"].values())
        self.assertEqual(shares, sorted(shares))


class TestShareTiedOdds(unittest.TestCase):
    def test_tied_neighbours_get_their_mean(self):
        self.assertEqual(share_tied_odds([0.2, 0.6, 0.3, 0.1], [27, 11, 11, 10]), [0.2, *[(0.6 + 0.3) / 2] * 2, 0.1])

    def test_without_ties_nothing_changes(self):
        self.assertEqual(share_tied_odds([0.5, 0.4, 0.3], [5, 4, 3]), [0.5, 0.4, 0.3])


class TestWeekLabel(unittest.TestCase):
    def test_month_and_year_are_said_once(self):
        for starts, ends, label in (
            (date(2026, 12, 1), date(2026, 12, 8), "December 1 - 8 (2026)"),
            (date(2026, 11, 24), date(2026, 12, 1), "November 24 - December 1 (2026)"),
            (date(2026, 12, 29), date(2027, 1, 12), "December 29 2026 - January 12 2027"),
        ):
            self.assertEqual(week_label(starts, ends), label)


def week(items: list[str], ends: str) -> DiscountWeek:
    return DiscountWeek(ends=ends, items=items, announced=None, level_discount=None)


class TestPredict(unittest.TestCase):
    """Seven robots that take turns, one a week, for 20 weeks."""

    def setUp(self):
        letters = "ABCDEFG"
        self.objects = {
            "VirtualBot": {
                f"VB_{x}": {
                    "name": {"en": f"Robot {x}"},
                    "character_type": "Mech",
                    "core_module_refs": [ref("Module", f"DA_Module_Chassis{x}.0")],
                    "factory_preset_refs": [ref("CharacterPreset", x)],
                }
                for x in letters
            },
            "CharacterPreset": {
                x: {"is_factory_preset": True, "modules": [{"module_ref": ref("Module", m)} for m in ("Gun", "Big")]}
                for x in letters
            },
            "Module": {
                "Gun": self.weapon("light-weapon"),
                "Big": self.weapon("titan-weapon"),
            },
        }
        self.slugs = {f"VB_{x}": f"robot-{x.lower()}" for x in letters}
        start = date(2026, 1, 6)
        self.weeks = {
            (start + timedelta(weeks=i)).isoformat(): week(
                [f"DA_Module_Chassis{letters[i % 7]}.0", "Gun"], (start + timedelta(weeks=i + 1)).isoformat()
            )
            for i in range(20)
        }

    @staticmethod
    def weapon(group: str) -> dict:
        return {
            "name": {"en": group},
            "module_group_ref": ref("ModuleGroup", group),
            "module_rarity_ref": ref("ModuleRarity", "Rare"),
        }

    def predict(self, recorded: PredictionHistory | None = None, now: datetime = NOW):
        recorded = recorded or PredictionHistory(accuracy={}, weeks={})
        return predict(self.objects, self.slugs, self.weeks, {}, recorded, now)

    def test_next_is_the_robot_that_waited_longest(self):
        prediction, _ = self.predict()
        assert prediction is not None
        self.assertEqual(prediction["predictedWeek"]["slug"], "2026-05-26")
        by_rank = min(prediction["bots"], key=lambda p: p["rank"])
        self.assertEqual((by_rank["id"], by_rank["items_anchor"]), ("VB_G", "bot-robot-g"))
        self.assertEqual([g["id"] for g in by_rank["associated"]], ["Gun"])
        self.assertEqual(prediction["titans"], [])

    def test_likelihoods_go_down_and_the_example_explains_the_first(self):
        prediction, _ = self.predict()
        assert prediction is not None
        shown = [p["likelihood_pct"] for p in prediction["bots"]]
        self.assertEqual(shown, sorted(shown, reverse=True))
        example = prediction["methodology"]["example"]
        rates = example["tie_slot_rates"]
        self.assertAlmostEqual(example["likelihood_pct"], sum(rates) / len(rates) * 100, places=1)

    def test_past_week_does_not_know_what_came_after(self):
        _, all_weeks = self.predict()
        day = list(self.weeks)[12]
        self.weeks = dict(list(self.weeks.items())[:13])
        _, early = self.predict()
        for name in ("bots", "result", "odds_available"):
            found, wanted = (
                json.loads(json.dumps(h.weeks[day][name]).replace("avg_interval", "x")) for h in (all_weeks, early)
            )
            for picks in (found, wanted):
                if name == "bots":
                    for pick in picks:
                        del pick["x"]  # taken from the whole history, as in the old system
            self.assertEqual(found, wanted)

    def test_first_weeks_have_no_prediction(self):
        _, history = self.predict()
        first = history.weeks["2026-01-06"]
        self.assertEqual((first["bots"], first["insufficient_history"]["bots"]), ([], True))

    def test_recorded_week_stays_as_it_is(self):
        _, history = self.predict()
        day = "2026-05-19"
        recorded = history.model_copy(update={"weeks": {day: {**history.weeks[day], "method": "an older one"}}})
        _, again = self.predict(recorded)
        self.assertEqual(again.weeks[day]["method"], "an older one")
        self.assertEqual(len(again.weeks), 20)

    def test_same_figures_do_not_change_the_state(self):
        _, history = self.predict()
        _, again = self.predict(history, NOW + timedelta(hours=1))
        self.assertEqual(again, history)

    def test_without_discounts_there_is_no_prediction(self):
        self.weeks = {}
        self.assertIsNone(self.predict()[0])


class TestScoreboard(unittest.TestCase):
    def test_week_without_a_titan_is_not_a_miss(self):
        def past(headline: bool, top: bool, any_titan: bool, lacking: bool = False) -> dict:
            return {
                "insufficient_history": {"bots": lacking, "titans": lacking},
                "result": {"bots": {"headline_hit": headline}, "titans": {"top_hit": top, "any_titan": any_titan}},
            }

        weeks = {
            "1": past(True, False, False, lacking=True),
            "2": past(True, False, False),
            "3": past(False, False, True),
        }
        found = scoreboard(weeks)
        self.assertEqual((found["bots_hits"], found["bots_scored_weeks"]), (1, 2))
        self.assertEqual((found["titans_hits"], found["titans_scored_weeks"]), (1, 2))


if __name__ == "__main__":
    unittest.main()
