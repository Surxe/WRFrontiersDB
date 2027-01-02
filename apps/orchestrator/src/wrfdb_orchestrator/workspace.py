"""Runs the pipeline's stages with DVC, in a workspace on the data volume (ADR-0016, ADR-0026).

    python -m wrfdb_orchestrator.workspace run --root <WRF_ROOT> --name production --state <snapshot> \\
        --manifest-id <id> --buildid <id> --patch-utc 2026-12-22T14:59:36Z \\
        --release 2026-12-22.1 --code-version <tag or commit> [--force <stage>] [--until <stage>]
    python -m wrfdb_orchestrator.workspace clean --root <WRF_ROOT>

The stages are in dvc.yaml at the repository's root. `run` needs an environment with every app
in it (`uv sync --all-packages --all-extras`). The exit code is 1 when a stage failed.
"""

from __future__ import annotations

import argparse
import fcntl
import os
import re
import shutil
import subprocess
import sys
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path

import yaml
from loguru import logger

from wrfdb_orchestrator.paths import APPS_DIR

CODE_DIR = APPS_DIR.parent

ENVIRONMENTS = ("production", "staging", "dev")

KEPT_RELEASES = 2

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

    def workspace_dir(self, name: str) -> Path:
        return self.work_dir / name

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
        # Left in a checkout by tests and other commands; DVC would take them for changed code.
        for caches_dir in [
            *code_dir.glob("apps/*/src/**/__pycache__"),
            *code_dir.glob("packages/*/src/**/__pycache__"),
        ]:
            shutil.rmtree(caches_dir)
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

    def reproduce(self, name: str, *, force: str | None = None, until: str | None = None) -> bool:
        """Runs the stages whose inputs changed, `force` in any case. False when one failed."""
        if force and self._dvc(name, "repro", "--single-item", "--force", force) != 0:
            return False
        return self._dvc(name, "repro", *([until] if until else [])) == 0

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

    def _dvc(self, name: str, *arguments: str) -> int:
        command = [sys.executable, "-m", "dvc", *arguments]
        return subprocess.run(command, cwd=self.workspace_dir(name), env=self._environment(os.environ)).returncode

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


def _release_order(record_dir: Path) -> tuple[str, int]:
    """By game version, then by the counter as a number: .10 comes after .9."""
    match = re.fullmatch(r"release-(.+)\.(\d+)", record_dir.name)
    if not match:
        raise ValueError(f"not a release's record: {record_dir}")
    return match[1], int(match[2])


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="wrfdb_orchestrator.workspace", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("run", help="run the stages whose inputs changed")
    run.add_argument("--name", choices=ENVIRONMENTS, required=True, help="the workspace")
    run.add_argument("--state", type=Path, required=True, help="the latest state snapshot")
    run.add_argument("--manifest-id", required=True, help="of the Steam build; not 'latest'")
    run.add_argument("--buildid", required=True, help="of the Steam build")
    run.add_argument("--patch-utc", required=True, help="when the Steam build came out")
    run.add_argument("--release", required=True, help="<game version>.<n>")
    run.add_argument("--code-version", required=True, help="tag or commit")
    run.add_argument("--force", metavar="STAGE", help="run this stage again although nothing changed")
    run.add_argument("--until", metavar="STAGE", help="stop after this stage")
    clean = commands.add_parser("clean", help="remove from the cache what nothing uses any more")
    for command in (run, clean):
        command.add_argument("--root", type=Path, required=True, help="WRF_ROOT, the data volume")
    args = parser.parse_args(argv)

    os.umask(0o002)  # the cache is shared through its group
    workspaces = Workspaces(args.root)
    with workspaces.locked():
        if args.command == "clean":
            workspaces.clean()
            return 0
        if not args.manifest_id.isdigit():
            parser.error("--manifest-id must be a number: DVC cannot see what 'latest' stands for")
        inputs = RunInputs(args.manifest_id, args.buildid, args.patch_utc, args.release, args.code_version)
        workspaces.prepare(args.name, inputs, args.state)
        return 0 if workspaces.reproduce(args.name, force=args.force, until=args.until) else 1


if __name__ == "__main__":
    sys.exit(main())
