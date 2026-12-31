"""Builds one data release from the Parser's output and a state snapshot.

Two kinds of trouble (ADR-0014):

* `BuildError`: no sound database can be made, and nothing is written.
* A failed check: the database is written, and the report says what is wrong. The gate decides
  from the report, so that it can let a named check through without building again (G-0014-7).
"""

import json
import sqlite3
from collections import Counter
from collections.abc import Iterable
from contextlib import closing
from dataclasses import asdict, dataclass, field
from datetime import datetime
from importlib.resources import files
from pathlib import Path
from typing import Any

from pydantic import ValidationError
from wrfdb_build_codes import BuildCodec, BuildCodeError
from wrfdb_common.abbreviations import unused_abbreviations
from wrfdb_common.database import MIN_SQLITE_VERSION, SCHEMA_VERSION, check_sqlite, open_database
from wrfdb_common.slugs import Objects, build_slugs
from wrfdb_common.state import Changes, State, changes, write_snapshot
from wrfdb_models import MODELS, problems
from wrfdb_models.assets import AssetList
from wrfdb_models.release import DataRelease
from wrfdb_models.routes import ROUTES
from wrfdb_models.state import (
    BuildCodeRegistry,
    BuildCodes,
    Canaries,
    DiscountWeeks,
    PatchManifest,
    PatchManifests,
    PredictionHistory,
    RobotReleases,
    SlugHistory,
)

from wrfdb_db_build import build_codes, images, names, predictions, refs, releases, shoulders, slug_history, texts
from wrfdb_db_build.slug_history import SlugsByType
from wrfdb_db_build.texts import Localizations


class BuildError(Exception):
    pass


@dataclass(frozen=True)
class Release:
    """What the database is a release of."""

    id: DataRelease
    manifest_id: str
    """The Steam build's."""
    code_version: str
    buildid: str | None = None
    patch_released_at_utc: str | None = None


@dataclass
class Report:
    release: str
    database: str = ""
    """File name, as is the state's."""
    state: str = ""
    failed: dict[str, list[str]] = field(default_factory=dict)
    """Check to what is wrong. Any of them blocks the release, unless the maintainer accepts it."""
    notes: dict[str, list[str]] = field(default_factory=dict)
    """Worth reading, but not blocking."""
    objects: dict[str, int] = field(default_factory=dict)
    """Type to how many there are."""
    state_changes: dict[str, Changes] = field(default_factory=dict)

    def fail(self, check: str, found: Iterable[str]) -> None:
        self._add(self.failed, check, found)

    def note(self, subject: str, found: Iterable[str]) -> None:
        self._add(self.notes, subject, found)

    @staticmethod
    def _add(to: dict[str, list[str]], name: str, found: Iterable[str]) -> None:
        if lines := list(found):
            to.setdefault(name, []).extend(lines)

    def to_json(self) -> str:
        return json.dumps(asdict(self), indent=2, ensure_ascii=False) + "\n"


def _load(file: Path) -> Any:
    try:
        return json.loads(file.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise BuildError(f"{file}: {e}") from e


def load_parsed(parsed_dir: Path) -> tuple[dict[str, dict[str, Any]], dict[str, Any]]:
    """The Parser's objects by type, and its strings by language."""
    objects = {f.stem: _load(f) for f in sorted((parsed_dir / "Objects").glob("*.json"))}
    localizations = {f.stem: _load(f) for f in sorted((parsed_dir / "Localization").glob("*.json"))}
    lacking = [f"Objects/{t}.json" for t in (*ROUTES, "ModuleType", "ModuleSocketType") if t not in objects]
    if "en" not in localizations:
        lacking.append("Localization/en.json")
    if lacking:
        raise BuildError(f"{parsed_dir} has no {', '.join(lacking)}")
    return objects, localizations


def load_assets(file: Path) -> AssetList:
    """The list that `apps/textures` wrote."""
    try:
        return AssetList.model_validate_json(file.read_bytes())
    except (OSError, ValidationError) as e:
        raise BuildError(f"{file}: {e}") from e


def _shared_ids(objects: Objects) -> list[str]:
    """An id is an object's key whatever its type, so two types cannot share one (G-0010-2)."""
    types: dict[str, str] = {}
    found = []
    for type_name, of_type in objects.items():
        for object_id in of_type:
            if object_id in types:
                found.append(f"the id {object_id} is used by both {types[object_id]} and {type_name}")
            types[object_id] = type_name
    return found


@dataclass
class _Content:
    """What goes into the database, beside the state."""

    objects: Objects
    localizations: Localizations
    assets: AssetList
    refs: list[refs.Reference]
    slugs: SlugsByType
    prediction: dict[str, Any] | None


def build(parsed_dir: Path, assets: AssetList, state: State, release: Release, out_dir: Path, now: datetime) -> Report:
    """Writes the database, the new state snapshot and `report.json` into `out_dir`."""
    check_sqlite()
    report = Report(str(release.id))
    objects, localizations = load_parsed(parsed_dir)
    content, new_state = _derive(objects, localizations, assets, state, release, now, report)
    report.objects = {type_name: len(found) for type_name, found in objects.items()}
    report.state_changes = changes(state, new_state)

    out_dir.mkdir(parents=True, exist_ok=True)
    database = out_dir / release.id.file_name
    unfinished = database.with_name(database.name + ".partial")
    unfinished.unlink(missing_ok=True)
    try:
        _write(unfinished, content, new_state, release, now)
        _check_file(unfinished, new_state, report)
        unfinished.replace(database)
    finally:
        unfinished.unlink(missing_ok=True)
    report.database = database.name
    report.state = write_snapshot(out_dir / "state", str(release.id), new_state, now).name
    (out_dir / "report.json").write_text(report.to_json(), encoding="utf-8")
    return report


def _derive(
    objects: Objects,
    localizations: Localizations,
    assets: AssetList,
    state: State,
    release: Release,
    now: datetime,
    report: Report,
) -> tuple[_Content, State]:
    if shared := _shared_ids(objects):
        raise BuildError("\n".join(shared))
    if old_ids := [i for i in objects["VirtualBot"] if not i.startswith("VB_")]:
        raise BuildError(f"robots with ids made of their names ({old_ids[0]}, ...): parse with ROBOT_IDS=chassis")
    try:
        references = [
            ref for of_type in objects.values() for i, obj in of_type.items() for ref in refs.find_refs(i, obj)
        ]
    except ValueError as e:
        raise BuildError(str(e)) from e
    slugs = build_slugs(objects)
    old_codes = _table(state, "build_codes", BuildCodes)
    registry, broken = build_codes.update_registry(objects, old_codes.registry.model_dump())
    if errors := [
        *(f"{t}: {' and '.join(ids)} have the same slug, {slug}" for t, slug, ids in slugs.collisions),
        *(f"build codes: {line}" for line in broken),
    ]:
        raise BuildError("\n".join(errors))

    old_slugs = _table(state, "slug_history", SlugHistory)
    history = slug_history.update_history(old_slugs, slugs.by_type)
    build = PatchManifest(
        version=release.id.game_version, buildid=release.buildid, patch_released_at_utc=release.patch_released_at_utc
    )
    manifests, manifest_notes = releases.record_build(
        _table(state, "patch_manifests", PatchManifests), release.manifest_id, build
    )
    robots, robot_notes = releases.record_robots(
        _table(state, "robot_releases", RobotReleases),
        dict(objects["VirtualBot"]),
        release.id.game_version,
        release.manifest_id,
    )
    prediction, predicted = predictions.predict(
        objects,
        slugs.by_type["VirtualBot"],
        _table(state, "discount_weeks", DiscountWeeks).weeks,
        robots.robots,
        _table(state, "prediction_history", PredictionHistory),
        now,
    )

    report.fail("models", (f"{t}: the Parser wrote no Objects/{t}.json" for t in MODELS if t not in objects))
    report.fail("models", (line for t, found in objects.items() for line in problems(t, found)))
    report.fail("references", refs.dangling(references, objects))
    text_check = texts.check_texts(objects, localizations)
    report.fail("texts", text_check.missing)
    report.note("texts not in English, in fields nobody reads", text_check.missing_elsewhere)
    report.note("not translated", (f"{lang}: {n} texts" for lang, n in text_check.untranslated.most_common()))
    image_check = images.check_images(objects, assets.textures)
    report.fail("images", image_check.missing)
    report.note("images of the engine, which are not exported", image_check.of_the_engine)
    report.fail("slugs", slug_history.slug_problems(slugs.by_type, history))
    report.note("no slug", (f"{t} {object_id}: {reason}" for t, object_id, reason in slugs.missing))
    report.note("new addresses", slug_history.renamed(old_slugs, slugs.by_type))
    report.note("robots", robot_notes)
    report.note("patch manifests", manifest_notes)
    shared = names.nicknames(objects).conflicts
    report.note("nicknames nobody got", (f"{name}: {', '.join(ids)}" for name, ids in shared))

    new_state = {
        **state,
        "build_codes": BuildCodes(registry=BuildCodeRegistry(**registry)),
        "slug_history": history,
        "patch_manifests": manifests,
        "robot_releases": robots,
        "prediction_history": predicted,
    }
    return _Content(objects, localizations, assets, references, slugs.by_type, prediction), new_state


def _table[T](state: State, name: str, model: type[T]) -> T:
    table = state[name]
    assert isinstance(table, model)
    return table


# --- writing --------------------------------------------------------------------------------


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _write(file: Path, content: _Content, state: State, release: Release, now: datetime) -> None:
    with closing(sqlite3.connect(file)) as db:
        # A build that stops halfway is thrown away, so it needs no journal.
        db.execute("PRAGMA journal_mode = OFF")
        db.execute("PRAGMA synchronous = OFF")
        db.executescript(files("wrfdb_db_build").joinpath("schema.sql").read_text(encoding="utf-8"))
        _write_content(db, content)
        _write_state(db, content, state)
        meta = {
            "schema_version": str(SCHEMA_VERSION),
            "release": str(release.id),
            "game_version": release.id.game_version,
            "manifest_id": release.manifest_id,
            "code_version": release.code_version,
            "built_at": now.isoformat(),
            "min_sqlite_version": MIN_SQLITE_VERSION,
        }
        db.executemany("INSERT INTO meta VALUES (?, ?)", meta.items())
        db.execute("INSERT INTO search (search) VALUES ('optimize')")
        db.execute("INSERT INTO meta VALUES ('complete', '1')")  # always the last (G-0010-8)
        db.commit()


def _write_content(db: sqlite3.Connection, content: _Content) -> None:
    slug_of = {object_id: slug for found in content.slugs.values() for object_id, slug in found.items()}
    db.executemany(
        "INSERT INTO objects (id, type, slug, data) VALUES (?, ?, ?, ?)",
        (
            (object_id, type_name, slug_of.get(object_id), _json(obj))
            for type_name, found in content.objects.items()
            for object_id, obj in found.items()
        ),
    )
    db.executemany(
        "INSERT INTO refs (source, path, target_type, target) VALUES (?, ?, ?, ?)",
        ((r.source, r.path, r.target_type, r.target) for r in content.refs),
    )
    db.executemany(
        "INSERT INTO localizations (namespace, key, lang, text) VALUES (?, ?, ?, ?)",
        (
            (namespace, key, lang, text)
            for lang, tables in content.localizations.items()
            for namespace, found in tables.items()
            for key, text in found.items()
        ),
    )
    db.executemany(
        "INSERT INTO search (name, kind, lang, object_id) VALUES (?, ?, ?, ?)",
        _search_rows(content),
    )
    db.executemany(
        "INSERT INTO shoulder_profiles VALUES (?, ?, ?, ?, ?)",
        (
            (s.module_id, s.weight_drain, s.light_slots, s.heavy_slots, _json(s.levels))
            for s in shoulders.shoulder_profiles(content.objects["Module"])
        ),
    )
    db.executemany(
        "INSERT INTO textures VALUES (?, ?, ?, ?, ?, ?)",
        (
            (path, t.width, t.height, t.hash, 128 in t.copies, 512 in t.copies)
            for path, t in content.assets.textures.items()
        ),
    )
    db.executemany("INSERT INTO files VALUES (?, ?)", content.assets.files.items())
    if content.prediction is not None:
        db.execute(
            "INSERT INTO predictions (week, graded, data) VALUES (?, 0, ?)",
            (content.prediction["predictedWeek"]["slug"], _json(content.prediction)),
        )


def _search_rows(content: _Content) -> Iterable[tuple[str, str, str, str]]:
    """Every published object's names, in the order the first is the one to show."""
    aliases, nicknames = names.aliases(content.objects), names.nicknames(content.objects).by_id
    for type_name, slugs in content.slugs.items():
        for object_id in slugs:
            obj = content.objects[type_name][object_id]
            for lang, name in names.names_by_language(type_name, obj, content.localizations).items():
                yield name, "name", lang, object_id
            for alias in aliases.get(object_id, []):
                yield alias, "alias", "en", object_id
            if object_id in nicknames:
                yield nicknames[object_id], "nickname", "en", object_id


def _write_state(db: sqlite3.Connection, content: _Content, state: State) -> None:
    documents = {name: table.model_dump() for name, table in state.items()}
    db.execute("INSERT INTO build_code_registry VALUES (?)", (_json(documents["build_codes"]["registry"]),))
    db.executemany(
        "INSERT INTO patch_manifests VALUES (:id, :version, :buildid, :patch_released_at_utc)",
        ({"id": i, **p} for i, p in documents["patch_manifests"]["patches"].items()),
    )
    db.executemany(
        "INSERT INTO robot_releases VALUES (:id, :name, :release_date, :manifest_id, :pre_launch, :release_context,"
        " :source_article_ids, :notes)",
        (
            {"id": i, **r, "source_article_ids": _json(r["source_article_ids"])}
            for i, r in documents["robot_releases"]["robots"].items()
        ),
    )
    db.executemany(
        "INSERT INTO previous_slugs VALUES (?, ?)",
        (
            (object_id, slug)
            for type_name, records in documents["slug_history"]["types"].items()
            for object_id, record in records.items()
            # A redirect needs a page to lead to.
            if object_id in content.slugs.get(type_name, {})
            for slug in record["previous"]
        ),
    )
    for week, discount in documents["discount_weeks"]["weeks"].items():
        level = discount["level_discount"] or {}
        announced = None if discount["announced"] is None else _json(discount["announced"])
        db.execute(
            "INSERT INTO discount_weeks VALUES (?, ?, ?, ?, ?)",
            (week, discount["ends"], announced, level.get("start"), level.get("end")),
        )
        db.executemany(
            "INSERT INTO discount_items VALUES (?, ?)", ((week, item) for item in dict.fromkeys(discount["items"]))
        )
    history = documents["prediction_history"]
    db.executemany(
        "INSERT INTO predictions VALUES (?, 1, ?)", ((week, _json(record)) for week, record in history["weeks"].items())
    )
    db.executemany(
        "INSERT INTO prediction_accuracy VALUES (?, ?)", ((week, _json(r)) for week, r in history["accuracy"].items())
    )


# --- checking what was written --------------------------------------------------------------


def _check_file(file: Path, state: State, report: Report) -> None:
    """Opens the database as its readers will."""
    with closing(open_database(file)) as db:
        report.fail("database", (line for (line,) in db.execute("PRAGMA integrity_check") if line != "ok"))
        broken = Counter((table, target) for table, _, target, _ in db.execute("PRAGMA foreign_key_check"))
        report.fail("database", (f"{table}: {n} rows of nothing in {target}" for (table, target), n in broken.items()))
        report.note(
            "abbreviations of nothing",
            unused_abbreviations(
                n for (n,) in db.execute("SELECT name FROM search WHERE kind = 'name' AND lang = 'en'")
            ),
        )
        _check_canaries(db, _table(state, "canaries", Canaries), report)


def _check_canaries(db: sqlite3.Connection, canaries: Canaries, report: Report) -> None:
    def is_there(object_id: str) -> bool:
        if db.execute("SELECT 1 FROM objects WHERE id = ?", (object_id,)).fetchone():
            return True
        report.note("canaries", [f"{object_id} is no longer in the game: choose another"])
        return False

    for text, object_id in canaries.searches.items():
        phrase = '"' + text.replace('"', '""') + '"'
        found = {i for (i,) in db.execute("SELECT object_id FROM search WHERE search MATCH ?", (phrase,))}
        if is_there(object_id) and object_id not in found:
            report.fail("canaries", [f"a search for {text!r} does not find {object_id}"])

    codec = BuildCodec(json.loads(db.execute("SELECT data FROM build_code_registry").fetchone()[0]))
    for code, chassis_id in canaries.build_codes.items():
        if not is_there(chassis_id):
            continue
        try:
            given = codec.decode(code)["chassis"]
        except BuildCodeError as e:
            report.fail("canaries", [str(e)])
        else:
            if given != chassis_id:
                report.fail("canaries", [f"build code {code} gives {given}, not {chassis_id}"])
