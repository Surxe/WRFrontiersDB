#!/usr/bin/env python3
"""Brings the old system's accumulated state into a state snapshot (ADR-0012, decision 14).

    uv run --package wrfdb-common tools/migration/import_state.py --out <folder> \\
        --data <Data clone> --visualizer <Discount Visualizer clone> \\
        --news <news archive> [--news <older copy> ...] \\
        [--state <snapshot> --last-import <snapshot>]

It only reads the old repositories, and writes two snapshots in the output folder:

    <time>-import-source.tar.gz   the old system's state as it is now. Keep it: the next
                                  import needs it as --last-import.
    <time>-import.tar.gz          the new state

Run again (at cutover, for the last time), it adds what the old system gained since to
--state, the new system's latest snapshot. Nothing is ever removed. An entry that differs
between the two is compared with --last-import: if only one side changed it, that side wins,
field by field. If both did, or there is no --last-import to tell, the import stops and lists
the conflicts; --prefer <table>=source|state decides them. Three tables have their own rule:

    build_codes    one registry must be the other with entries added at the end
    slug_history   a slug that is new in the old system becomes the current one, and the one it
                   replaces a previous one
    news_posts     the old system's copy wins: its scraper is the one that ran

Robots change from name-based ids (`purifier`) to those of their chassis (`VB_Inquisitor`;
ADR-0013, decision 5). Rebuilt on every run and so not state: nicknames, aliases, the build
code vectors. Curated in code: the abbreviations. Operational: the update probe's file and the
discount watch's. Not imported: `old_discounts.md` (ADR-0017, decision 9).
"""

import argparse
import json
import re
import sys
from collections.abc import Callable, Mapping
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

from wrfdb_common.slugs import ref_to_id
from wrfdb_common.state import State, StateError, read_snapshot, table_from_json, write_snapshot
from wrfdb_models.routes import ROUTES
from wrfdb_models.state import STATE_TABLES

ROBOT_REF = "OBJID_VirtualBot::"
CHASSIS = re.compile(r"OBJID_Module::DA_Module_Chassis(\w+)\.\d+", re.ASCII)
MISSING = object()


class ImportStateError(Exception):
    pass


def load(file: Path) -> Any:
    try:
        return json.loads(file.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise ImportStateError(f"{file}: {e}") from e


# --- the old system's files, as state tables ------------------------------------------------


def robot_ids(robots: Mapping[str, Any]) -> dict[str, str]:
    """Old id -> new id."""
    ids = {}
    for old_id, robot in robots.items():
        codenames = [m[1] for ref in robot["core_module_refs"] if (m := CHASSIS.fullmatch(ref))]
        if len(codenames) != 1:
            raise ImportStateError(f"robot {old_id}: expected one chassis, found {codenames}")
        ids[old_id] = f"VB_{codenames[0]}"
    if len(set(ids.values())) != len(ids):
        raise ImportStateError("two robots share a chassis")
    return ids


def robot_releases(document: Any, ids: Mapping[str, str]) -> dict[str, Any]:
    old = {**document["robots"], **document["titans"]}
    return {"robots": {ids[ref_to_id(ref)]: entry for ref, entry in old.items()}}


def slug_history(slug_map: Mapping[str, str], objects: Mapping[str, Any], ids: Mapping[str, str]) -> dict[str, Any]:
    types: dict[str, dict[str, Any]] = {type_name: {} for type_name in ROUTES}
    type_of = {object_id: type_name for type_name, found in objects.items() for object_id in found}
    for object_id, slug in slug_map.items():
        # Data's map keeps rarities, which have no pages, until it is next rebuilt.
        if object_id.startswith("DA_Rarity_"):
            continue
        type_name = type_of.get(object_id)
        if type_name is None:
            raise ImportStateError(f"slug map: {object_id} is not a published object with a page")
        new_id = ids[object_id] if type_name == "VirtualBot" else object_id
        types[type_name][new_id] = {"current": slug, "previous": []}
    return {"types": types}


def discount_week(document: Any) -> tuple[str, dict[str, Any]]:
    week = document["week"]
    starts, ends = (
        date(week[f"{side}_year"], week[f"{side}_month"], week[f"{side}_day"]).isoformat() for side in ("start", "end")
    )
    return starts, {
        "ends": ends,
        "items": document["items"],
        "announced": None,
        "level_discount": document.get("level_discount"),
    }


def news_posts(folders: list[Path]) -> dict[str, Any]:
    """Every published version of every post, from any folder of saved posts. Of two copies of
    one version, the one from the folder named first is kept."""
    posts = {}
    for folder in folders:
        found = 0
        for file in sorted(folder.rglob("*.json")):
            document = load(file)
            post = document.get("data") if isinstance(document, dict) else None
            if isinstance(post, dict) and "content" in post:
                posts.setdefault(f"{post['id']}@{post['published_at']}", post)
                found += 1
        if not found:
            raise ImportStateError(f"no news posts in {folder}")
    return {"posts": dict(sorted(posts.items(), key=lambda item: [int(n) for n in item[0].split("@")]))}


def with_new_robot_ids(prediction: Any, ids: Mapping[str, str]) -> Any:
    for pool in ("bots", "titans"):
        for robot in prediction[pool]:
            robot["id"] = ids[robot["id"]]
            robot["ref"] = ROBOT_REF + robot["id"]
    if prediction.get("actuals"):
        prediction["actuals"] = {pool: [ids[i] for i in found] for pool, found in prediction["actuals"].items()}
    return prediction


def unique(pairs: list[tuple[str, Any]], what: str) -> dict[str, Any]:
    found = dict(pairs)
    if len(found) != len(pairs):
        raise ImportStateError(f"{what}: the same key twice")
    return found


def read_sources(data_dir: Path, visualizer_dir: Path, news_dirs: list[Path]) -> State:
    objects = {type_name: load(data_dir / f"current/Objects/{type_name}.json") for type_name in ROUTES}
    ids = robot_ids(objects["VirtualBot"])
    index_dir = data_dir / "index"
    public_dir = visualizer_dir / "src/frontend/public/data"
    weeks = [discount_week(load(f)) for f in sorted((visualizer_dir / "archive/discounts").glob("*.json"))]
    predictions = [load(f) for f in sorted((public_dir / "predictions_history").glob("prediction_*.json"))]
    accuracy = [(row["predicted_week"], row) for row in load(public_dir / "accuracy_history.json")]
    documents = {
        "build_codes": {"registry": load(index_dir / "build_codes.json")},
        "robot_releases": robot_releases(load(index_dir / "robot_release_dates.json"), ids),
        "patch_manifests": {"patches": load(index_dir / "patch_manifests.json")["patches"]},
        "slug_history": slug_history(load(index_dir / "slug_map.json"), objects, ids),
        "discount_weeks": {"weeks": unique(weeks, "discount weeks")},
        "news_posts": news_posts(news_dirs),
        "prediction_history": {
            "accuracy": unique(accuracy, "prediction accuracy"),
            "weeks": unique([(p["slug"], with_new_robot_ids(p, ids)) for p in predictions], "predictions"),
        },
    }
    return tables(documents)


def tables(documents: Mapping[str, Any]) -> State:
    return {name: table_from_json(name, json.dumps({"format": 1, **document})) for name, document in documents.items()}


def dangling(state: State) -> list[str]:
    """What points at something that is not there."""
    documents = {name: table.model_dump() for name, table in state.items()}
    articles = {int(key.split("@")[0]) for key in documents["news_posts"]["posts"]}
    modules = documents["build_codes"]["registry"]["modules"]
    found = []
    for robot_id, release in documents["robot_releases"]["robots"].items():
        if release["manifest_id"] and release["manifest_id"] not in documents["patch_manifests"]["patches"]:
            found.append(f"robot_releases {robot_id}: no patch manifest {release['manifest_id']}")
        found += [
            f"robot_releases {robot_id}: no news post {i}" for i in release["source_article_ids"] if i not in articles
        ]
    for week, discount in documents["discount_weeks"]["weeks"].items():
        found += [f"discount_weeks {week}: no released module {i}" for i in discount["items"] if i not in modules]
    return found


# --- merging --------------------------------------------------------------------------------


def three_way(base: Any, state: Any, source: Any, path: str, conflicts: list[str], prefer: str | None) -> Any:
    """One entry or field. MISSING where a side does not have it."""
    if source is MISSING or source in (state, base):
        return state
    # Before anything else is taken whole: an entry that only the source lacks must stay.
    if isinstance(state, dict) and isinstance(source, dict):
        base = base if isinstance(base, dict) else {}
        keys = dict.fromkeys([*state, *source])
        merged = {
            key: three_way(
                base.get(key, MISSING),
                state.get(key, MISSING),
                source.get(key, MISSING),
                f"{path}.{key}" if path else key,
                conflicts,
                prefer,
            )
            for key in keys
        }
        return {key: value for key, value in merged.items() if value is not MISSING}
    if state is base or state == base:
        return source
    if base is MISSING and state is None:
        return source
    if base is MISSING and source is None:
        return state
    if prefer is None:
        conflicts.append(f"{path}: state {_short(state)}, source {_short(source)}")
    return source if prefer == "source" else state


def _short(value: Any) -> str:
    text = "removed" if value is MISSING else json.dumps(value, ensure_ascii=False)
    return text if len(text) <= 80 else text[:77] + "..."


def _starts_with(longer: list[Any], shorter: list[Any]) -> bool:
    return longer[: len(shorter)] == shorter


def _extends(new: Any, old: Any) -> bool:
    """Whether every code of the old registry means the same in the new one."""
    return (
        (new["format"], new["root_socket"]) == (old["format"], old["root_socket"])
        and all(
            name in new["sockets"]
            and new["sockets"][name]["required"] == socket["required"]
            and _starts_with(new["sockets"][name]["candidates"], socket["candidates"])
            for name, socket in old["sockets"].items()
        )
        and all(
            name in new["modules"] and _starts_with(new["modules"][name]["sockets"], module["sockets"])
            for name, module in old["modules"].items()
        )
    )


def merge_build_codes(_base: Any, state: Any, source: Any, conflicts: list[str], _prefer: str | None) -> Any:
    if _extends(state["registry"], source["registry"]):
        return state
    if not _extends(source["registry"], state["registry"]):
        # Not a choice between the two: either one would change what the other's codes mean.
        conflicts.append("registry: both sides added entries, or changed one")
    return source


def merge_slug_history(base: Any, state: Any, source: Any, _conflicts: list[str], _prefer: str | None) -> Any:
    for type_name, records in source["types"].items():
        known = state["types"].setdefault(type_name, {})
        imported = {} if base is MISSING else base["types"].get(type_name, {})
        for object_id, record in records.items():
            ours, slug = known.setdefault(object_id, record), record["current"]
            if object_id in imported:
                is_news = slug != imported[object_id]["current"]
            else:
                is_news = slug not in ours["previous"]
            if is_news and slug != ours["current"]:
                previous = [old for old in (*ours["previous"], ours["current"]) if old != slug]
                known[object_id] = {"current": slug, "previous": previous}
    return state


def merge_news_posts(_base: Any, state: Any, source: Any, _conflicts: list[str], _prefer: str | None) -> Any:
    return {**state, "posts": {**state["posts"], **source["posts"]}}


def merge_entries(base: Any, state: Any, source: Any, conflicts: list[str], prefer: str | None) -> Any:
    return three_way(base, state, source, "", conflicts, prefer)


OWN_RULE: dict[str, Callable[[Any, Any, Any, list[str], str | None], Any]] = {
    "build_codes": merge_build_codes,
    "slug_history": merge_slug_history,
    "news_posts": merge_news_posts,
}


def merge(state: State, source: State, last_import: State | None, prefer: Mapping[str, str]) -> State:
    documents, conflicts = {}, []
    for name in STATE_TABLES:
        found: list[str] = []
        documents[name] = OWN_RULE.get(name, merge_entries)(
            last_import[name].model_dump() if last_import else MISSING,
            state[name].model_dump(),
            source[name].model_dump(),
            found,
            prefer.get(name),
        )
        conflicts += [f"  {name} {conflict}" for conflict in found]
    if conflicts:
        raise ImportStateError("\n".join(["changed on both sides:", *conflicts]))
    return tables(documents)


# --- the command ----------------------------------------------------------------------------


def entries(table: Any) -> dict[str, Any]:
    """A table's entries, for counting."""
    document = table.model_dump(exclude={"format"})
    if "registry" in document:
        document = {k: document["registry"][k] for k in ("sockets", "modules")}
    if "types" in document:
        document = document["types"]
    return {f"{group} {key}": value for group, found in document.items() for key, value in found.items()}


def report(before: State | None, after: State) -> str:
    lines = [f"{'table':<20}{'entries':>9}{'added':>9}{'changed':>9}"]
    for name, table in after.items():
        new, old = entries(table), entries(before[name]) if before else {}
        changed = sum(key in old and old[key] != value for key, value in new.items())
        lines.append(f"{name:<20}{len(new):>9}{len(new.keys() - old.keys()):>9}{changed:>9}")
    return "\n".join(lines)


def preference(text: str) -> tuple[str, str]:
    table, _, side = text.partition("=")
    if table not in STATE_TABLES.keys() - OWN_RULE.keys() or side not in ("source", "state"):
        raise argparse.ArgumentTypeError(f"expected <table>=source or <table>=state, got {text!r}")
    return table, side


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--visualizer", type=Path, required=True)
    parser.add_argument("--news", type=Path, required=True, action="append")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--state", type=Path)
    parser.add_argument("--last-import", type=Path)
    parser.add_argument("--prefer", type=preference, action="append", default=[], metavar="TABLE=SIDE")
    args = parser.parse_args(argv)
    if args.last_import and not args.state:
        parser.error("--last-import needs --state")
    try:
        source = read_sources(args.data, args.visualizer, args.news)
        before = read_snapshot(args.state) if args.state else None
        last_import = read_snapshot(args.last_import) if args.last_import else None
        after = merge(before, source, last_import, dict(args.prefer)) if before else source
        now = datetime.now(UTC)
        files = [write_snapshot(args.out, s, t, now) for s, t in (("import-source", source), ("import", after))]
    except (ImportStateError, StateError) as e:
        print(f"STOP: {e}\nNothing was written.", file=sys.stderr)
        return 1
    print(report(before, after))
    for line in dangling(after):
        print(f"note: {line}")
    for file in files:
        print(f"wrote {file} ({file.stat().st_size // 1024} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
