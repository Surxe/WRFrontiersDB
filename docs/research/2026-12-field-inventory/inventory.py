"""Merge the traces of a run into the list of fields each consumer reads.

    python3 inventory.py <trace dir> <WRFrontiersDB-Data>/current/Objects <out dir>

Writes fields.json (one entry per field, for packages/models), fields.md (the same as
tables) and never-present.json (reads of fields that no object has).
"""

import collections
import json
import re
import sys
from pathlib import Path

LOC = ("Key", "TableNamespace", "en", "InvariantString")
CURVE = "EditorCurveData"
# Containers with changing keys (tier 2): one entry for the map, naming the keys that are read.
MAPS = {
    "Module": (
        "module_scalars.default_scalars",
        "module_scalars.levels.constants",
        "module_scalars.levels.variables[]",
        "abilities_scalars[].levels.variables[]",
    ),
    "CharacterModule": ("module_scaler.default_scalars",),
    "ModuleStatsTable": ("stats_refs",),
}
# Not readers: a copy of the whole object for the browser console, and the loader's own copy.
IGNORED_FILES = {"src/components/ObjectPageScripts.astro", "src/utils/parse_object.ts"}
SITE_ONLY = {"parseObjectClass", "slug"}  # set by the Site itself


def consumer(source: str, file: str) -> str:
    if source in ("bot", "dv", "data"):
        return {"bot": "bot", "dv": "dv-backend", "data": "data-tools"}[source]
    if source == "browser" or (source == "vitest" and file.startswith("src/scripts/")):
        return "site-browser"
    return "site-pages"


def read_traces(trace_dir: Path):
    """(type, path) -> kind -> consumer -> files."""
    reads = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.defaultdict(set)))
    for f in sorted(trace_dir.glob("*.tsv")):
        source = f.name.split("-")[0]
        for line in f.read_text().splitlines():
            type_, path, kind, file = line.split("\t")
            if file in IGNORED_FILES or not path or path in SITE_ONLY:
                continue
            if source in ("build", "vitest", "browser") and not file.startswith(("src/", "public/")):
                continue
            reads[type_, path][kind][consumer(source, file)].add(file)
    return reads


def fold(type_: str, path: str) -> tuple[str, str, str]:
    """The field a path belongs to, its shape, and the map key read (if in a map)."""
    if CURVE in path:
        return path.split("." + CURVE)[0], "curve", ""
    head, _, last = path.rpartition(".")
    if last in LOC and head:
        return head, "text", ""
    for m in MAPS.get(type_, ()):
        if path.startswith(m + "."):
            return m + ".{key}", "map", path[len(m) + 1 :]
    return path, "", ""


def values_at(obj, parts):
    """(present, value) for a path in one object; one per list element on the way.
    Nothing where a parent is absent: optional_parents() says which can be."""
    if not parts:
        yield True, obj
        return
    part, rest = parts[0], parts[1:]
    if part == "[]":
        for v in obj if isinstance(obj, list) else ():
            yield from values_at(v, rest)
    elif part == "{key}":
        for v in obj.values() if isinstance(obj, dict) else ():
            yield from values_at(v, rest)
    elif isinstance(obj, dict):
        if part in obj:
            yield from values_at(obj[part], rest)
        elif not rest:
            yield False, None


def split(name: str) -> list[str]:
    return [p for p in re.split(r"\.|(\[\])", name) if p]


def optional_parents(objs, name: str) -> list[str]:
    """The containers on the way to a field that some objects do not have."""
    parts, out = split(name), []
    for i in range(1, len(parts)):
        if parts[i - 1] in ("[]", "{key}"):
            continue
        found = [here for o in objs.values() for here, _ in values_at(o, parts[:i])]
        if not all(found):
            path = ".".join(parts[:i]).replace(".[]", "[]")
            out.append(f"{path} ({sum(found)} of {len(found)})")
    return out


def json_type(v) -> str:
    return {bool: "bool", int: "int", float: "float", str: "str", dict: "object", list: "list", type(None): "null"}[
        type(v)
    ]


def write_lines(file: Path, entries: list[dict]) -> None:
    """JSON with one entry per line, so a later run is easy to compare."""
    file.write_text("[\n" + ",\n".join(json.dumps(e) for e in entries) + "\n]\n")


def main(trace_dir: str, objects_dir: str, out_dir: str) -> None:
    reads = read_traces(Path(trace_dir))
    fields: dict = {}
    for (type_, path), kinds in reads.items():
        name, shape, key = fold(type_, path)
        entry = fields.setdefault((type_, name), {"shape": shape, "keys": set(), "present": False, "by": {}})
        entry["shape"] = entry["shape"] or shape or ("map" if name in MAPS.get(type_, ()) else "")
        for kind, by in kinds.items():
            if kind == "bulk":
                continue
            entry["present"] |= kind != "read-absent"
            if key and kind == "read":
                entry["keys"].add(key)
            for c, files in by.items():
                entry["by"].setdefault(c, set()).update(files)
    fields = {k: v for k, v in fields.items() if v["by"]}
    # A container is implied by what is read inside it.
    names = collections.defaultdict(set)
    for t, n in fields:
        names[t].add(n)
    fields = {
        (t, n): v
        for (t, n), v in fields.items()
        if v["shape"] in ("text", "curve") or not any(o.startswith((n + ".", n + "[]")) for o in names[t])
    }

    out = []
    data = {}
    for (t, n), v in sorted(fields.items()):
        objs = data.setdefault(t, json.loads((Path(objects_dir) / f"{t}.json").read_text()))
        found = [x for o in objs.values() for x in values_at(o, split(n))]
        present = [value for here, value in found if here]
        out.append(
            {
                "type": t,
                "field": n,
                "shape": v["shape"] or None,
                "json_types": sorted({json_type(x) for x in present}),
                "present": len(present),
                "of": len(found),
                "optional_parents": optional_parents(objs, n) or None,
                "keys_read": sorted(v["keys"]) or None,
                "read_by": {c: sorted(f) for c, f in sorted(v["by"].items())},
            }
        )
    never = [e for e in out if not e["present"]]
    out = [e for e in out if e["present"]]
    write_lines(Path(out_dir, "fields.json"), out)
    write_lines(Path(out_dir, "never-present.json"), never)
    lines = ["# Fields read, by type", "", "Generated by `inventory.py`; the reading files are in `fields.json`."]
    for t in sorted({e["type"] for e in out}):
        lines += ["", f"## {t} ({len(data[t])})", "", "| Field | Type | Present | Read by |", "| --- | --- | --- | --- |"]
        for e in (e for e in out if e["type"] == t):
            kind = e["shape"] or "/".join(e["json_types"])
            here = "all" if e["present"] == e["of"] else f"{e['present']} of {e['of']}"
            if e["optional_parents"]:
                here += "; in " + ", ".join(f"`{p.split(' (')[0]}` ({p.split(' (')[1]}" for p in e["optional_parents"])
            lines.append(f"| `{e['field']}` | {kind} | {here} | {', '.join(e['read_by'])} |")
    Path(out_dir, "fields.md").write_text("\n".join(lines) + "\n")
    print(f"{len(out)} fields of {len({e['type'] for e in out})} types; {len(never)} reads of a field no object has")


if __name__ == "__main__":
    main(*sys.argv[1:])
