"""Builds a data release's database, and says what the gate has to know about it.

    python -m wrfdb_db_build --parsed <folder> --assets <assets.json> --state <snapshot> \\
        --release 2026-12-22.1 --manifest-id <Steam manifest id> --code-version <tag or commit> --out <folder>

It writes into the output folder:

    wrfdb-<release>.sqlite            the database
    state/<time>-<release>.tar.gz     the state for the next build
    report.json                       failed checks, notes, and what changed in the state

The exit code is 0 whenever the files were written, also with failed checks: read `failed` in
the report. It is 1 when no database could be made.
"""

import argparse
import sys
from datetime import UTC, datetime
from pathlib import Path

from wrfdb_common.database import DatabaseError
from wrfdb_common.state import StateError, read_snapshot
from wrfdb_models.release import DataRelease

from wrfdb_db_build.build import BuildError, Release, Report, build, load_assets

SHOWN = 10
"""Lines printed for each check; the report has all."""


def summary(report: Report) -> str:
    lines = [f"{sum(report.objects.values())} objects of {len(report.objects)} types"]
    for name, found in report.state_changes.items():
        if found.added or found.changed or found.removed:
            lines.append(f"state {name}: {found.added} added, {found.changed} changed, {found.removed} removed")
    for title, groups in (("note", report.notes), ("FAILED", report.failed)):
        for name, found in groups.items():
            lines.append(f"{title}: {name} ({len(found)})")
            lines += [f"    {line}" for line in found[:SHOWN]]
            if len(found) > SHOWN:
                lines.append(f"    ... and {len(found) - SHOWN} more")
    lines.append(f"BLOCKED by: {', '.join(report.failed)}" if report.failed else "every check passed")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="wrfdb_db_build", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--parsed", type=Path, required=True, help="what the Parser wrote, with ROBOT_IDS=chassis")
    parser.add_argument("--assets", type=Path, required=True, help="the assets.json that apps/textures wrote")
    parser.add_argument("--state", type=Path, required=True, help="the latest state snapshot")
    parser.add_argument("--release", type=DataRelease.parse, required=True, help="<game version>.<n>")
    parser.add_argument("--manifest-id", required=True, help="of the Steam build")
    parser.add_argument("--buildid", help="of the Steam build")
    parser.add_argument("--patch-utc", help="when the Steam build came out, as 2026-12-22T14:59:36Z")
    parser.add_argument("--code-version", required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    release = Release(
        id=args.release,
        manifest_id=args.manifest_id,
        code_version=args.code_version,
        buildid=args.buildid,
        patch_released_at_utc=args.patch_utc,
    )
    try:
        report = build(
            args.parsed, load_assets(args.assets), read_snapshot(args.state), release, args.out, datetime.now(UTC)
        )
    except (BuildError, StateError, DatabaseError) as e:
        print(f"STOP: {e}\nNo database was made.", file=sys.stderr)
        return 1
    print(summary(report))
    print(f"wrote {args.out / report.database}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
