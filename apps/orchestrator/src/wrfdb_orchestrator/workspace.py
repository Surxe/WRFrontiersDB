"""Runs the pipeline's stages with DVC, in a workspace on the data volume (ADR-0016, ADR-0026).

    python -m wrfdb_orchestrator.workspace release --root <WRF_ROOT> --profile production --game-version 2026-12-22 \\
        --manifest-id <id> --buildid <id> --patch-utc 2026-12-22T14:59:36Z \\
        --code-version <tag or commit> [--force <stage>] [--accept <check>]
    python -m wrfdb_orchestrator.workspace run <the same> [--until <stage>]
    python -m wrfdb_orchestrator.workspace gate --root <WRF_ROOT> --profile production [--accept <check>]
    python -m wrfdb_orchestrator.workspace store-state --root <WRF_ROOT> --profile production
    python -m wrfdb_orchestrator.workspace promote --root <WRF_ROOT> --profile production
    python -m wrfdb_orchestrator.workspace clean --root <WRF_ROOT>

The profile is the environment. Every command that takes one stops at once when a destination in its
settings, deploy/<profile>/settings.env, is not its own (ADR-0008, G-0008-10).

`release` is `run`, `gate`, `store-state` and `promote`, and reports the outcome by email, whatever it
is (ADR-0024). The Site is not part of it yet: it is neither built before `store-state` nor deployed.

The stages are in dvc.yaml at the repository's root. `run` needs an environment with every app
in it (`uv sync --all-packages --all-extras`). It starts from production's latest state snapshot
and chooses the next release id. `gate` uploads the run's assets, checks its database (ADR-0014), and
stores the database if nothing blocks it. `store-state` stores the snapshot the run made, which needs
a passed gate and commits the release. `promote` makes a committed release the live one, if it is not
yet (`promotion.py`); `release` and `run` do that first. The exit code is 1 when a stage or a command
failed, or the gate blocked.
"""

from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager, nullcontext
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta
from pathlib import Path

import yaml
from loguru import logger
from pydantic import ValidationError
from wrfdb_common.database import DatabaseError
from wrfdb_common.profiles import Profile, ProfileError, load_profile
from wrfdb_common.redaction import add_secret, redact
from wrfdb_common.state import StateError, read_snapshot
from wrfdb_common.storage import StorageError
from wrfdb_models.release import ENVIRONMENTS, DataRelease, Environment

from wrfdb_orchestrator import parse_warnings
from wrfdb_orchestrator.gate import Candidate, GateError, Result, require_passed, run_gate, store_candidate
from wrfdb_orchestrator.logging_stream import RunLogger
from wrfdb_orchestrator.paths import APPS_DIR
from wrfdb_orchestrator.promotion import PromotionError, Record, live, pending, production_release, promote
from wrfdb_orchestrator.release_state import fetch_latest, next_release, open_assets, open_stores, store_snapshot
from wrfdb_orchestrator.release_report import RAN, ReleaseReport, StageOutput, deliver, load_email_settings

CODE_DIR = APPS_DIR.parent

KEPT_RELEASES = 2

KEPT_LOGS = timedelta(days=90)  # ADR-0007, G-0007-8

COMMAND = "python -m wrfdb_orchestrator.workspace"

# What stops a command with a message. Anything else is a bug, and shows its traceback.
STOPS = (DatabaseError, GateError, ProfileError, PromotionError, StateError, StorageError, ValidationError)

SHOWN = 10
"""Lines logged for each check; gate.json has all."""

# The stages' options can also be set by environment variables, which DVC does not see. So a
# stage gets only these: where to find programs, the GPU and Docker, and the secrets it needs.
PASSED_ON = (
    "DOCKER_HOST",
    "HOME",
    "LANG",
    "LOGNAME",
    "PATH",
    "STEAM_PASSWORD",
    "STEAM_USERNAME",
    "TZ",
    "USER",
    "XDG_RUNTIME_DIR",
)


@dataclass(frozen=True)
class RunInputs:
    """What differs from run to run: `run` in params.yaml, next to the code's own place."""

    manifest_id: str
    buildid: str
    patch_utc: str
    release: str
    code_version: str


class Workspaces:
    """The workspaces under a WRF_ROOT, and the cache and the lock they share."""

    def __init__(self, root: Path) -> None:
        self.root = root.resolve()
        self.work_dir = self.root / "work"
        self.cache_dir = self.root / "dvc-cache"
        self.lock_file = self.root / "pipeline.lock"
        self.state_copies_dir = self.root / "state-copies"
        self.ops_dir = self.root / "ops"
        self.logs_dir = self.ops_dir / "logs"
        self.parse_logs_dir = self.ops_dir / "parse-logs"

    def workspace_dir(self, name: str) -> Path:
        return self.work_dir / name

    def promoted_dir(self, name: str) -> Path:
        """What services read: see `promotion.py`."""
        return self.root / "promoted" / name

    def record(self, environment: Environment) -> Record:
        return Record(self.ops_dir, environment)

    @contextmanager
    def locked(self) -> Iterator[None]:
        """Holds the machine's one pipeline lock, after waiting for it (ADR-0008, decision 7)."""
        self.root.mkdir(parents=True, exist_ok=True)
        with open(self.lock_file, "a") as lock:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                logger.info(f"Another pipeline run holds {self.lock_file}; waiting for it")
                fcntl.flock(lock, fcntl.LOCK_EX)
            yield

    def prepare(self, name: str, inputs: RunInputs, state_file: Path, code_dir: Path = CODE_DIR) -> Path:
        """Makes the workspace if there is none, and gives it this code's stages and the run's inputs."""
        _remove_python_caches(code_dir)
        workspace_dir = self.workspace_dir(name)
        (workspace_dir / ".dvc").mkdir(parents=True, exist_ok=True)
        for file in (".dvc/config", "dvc.yaml"):
            shutil.copyfile(code_dir / file, workspace_dir / file)
        params = yaml.safe_load((code_dir / "params.yaml").read_text())
        run = {"code_dir": str(code_dir), "python": sys.executable, **asdict(inputs)}
        if set(run) != set(params["run"]):
            raise ValueError(f"params.yaml has run: {sorted(params['run'])}, expected {sorted(run)}")
        params["run"] = run
        (workspace_dir / "params.yaml").write_text(yaml.safe_dump(params, sort_keys=False))
        shutil.copyfile(state_file, workspace_dir / "state.tar.gz")
        return workspace_dir

    def reproduce(
        self,
        name: str,
        *,
        force: str | None = None,
        until: str | None = None,
        output: Callable[[str], None] | None = None,
    ) -> bool:
        """Runs the stages whose inputs changed, `force` in any case. False when one failed.
        `output` takes each line that DVC and the stages write, in place of the console."""
        if force and self._dvc(name, "repro", "--single-item", "--force", force, output=output) != 0:
            return False
        return self._dvc(name, "repro", *([until] if until else []), output=output) == 0

    def candidate(self, name: str) -> Candidate:
        """What the workspace's last run made, if that run was finished."""
        workspace_dir = self.workspace_dir(name)
        report_file = workspace_dir / "database" / "report.json"
        if not report_file.is_file():
            raise StateError(f"{workspace_dir} has no finished database")
        run = yaml.safe_load((workspace_dir / "params.yaml").read_text())["run"]
        report = json.loads(report_file.read_text())
        _remove_python_caches(Path(run["code_dir"]))
        # A failed run can leave the database of the one before.
        if report["release"] != run["release"] or self._dvc(name, "status", "--quiet", "--with-deps", "database") != 0:
            raise StateError(f"the database in {workspace_dir} is not of its last run, {run['release']}: run it again")
        return Candidate(
            release=DataRelease.parse(report["release"]),
            database=report_file.parent / report["database"],
            snapshot=report_file.parent / "state" / report["state"],
            started_from=workspace_dir / "state.tar.gz",
            lock_file=workspace_dir / "dvc.lock",
            result_file=workspace_dir / "gate.json",
            report=report,
        )

    def record_release(self, name: str, release: str) -> None:
        """Keeps what made a published release, so that `clean` leaves its outputs in the cache."""
        record_dir = self.work_dir / f"release-{release}"
        (record_dir / ".dvc").mkdir(parents=True, exist_ok=True)
        for file in (".dvc/config", "dvc.yaml", "params.yaml", "dvc.lock"):
            shutil.copyfile(self.workspace_dir(name) / file, record_dir / file)

    def clean(self) -> None:
        """Removes from the cache what no workspace and none of the last releases uses."""
        records = sorted(self.work_dir.glob("release-*"), key=_release_order)
        for record_dir in records[:-KEPT_RELEASES]:
            shutil.rmtree(record_dir)
        projects = [self.workspace_dir(name) for name in ENVIRONMENTS] + records[-KEPT_RELEASES:]
        projects = [project for project in projects if (project / "dvc.lock").is_file()]
        if not projects:
            return
        first, *others = projects
        arguments = ["--projects", *map(str, others)] if others else []
        if self._dvc(first.name, "gc", "--workspace", "--force", *arguments) != 0:
            raise RuntimeError("dvc gc failed")
        self._drop_dead_run_records()

    def _drop_dead_run_records(self) -> None:
        """`dvc gc` leaves the run cache alone: drop its records whose outputs are gone."""
        for record in list((self.cache_dir / "runs").glob("*/*/*")):
            outs = yaml.safe_load(record.read_text()).get("outs", [])
            if not all(self._cached_file(out["md5"]).is_file() for out in outs):
                record.unlink()
                if not any(record.parent.iterdir()):
                    record.parent.rmdir()  # DVC fails on a folder without records

    def _cached_file(self, md5: str) -> Path:
        return self.cache_dir / "files" / "md5" / md5[:2] / md5[2:]

    def drop_old_logs(self, name: str) -> None:
        oldest = f"{datetime.now() - KEPT_LOGS:%Y-%m-%d_%H%M%S}"
        for run_dir in (self.logs_dir / name).glob("*"):
            if re.fullmatch(r"\d{4}-\d\d-\d\d_\d{6}", run_dir.name) and run_dir.name < oldest:
                shutil.rmtree(run_dir)
        in_use = {self._parse_key(environment) for environment in ENVIRONMENTS}
        for log in self.parse_logs_dir.glob("*/*/parse.log"):
            if log.parent.name < oldest and log.parent.parent.name not in in_use:
                shutil.rmtree(log.parent.parent)

    def _parse_key(self, name: str) -> str | None:
        """Names the workspace's last finished parse: the same wherever its output is reused."""
        lock_file = self.workspace_dir(name) / "dvc.lock"
        if not lock_file.is_file():
            return None
        stage = yaml.safe_load(lock_file.read_text())["stages"].get("parse")
        return stage and hashlib.sha256(json.dumps(stage, sort_keys=True).encode()).hexdigest()[:16]

    def keep_parse_log(self, name: str, log: Path) -> None:
        """Production mostly reuses what staging parsed, and then has no log of its own."""
        key_dir = self.parse_logs_dir / str(self._parse_key(name))
        shutil.rmtree(key_dir, ignore_errors=True)
        kept = key_dir / log.parent.name / "parse.log"  # by the run's time, which the report shows
        kept.parent.mkdir(parents=True)
        shutil.copyfile(log, kept)

    def parse_log(self, name: str) -> Path | None:
        """The log of the workspace's last finished parse, whichever environment ran it."""
        return next(self.parse_logs_dir.glob(f"{self._parse_key(name)}/*/parse.log"), None)

    def _dvc(self, name: str, *arguments: str, output: Callable[[str], None] | None = None) -> int:
        command = [sys.executable, "-m", "dvc", *arguments]
        workspace_dir, env = self.workspace_dir(name), self._environment(os.environ)
        if output is None:
            return subprocess.run(command, cwd=workspace_dir, env=env).returncode
        with subprocess.Popen(
            command,
            cwd=workspace_dir,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            encoding="utf-8",
            errors="replace",
        ) as process:
            assert process.stdout is not None
            for line in process.stdout:
                output(line)
        return process.returncode

    def _environment(self, environ: Mapping[str, str]) -> dict[str, str]:
        return {name: environ[name] for name in PASSED_ON if name in environ} | {
            "PYTHONUNBUFFERED": "1",
            # Not into the code folders, where they would change the hashes: see `prepare`.
            "PYTHONPYCACHEPREFIX": str(self.root / "pycache"),
            # DVC's memory of file hashes: kept with the files, not in a container's /var/tmp.
            "DVC_SITE_CACHE_DIR": str(self.root / "dvc-site"),
            # No settings from outside the workspace.
            "DVC_GLOBAL_CONFIG_DIR": str(self.root / "dvc-site"),
            "DVC_SYSTEM_CONFIG_DIR": str(self.root / "dvc-site"),
        }


def _release_order(record_dir: Path) -> tuple:
    return DataRelease.parse(record_dir.name.removeprefix("release-")).order


def _remove_python_caches(code_dir: Path) -> None:
    """Left in a checkout by tests and other commands; DVC would take them for changed code."""
    for caches_dir in [
        *code_dir.glob("apps/*/src/**/__pycache__"),
        *code_dir.glob("packages/*/src/**/__pycache__"),
    ]:
        shutil.rmtree(caches_dir)


def _game_version(text: str) -> str:
    return DataRelease(text, 1).game_version


def _prepare(workspaces: Workspaces, profile: Profile, args: argparse.Namespace) -> RunInputs:
    environment = profile.environment
    with tempfile.TemporaryDirectory() as temp:
        # Before anything is written: without a good state there is no run (ADR-0012, decision 7).
        if args.state:
            read_snapshot(args.state)
        if args.state and args.release:  # needs no storage
            state_file, release = args.state, args.release
        else:
            stores = open_stores(profile)
            state_file = args.state or fetch_latest(stores.production, Path(temp))
            release = args.release or next_release(stores.own, args.game_version, environment)
        logger.info(f"Release {release}, from the state {state_file.name}")
        inputs = RunInputs(args.manifest_id, args.buildid, args.patch_utc, str(release), args.code_version)
        workspaces.prepare(environment, inputs, state_file)
    return inputs


def _run(workspaces: Workspaces, profile: Profile, args: argparse.Namespace) -> bool:
    if not (args.state and args.release):  # a trial that needs no storage
        _finish_promotion(workspaces, profile)
    _prepare(workspaces, profile, args)
    return workspaces.reproduce(profile.environment, force=args.force, until=args.until)


def _upload_assets(workspaces: Workspaces, profile: Profile) -> None:
    """Before the checks, which look for the files. A candidate that fails then leaves only files
    that nothing names (G-0014-1)."""
    assets_dir = workspaces.workspace_dir(profile.environment) / "assets"
    command = [sys.executable, "-m", "wrfdb_textures", "upload", "--assets", str(assets_dir)]
    command += ["--root", str(workspaces.root), "--profile", profile.environment]
    done = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8")
    for line in done.stdout.splitlines():
        logger.info(line)
    if done.returncode != 0:
        raise GateError(f"the assets could not be uploaded: {done.stdout.strip()[-300:]}")


def _gate(workspaces: Workspaces, profile: Profile, candidate: Candidate, args: argparse.Namespace) -> Result:
    _upload_assets(workspaces, profile)
    stores = open_stores(profile)
    current = production_release(workspaces.record("production"), stores.production)
    result = run_gate(candidate, current, stores.production, open_assets(profile), args.accept)
    _log_result(result)
    if result.blocked_by:
        logger.error(
            f"{result.release} is BLOCKED by: {', '.join(result.blocked_by)}. Nothing was released. Only the "
            f"maintainer may let it through (G-0014-7): {_accepting(args.argv, result)}"
        )
    else:
        logger.info(f"{result.release} passed the gate; {stores.own} holds {store_candidate(candidate, stores.own)}")
    return result


def _accepting(argv: list[str], result: Result) -> str:
    """The command given, with every failed check accepted."""
    kept, skip = [], False
    for argument in argv:
        if not skip and argument != "--accept" and not argument.startswith("--accept="):
            kept.append(argument)
        skip = argument == "--accept"
    return shlex.join([*COMMAND.split(), *kept, *(a for check in result.failed for a in ("--accept", check))])


def _log_result(result: Result) -> None:
    logger.info(f"Gate of {result.release}, compared with production's {result.compared_with or 'nothing'}")
    for title, groups in (("note", result.notes), ("FAILED", result.failed)):
        for name, found in groups.items():
            accepted = f", accepted by {result.accepted_by}" if title == "FAILED" and name in result.accepted else ""
            logger.info(f"{title}: {name} ({len(found)}){accepted}")
            for line in found[:SHOWN]:
                logger.info(f"    {line}")
    for type_name, found in result.objects.items():
        logger.info(f"{type_name}: " + ", ".join(f"{len(ids)} {kind}" for kind, ids in found.items()))


def _release(workspaces: Workspaces, args: argparse.Namespace) -> bool:
    with workspaces.locked():
        workspaces.drop_old_logs(args.profile)
        runlog = RunLogger(workspaces.logs_dir / args.profile, "INFO")
        logger.configure(patcher=lambda record: record.update(message=redact(record["message"])))
        for name in ("STEAM_PASSWORD", "STEAM_USERNAME"):
            add_secret(os.environ.get(name, ""))
        email_settings = load_email_settings()
        report = ReleaseReport(
            runlog,
            args.profile,
            {
                "Release": str(args.release or args.game_version),
                "Steam build": f"{args.manifest_id} (buildid {args.buildid}, {args.patch_utc})",
                "Code": args.code_version,
            },
        )
        crash = None
        try:
            _make_release(workspaces, args, runlog, report)
        except STOPS as e:
            logger.error(f"STOP: {e}")
            report.finalize(f"STOPPED: {e}")
        except BaseException as e:
            logger.exception("The release crashed")
            report.finalize(f"CRASHED: {type(e).__name__}: {e}")
            crash = e
    deliver(report, email_settings)
    if crash is not None:
        raise crash
    return report.promoted


def _make_release(workspaces: Workspaces, args: argparse.Namespace, runlog: RunLogger, report: ReleaseReport) -> None:
    profile = load_profile(args.profile, workspaces.root)
    if finished := _finish_promotion(workspaces, profile, runlog):
        report.known["First"] = f"finished the promotion of {finished}, which an earlier run had not"
    inputs = _prepare(workspaces, profile, args)
    report.release = report.known["Release"] = inputs.release

    # Before the run, which in production replaces it. New is what production's last parse did not say.
    baseline = workspaces.parse_log("production")
    output = StageOutput(runlog)
    report.stages = output.stages
    try:
        made = workspaces.reproduce(profile.environment, force=args.force, output=output)
    finally:
        output.close()
    if (parse := output.stages.get("parse")) and parse.outcome == RAN:
        workspaces.keep_parse_log(profile.environment, dict(runlog.stage_logs)["parse"])
    if parse:
        report.parse_warnings = _group_parse_warnings(workspaces, profile.environment, runlog, inputs, baseline)
    if not made:
        report.finalize(f"FAILED at {output.failed}")
        report.last_lines = list(output.last_lines)
        return

    with runlog.stage_sink("gate"):
        candidate = workspaces.candidate(profile.environment)
        report.state_changes = candidate.report["state_changes"]
        report.gate = result = _gate(workspaces, profile, candidate, args)
    if result.blocked_by:
        report.finalize(f"BLOCKED by {', '.join(result.blocked_by)}")
        report.next_steps = [
            "Nothing was released: what was live stays live until the cause is fixed.",
            "To let the failed checks through (the maintainer only):",
            _accepting(args.argv, result),
        ]
        return

    # For any failure from here on, also one that no code expects.
    report.next_steps = [
        "It passed the gate, but the release is not finished. To finish it, as the next run will do first:",
        _command("promote", workspaces, profile),
        "If that finds nothing to promote, the state was not stored either: nothing has changed, so run the release again.",
    ]
    with runlog.stage_sink("promotion"):
        report.known["Snapshot"] = _store_state(workspaces, profile)
        again = candidate.release in workspaces.record(profile.environment).promoted()
        if not again:
            _promote(workspaces, profile, candidate.release)
    report.promoted = True
    accepted = f", accepted: {', '.join(result.accepted)}" if result.accepted else ""
    report.finalize(("WAS PROMOTED BEFORE" if again else "PROMOTED") + accepted)
    promoted_dir = workspaces.promoted_dir(profile.environment)
    report.next_steps = [f"{promoted_dir / 'current'} is {live(promoted_dir)}."]
    if again:
        report.next_steps.append("This run did not move it: a release is promoted only once.")
    report.next_steps.append("The Site was not built with it, and not deployed: that is not part of the release yet.")


def _group_parse_warnings(
    workspaces: Workspaces, environment: str, runlog: RunLogger, inputs: RunInputs, baseline: Path | None
) -> parse_warnings.ParseWarnings | None:
    """Also when the parse was reused: then of the log that it left where it ran."""
    log = next((log for stage, log in runlog.stage_logs if stage == "parse"), workspaces.parse_log(environment))
    if log is None:
        return None
    tool = [sys.executable, str(APPS_DIR / "parser" / "tools" / "warning_report.py")]
    tool += ["--baseline", str(baseline)] if baseline else ["--no-baseline"]
    tool += ["--export-dir", str(workspaces.workspace_dir(environment) / "export")]
    tool += ["--version", DataRelease.parse(inputs.release).game_version]
    return parse_warnings.group(tool, log, runlog.run_dir, {**os.environ, "WRF_ROOT": str(workspaces.root)})


def _command(command: str, workspaces: Workspaces, profile: Profile) -> str:
    return shlex.join([*COMMAND.split(), command, "--root", str(workspaces.root), "--profile", profile.environment])


def _store_state(workspaces: Workspaces, profile: Profile) -> str:
    """Commits the release: from here on, it is promoted until that is recorded."""
    environment = profile.environment
    candidate = workspaces.candidate(environment)
    result = require_passed(candidate)
    stores = open_stores(profile)
    # Both while the workspace still has this run; without the commit they mean nothing.
    workspaces.record(environment).announce(result, candidate.database.name)
    if environment == "production":  # the others' outputs stay for as long as their workspace has them
        workspaces.record_release(environment, result.release)
    # The copies are for the guest's daily dump, which needs production's only.
    copies_dir = workspaces.state_copies_dir if environment == "production" else None
    name = store_snapshot(stores, candidate.snapshot, candidate.started_from, copies_dir)
    logger.info(f"{stores.own} holds {name}")
    return name


def _promote(workspaces: Workspaces, profile: Profile, release: DataRelease) -> None:
    environment = profile.environment
    promote(release, open_stores(profile).own, workspaces.record(environment), workspaces.promoted_dir(environment))


def _finish_promotion(workspaces: Workspaces, profile: Profile, runlog: RunLogger | None = None) -> DataRelease | None:
    """Promotes the last committed release if that is still to be done, and returns it."""
    release = pending(workspaces.record(profile.environment), open_stores(profile).own)
    if release is not None:
        logger.warning(f"{release} is committed, but not recorded as promoted: promoting it first")
        with runlog.stage_sink("promotion") if runlog else nullcontext():
            _promote(workspaces, profile, release)
    return release


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="wrfdb_orchestrator.workspace", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    commands = parser.add_subparsers(dest="command", required=True)
    release = commands.add_parser("release", help="run the stages and the gate, promote, and email a report")
    run = commands.add_parser("run", help="run the stages whose inputs changed")
    for command in (release, run):
        command.add_argument("--state", type=Path, help="a snapshot to start from, for a trial; not the latest stored")
        command.add_argument("--manifest-id", required=True, help="of the Steam build; not 'latest'")
        command.add_argument("--buildid", required=True, help="of the Steam build")
        command.add_argument("--patch-utc", required=True, help="when the Steam build came out")
        ids = command.add_mutually_exclusive_group(required=True)
        ids.add_argument("--game-version", type=_game_version, help="of the build; the release gets its next number")
        ids.add_argument("--release", type=DataRelease.parse, help="<game version>.<n>[-staging|-dev], for a trial")
        command.add_argument("--code-version", required=True, help="tag or commit")
        command.add_argument("--force", metavar="STAGE", help="run this stage again although nothing changed")
    run.add_argument("--until", metavar="STAGE", help="stop after this stage")
    gate = commands.add_parser("gate", help="check what the last run made, and store its database if it passes")
    for command in (release, gate):
        command.add_argument(
            "--accept",
            metavar="CHECK",
            action="append",
            default=[],
            help="let this failed check through; for the maintainer only",
        )
    store = commands.add_parser("store-state", help="store the state snapshot that the last run made")
    promotion = commands.add_parser("promote", help="make the last release live, if its promotion is not finished")
    for command in (release, run, gate, store, promotion):
        command.add_argument("--profile", choices=ENVIRONMENTS, required=True, help="the environment")
    clean = commands.add_parser("clean", help="remove from the cache what nothing uses any more")
    for command in (release, run, gate, store, promotion, clean):
        command.add_argument("--root", type=Path, required=True, help="WRF_ROOT, the data volume")
    args = parser.parse_args(argv)
    args.argv = sys.argv[1:] if argv is None else argv

    os.umask(0o002)  # the cache is shared through its group
    workspaces = Workspaces(args.root)
    if args.command in ("release", "run") and not args.manifest_id.isdigit():
        parser.error("--manifest-id must be a number: DVC cannot see what 'latest' stands for")
    if args.command in ("release", "run") and args.release and args.release.environment != args.profile:
        parser.error(f"--release {args.release} is an id of {args.release.environment}, not of {args.profile}")
    try:
        if args.command == "clean":
            with workspaces.locked():
                workspaces.clean()
            return 0
        if args.command == "release":
            return 0 if _release(workspaces, args) else 1
        profile = load_profile(args.profile, workspaces.root)
        with workspaces.locked():
            if args.command == "run":
                return 0 if _run(workspaces, profile, args) else 1
            if args.command == "gate":
                candidate = workspaces.candidate(profile.environment)
                return 1 if _gate(workspaces, profile, candidate, args).blocked_by else 0
            if args.command == "store-state":
                _store_state(workspaces, profile)
            elif _finish_promotion(workspaces, profile) is None:
                promoted_dir = workspaces.promoted_dir(profile.environment)
                logger.info(f"Nothing to promote; {promoted_dir / 'current'} is {live(promoted_dir) or 'not there'}")
    except STOPS as e:
        logger.error(f"STOP: {redact(str(e))}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
