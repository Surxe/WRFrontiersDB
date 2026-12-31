"""Predicts which robots the next discount week will have, and grades the past predictions.

Moved from the Discount Visualizer's `build_predictions.py`; the documents keep its shape.

* Robots are ranked by their **historical discount rate**: of all the times a robot had waited
  this long, how often it was discounted that week. The wait is counted from the last discount,
  or from the release for a robot that never had one.
* The likelihood shown is that of the **position**: how often the robot at that rank was right,
  in a backtest over the whole history that never looks ahead. It is computed again in every
  build, so it follows the history.
* For every past week, the prediction that would have been made then is kept in the state with
  its result. Once recorded it stays, also when the formula changes (ADR-0017, G-0017-5).
"""

from collections import Counter
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any

from wrfdb_common.slugs import Object, Objects, ref_to_id
from wrfdb_models.state import DiscountWeek, PredictionHistory, RobotRelease

from wrfdb_db_build.names import name_of

BOTS_TOP_N, TITANS_TOP_N = 5, 2
"""How many are predicted."""
BOTS_HEADLINE_K = 3
BOTS_HEADLINE_MIN_HITS = 2
"""A past week counts as right with this many hits in the top 5. At least one hit in the top 3
is nearly always true."""
SCOREBOARD_WINDOW = 15
"""The scoreboard counts this many weeks back, so that it shows how good it is now."""

RATE_WAIT_WINDOW = 2
"""The rate for a wait also counts the waits this many weeks shorter and longer."""
RATE_MIN_BASIS = 5
"""With fewer cases than this, the waits since the other event (release, discount) count too."""
RATE_PRIOR_HITS, RATE_PRIOR_MISSES = 1, 9
"""Added to every rate, so that a few cases cannot give 0% or 100%."""
MIN_PRIOR_WEEKS = 8
"""A week is scored only with this much history before it."""
PREDICTED_LENGTH_WINDOW = 8
"""The next week is as long as most of this many last ones."""

GEAR_GROUPS = {"supply-gear", "cycle-gear", "light-weapon", "heavy-weapon"}
"""Discounted together with the robot whose factory preset has them. Not titan weapons."""
BODY_PARTS = ("chassis", "torso", "shoulder")

RELEASE, DISCOUNT = "release", "discount"

type WeekNumber = int
"""Weeks since the first discount known."""
type Discounts = dict[str, list[WeekNumber]]
"""Robot id to when it was discounted, in order; an empty list if never."""
type Releases = Mapping[str, WeekNumber]
"""Robot id to its release. One that is not here was there from the start."""


# --- the ranking ----------------------------------------------------------------------------


def wait_of(discounts: list[WeekNumber], week: WeekNumber, release: WeekNumber | None) -> tuple[str, int] | None:
    """What a robot waits since, and for how long; None before its release. Discounts in the
    week itself or later do not count."""
    prior = [w for w in discounts if w < week]
    if prior:
        return DISCOUNT, week - prior[-1]
    if release is not None and release >= week:
        return None
    return RELEASE, week - (release or 0)


class RateModel:
    """The discount rate by wait. It knows only the weeks it was shown."""

    def __init__(self):
        self.hits: Counter[tuple[str, int]] = Counter()
        self.cases: Counter[tuple[str, int]] = Counter()

    def observe(self, pool: Discounts, releases: Releases, week: WeekNumber, actual: set[str]) -> None:
        for robot_id, discounts in pool.items():
            wait = wait_of(discounts, week, releases.get(robot_id))
            if wait is not None:
                self.cases[wait] += 1
                self.hits[wait] += robot_id in actual

    def rate(self, since: str, weeks: int) -> float:
        hits, cases = self._around(since, weeks)
        if cases < RATE_MIN_BASIS:
            more_hits, more_cases = self._around(DISCOUNT if since == RELEASE else RELEASE, weeks)
            hits, cases = hits + more_hits, cases + more_cases
        return (hits + RATE_PRIOR_HITS) / (cases + RATE_PRIOR_HITS + RATE_PRIOR_MISSES)

    def _around(self, since: str, weeks: int) -> tuple[int, int]:
        window = [(since, w) for w in range(weeks - RATE_WAIT_WINDOW, weeks + RATE_WAIT_WINDOW + 1)]
        return sum(self.hits[w] for w in window), sum(self.cases[w] for w in window)


@dataclass(frozen=True)
class Candidate:
    robot_id: str
    since: str
    wait: int
    rate: float


def rank(
    pool: Discounts, week: WeekNumber, releases: Releases, model: RateModel, slugs: Mapping[str, str]
) -> list[Candidate]:
    """Every released robot, the likeliest first. Equal rates go by the longer wait; the slug only
    makes the order the same in every run."""
    found = []
    for robot_id, discounts in pool.items():
        wait = wait_of(discounts, week, releases.get(robot_id))
        if wait is not None:
            found.append(Candidate(robot_id, *wait, model.rate(*wait)))
    return sorted(found, key=lambda c: (c.rate, c.wait, slugs.get(c.robot_id, c.robot_id)), reverse=True)


def discounted_by_week(pool: Discounts, weeks: Iterable[WeekNumber]) -> list[tuple[WeekNumber, set[str]]]:
    """The pool's robots of each week, in order. A week with none of them is a week too: leaving
    it out would make the predictions look better than they are."""
    return [(week, {r for r, discounts in pool.items() if week in discounts}) for week in sorted(weeks)]


def calibrate(
    pool: Discounts,
    history: list[tuple[WeekNumber, set[str]]],
    top_n: int,
    releases: Releases,
    slugs: Mapping[str, str],
) -> tuple[dict[str, Any], RateModel]:
    """Predicts every week of the history from the weeks before it, and counts what was right.
    The model it returns has seen the whole history."""
    position_hits = [0] * top_n
    at_least_one = [0] * top_n
    """[k - 1]: weeks with a hit among the first k."""
    scored = with_discount = 0
    model = RateModel()
    for prior_weeks, (week, discounted) in enumerate(history):
        ranking = [c.robot_id for c in rank(pool, week, releases, model, slugs)]
        model.observe(pool, releases, week, discounted)
        if prior_weeks < MIN_PRIOR_WEEKS or len(ranking) < top_n:
            continue
        actual = discounted & set(ranking)
        scored += 1
        with_discount += bool(actual)
        hits = [robot_id in actual for robot_id in ranking[:top_n]]
        for i in range(top_n):
            position_hits[i] += hits[i]
            at_least_one[i] += any(hits[: i + 1])
    return {
        "top_n": top_n,
        "scored_weeks": scored,
        "any_weeks": with_discount,
        "any_rate": _share(with_discount, scored),
        "per_position": [_share(h, scored) for h in position_hits],
        # "If a titan is discounted, how often is it this one": most weeks have none.
        "per_position_conditional": [_share(h, with_discount) for h in position_hits],
        "precision": _share(sum(position_hits), top_n * scored),
        # Counted, not derived from the positions: their hits are not independent.
        "at_least_one": {str(i + 1): _share(n, scored) for i, n in enumerate(at_least_one)},
    }, model


def _share(part: int, whole: int) -> float:
    return round(part / whole, 4) if whole else 0.0


def share_tied_odds(odds: list[float], rates: list[float]) -> list[float]:
    """Neighbours with the same rate get the mean of their positions' odds: only the tie-break
    put one before the other."""
    shared = []
    for rate in dict.fromkeys(rates):
        tied = [o for o, r in zip(odds, rates, strict=True) if r == rate]
        shared += [sum(tied) / len(tied) if len(tied) > 1 else tied[0]] * len(tied)
    return shared


# --- the documents --------------------------------------------------------------------------


@dataclass
class _Context:
    objects: Objects
    slugs: Mapping[str, str]
    """Of the robots."""
    origin: date
    weeks: list[WeekNumber]
    """Every week in which any robot was discounted."""
    releases: Releases
    pools: dict[str, Discounts] = field(default_factory=lambda: {"Mech": {}, "Titan": {}})
    intervals: dict[str, float | None] = field(default_factory=dict)

    def number(self, day: str) -> WeekNumber:
        return round((date.fromisoformat(day) - self.origin).days / 7)


def _context(
    objects: Objects,
    slugs: Mapping[str, str],
    weeks: Mapping[str, DiscountWeek],
    releases: Mapping[str, RobotRelease],
) -> _Context | None:
    robots = objects["VirtualBot"]
    robot_of = {
        ref_to_id(ref): robot_id
        for robot_id, robot in robots.items()
        for ref in robot["core_module_refs"]
        if any(part in ref.lower() for part in BODY_PARTS)
    }
    days: dict[str, list[str]] = {robot_id: [] for robot_id in robots}
    for day, week in sorted(weeks.items()):
        for robot_id in {robot_of[item] for item in week.items if item in robot_of}:
            days[robot_id].append(day)
    all_days = {day for found in days.values() for day in found}
    if not all_days:
        return None

    context = _Context(objects, slugs, date.fromisoformat(min(all_days)), [], {})
    context.weeks = sorted({context.number(day) for day in all_days})
    context.releases = {
        robot_id: context.number(r.release_date) for robot_id, r in releases.items() if r.release_date is not None
    }
    for robot_id, found in days.items():
        pool = "Titan" if robots[robot_id]["character_type"] == "Titan" else "Mech"
        context.pools[pool][robot_id] = [context.number(day) for day in found]
        context.intervals[robot_id] = _average_interval(found)
    return context


def _average_interval(days: list[str]) -> float | None:
    """Weeks between discounts."""
    if len(days) < 2:
        return None
    return round((date.fromisoformat(days[-1]) - date.fromisoformat(days[0])).days / 7 / (len(days) - 1), 1)


def _predict_pool(
    context: _Context, pool_name: str, week: WeekNumber, top_n: int, *, conditional: bool = False
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The picks for a week, from the weeks before it only. `conditional`: the likelihood is for a
    week that has any of the pool, as most weeks have no titan."""
    pool = context.pools[pool_name]
    past = [w for w in context.weeks if w < week]
    calibration, model = calibrate(pool, discounted_by_week(pool, past), top_n, context.releases, context.slugs)
    present = {w for discounts in pool.values() for w in discounts if w < week}
    calibration["presence_rate"] = _share(len(present), len(past))

    ranking = rank(pool, week, context.releases, model, context.slugs)[:top_n]
    odds = calibration["per_position_conditional" if conditional else "per_position"][: len(ranking)]
    # In the first weeks no position was ever right: that is "not known yet", not 0%.
    known = any(odds)
    rates = [round(c.rate * 100, 1) for c in ranking]  # as shown, so that equal rates have equal odds
    shared = share_tied_odds(odds, rates)

    robots = context.objects["VirtualBot"]
    picks = []
    for i, candidate in enumerate(ranking):
        robot_id = candidate.robot_id
        robot = robots[robot_id]
        picks.append(
            {
                "ref": f"OBJID_VirtualBot::{robot_id}",
                "id": robot_id,
                "name": name_of(robot, robot_id),
                "icon_path": robot.get("icon_path"),
                "items_anchor": f"bot-{context.slugs.get(robot_id, robot_id)}",
                "rank": i + 1,
                "weeks_since_discount": candidate.wait if candidate.since == DISCOUNT else None,
                "weeks_since_release": candidate.wait if candidate.since == RELEASE else None,
                "historical_rate_pct": rates[i],
                "avg_interval": context.intervals[robot_id],
                "likelihood_pct": round(shared[i] * 100, 1) if known else None,
                "associated": _gear(robot, context.objects) if pool_name == "Mech" else [],
            }
        )
    # The likeliest first: a lower position can have been right more often.
    picks.sort(key=lambda p: (-(p["likelihood_pct"] or 0.0), p["rank"]))
    return picks, calibration


def _gear(robot: Object, objects: Objects) -> list[dict[str, Any]]:
    """The weapons and gear of the robot's factory preset, which are discounted with it."""
    presets = [objects["CharacterPreset"].get(ref_to_id(ref), {}) for ref in robot.get("factory_preset_refs", [])]
    preset = next((p for p in presets if p.get("is_factory_preset")), presets[0] if presets else {})
    gear = {}
    for entry in preset.get("modules", []):
        module_id = ref_to_id(entry["module_ref"]) if entry.get("module_ref") else ""
        module = objects["Module"].get(module_id)
        if module is None:
            continue
        group = ref_to_id(module["module_group_ref"])
        if group in GEAR_GROUPS:
            gear[module_id] = {
                "id": module_id,
                "name": name_of(module, module_id),
                "icon_path": module.get("inventory_icon_path"),
                "rarity": ref_to_id(module["module_rarity_ref"]),
                "group": group,
            }
    return list(gear.values())


def next_week(weeks: Mapping[str, DiscountWeek]) -> tuple[date, date]:
    """Starts when the last one ends, and is as long as most of the latest ones (the shorter
    length when two are as common)."""
    latest = sorted(weeks.items(), reverse=True)[:PREDICTED_LENGTH_WINDOW]
    lengths = Counter(date.fromisoformat(week.ends) - date.fromisoformat(starts) for starts, week in latest)
    length = min(lengths, key=lambda days: (-lengths[days], days))
    starts = date.fromisoformat(latest[0][1].ends)
    return starts, starts + length


def _week_fields(starts: date, ends: date) -> dict[str, int]:
    return {
        f"{side}_{part}": getattr(day, part)
        for side, day in (("start", starts), ("end", ends))
        for part in ("year", "month", "day")
    }


def week_label(starts: date, ends: date) -> str:
    """`December 1 - 8 (2026)`, `December 29 2026 - January 12 2027`."""
    if starts.year != ends.year:
        return f"{starts:%B} {starts.day} {starts.year} - {ends:%B} {ends.day} {ends.year}"
    end_month = "" if starts.month == ends.month else f"{ends:%B} "
    return f"{starts:%B} {starts.day} - {end_month}{ends.day} ({starts.year})"


def _grade(picks: list[dict[str, Any]], actual: set[str]) -> dict[str, Any]:
    """Marks each pick, and sums them up."""
    for pick in picks:
        pick["hit"] = pick["id"] in actual
    return {
        "hits": sum(p["hit"] for p in picks),
        "listed": len(picks),
        "eligible_actual": len(actual),
        "top_hit": bool(picks) and picks[0]["hit"],
    }


def _past_week(context: _Context, day: str, ends: str) -> dict[str, Any]:
    """The prediction that would have been made for the week, and how it did."""
    week = context.number(day)
    enough = sum(w < week for w in context.weeks) >= MIN_PRIOR_WEEKS
    picks, insufficient, actual = {}, {}, {}
    for key, pool_name, top_n in (("bots", "Mech", BOTS_TOP_N), ("titans", "Titan", TITANS_TOP_N)):
        found, _ = _predict_pool(context, pool_name, week, top_n, conditional=key == "titans")
        insufficient[key] = not enough or len(found) < top_n
        picks[key] = [] if insufficient[key] else found
        pool = context.pools[pool_name]
        actual[key] = {
            r
            for r, discounts in pool.items()
            if week in discounts and wait_of(discounts, week, context.releases.get(r))
        }

    bots, titans = _grade(picks["bots"], actual["bots"]), _grade(picks["titans"], actual["titans"])
    bots["top3_hit"] = any(p["hit"] for p in picks["bots"] if p["rank"] <= BOTS_HEADLINE_K)
    bots["headline_hit"] = bots["hits"] >= BOTS_HEADLINE_MIN_HITS
    titans["any_titan"] = any(week in discounts for discounts in context.pools["Titan"].values())
    dates = date.fromisoformat(day), date.fromisoformat(ends)
    return {
        "week": _week_fields(*dates),
        "slug": day,
        "label": week_label(*dates),
        "reconstructed": True,
        "graded": True,
        "insufficient_history": insufficient,
        "odds_available": {k: bool(p) and p[0]["likelihood_pct"] is not None for k, p in picks.items()},
        "method": "historical discount rate; walk-forward, history-before-week only",
        **picks,
        "actuals": {k: sorted(found, key=lambda r: context.slugs.get(r, r)) for k, found in actual.items()},
        "result": {"bots": bots, "titans": titans},
    }


def scoreboard(past_weeks: Mapping[str, dict[str, Any]]) -> dict[str, Any]:
    recent = [week for _, week in sorted(past_weeks.items(), reverse=True)[:SCOREBOARD_WINDOW]]
    bots = [w["result"]["bots"]["headline_hit"] for w in recent if not w["insufficient_history"]["bots"]]
    # Most weeks have no titan, so a week without one does not count against the titan predicted.
    titans = [
        w["result"]["titans"]["top_hit"] or not w["result"]["titans"]["any_titan"]
        for w in recent
        if not w["insufficient_history"]["titans"]
    ]
    return {
        "window_weeks": len(recent),
        "bots_scored_weeks": len(bots),
        "bots_hits": sum(bots),
        "bots_rate": _share(sum(bots), len(bots)),
        "titans_scored_weeks": len(titans),
        "titans_hits": sum(titans),
        "titans_rate": _share(sum(titans), len(titans)),
    }


def _worked_example(picks: list[dict[str, Any]], calibration: dict[str, Any], day: str) -> dict[str, Any] | None:
    """The first pick's likelihood, step by step, for the page that explains the method."""
    if not picks:
        return None
    top = picks[0]
    scored = calibration["scored_weeks"]
    position_rates = calibration["per_position"]
    tied = sorted(p["rank"] for p in picks if p["historical_rate_pct"] == top["historical_rate_pct"])
    own_rate = position_rates[top["rank"] - 1]
    return {
        "method": "historical-rate ranked, position-calibrated",
        "predicted_week": day,
        "scored_weeks": scored,
        "rate_wait_window": RATE_WAIT_WINDOW,
        "example": {
            "bot_id": top["id"],
            **{
                k: top[k]
                for k in ("name", "rank", "weeks_since_discount", "weeks_since_release", "historical_rate_pct")
            },
            "slot_hit_rate": own_rate,
            "slot_hits": round(own_rate * scored),
            "likelihood_pct": top["likelihood_pct"],
            "pooled": len(tied) > 1,
            "tie_ranks": tied,
            "tie_slot_rates": [position_rates[r - 1] for r in tied],
            "tie_slot_hits": [round(position_rates[r - 1] * scored) for r in tied],
        },
    }


def predict(
    objects: Objects,
    robot_slugs: Mapping[str, str],
    weeks: Mapping[str, DiscountWeek],
    releases: Mapping[str, RobotRelease],
    recorded: PredictionHistory,
    now: datetime,
) -> tuple[dict[str, Any] | None, PredictionHistory]:
    """The prediction for the next week (None without any discount history), and the recorded
    predictions with the past weeks that they lacked."""
    context = _context(objects, robot_slugs, weeks, releases)
    if context is None:
        return None, recorded

    past = {
        **recorded.weeks,
        **{day: _past_week(context, day, week.ends) for day, week in weeks.items() if day not in recorded.weeks},
    }
    starts, ends = next_week(weeks)
    day = starts.isoformat()
    bots, bots_accuracy = _predict_pool(context, "Mech", context.number(day), BOTS_TOP_N)
    titans, titans_accuracy = _predict_pool(context, "Titan", context.number(day), TITANS_TOP_N, conditional=True)
    prediction = {
        "generated_at": now.isoformat(),
        "method": "historical discount rate by wait (since discount or release); position-calibrated odds",
        "predictedWeek": {**_week_fields(starts, ends), "slug": day, "label": week_label(starts, ends)},
        "bots": bots,
        "titans": titans,
        "accuracy": {"bots": bots_accuracy, "titans": titans_accuracy},
        "methodology": _worked_example(bots, bots_accuracy, day),
        "scoreboard": scoreboard(past),
    }

    row = {
        "predicted_week": day,
        "generated_at": now.isoformat(),
        "bots_precision": bots_accuracy["precision"],
        "bots_at_least_one_top3": bots_accuracy["at_least_one"]["3"],
        "bots_scored_weeks": bots_accuracy["scored_weeks"],
        "titans_precision": titans_accuracy["precision"],
        "titans_scored_weeks": titans_accuracy["scored_weeks"],
    }
    old = recorded.accuracy.get(day)
    if old is not None and {**old, "generated_at": ""} == {**row, "generated_at": ""}:
        row = old  # the same figures: not a change of the state
    return prediction, PredictionHistory(accuracy={**recorded.accuracy, day: row}, weeks=dict(sorted(past.items())))
