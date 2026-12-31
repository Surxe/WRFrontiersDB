"""The hand-written .github/path-filters.yaml against the apps and their dependencies
(ADR-0004, G-0004-1). A missing entry would let a change through untested.

    uv run --no-project --with pyyaml==6.0.2 python -m unittest discover -s tools/ci
"""

import json
import re
import tomllib
import unittest
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
NOT_APPS = {"_ci", "_python"}
NO_PYTHON = {"site", "types"}


def flat(patterns):
    for p in patterns:
        if isinstance(p, list):
            yield from flat(p)
        else:
            yield p


FILTERS = {name: set(flat(p)) for name, p in yaml.safe_load((ROOT / ".github/path-filters.yaml").read_text()).items()}
APPS = {p.name for p in (ROOT / "apps").iterdir() if p.is_dir()}
PACKAGES = {p.name for p in (ROOT / "packages").iterdir() if p.is_dir()}


def python_packages() -> dict[str, tuple[str, set[str]]]:
    """Workspace package -> (its folder, the workspace packages it depends on)."""
    members = tomllib.loads((ROOT / "pyproject.toml").read_text())["tool"]["uv"]["workspace"]["members"]
    projects = {}
    for pattern in members:
        for folder in ROOT.glob(pattern):
            project = tomllib.loads((folder / "pyproject.toml").read_text())["project"]
            requirements = project.get("dependencies", []) + [
                r for extra in project.get("optional-dependencies", {}).values() for r in extra
            ]
            names = {re.split(r"[^\w.-]", r, maxsplit=1)[0].lower() for r in requirements}
            projects[project["name"]] = (folder.relative_to(ROOT).as_posix(), names)
    return {name: (folder, names & set(projects)) for name, (folder, names) in projects.items()}


def npm_packages() -> dict[str, tuple[str, set[str]]]:
    """The same for the folders of apps/ and packages/ that have a package.json."""
    projects = {}
    for file in [*ROOT.glob("apps/*/package.json"), *ROOT.glob("packages/*/package.json")]:
        data = json.loads(file.read_text())
        projects[data["name"]] = (
            file.parent.relative_to(ROOT).as_posix(),
            set(data.get("dependencies", {})) | set(data.get("devDependencies", {})),
        )
    return {name: (folder, names & set(projects)) for name, (folder, names) in projects.items()}


def folders_needed(packages, name, seen=None) -> set[str]:
    """The folder of a package and of everything in this repository it depends on."""
    seen = set() if seen is None else seen
    if name not in seen:
        seen.add(name)
        for dependency in packages[name][1]:
            folders_needed(packages, dependency, seen)
    return {packages[n][0] for n in seen}


class PathFilterTests(unittest.TestCase):
    def test_every_app_and_package_has_a_filter(self):
        self.assertEqual(set(FILTERS) - NOT_APPS, APPS | PACKAGES)

    def test_an_app_runs_for_its_own_folder(self):
        for app in APPS:
            self.assertIn(f"apps/{app}/**", FILTERS[app])
        for package in PACKAGES:
            self.assertIn(f"packages/{package}/**", FILTERS[package])

    def test_an_app_runs_for_the_packages_it_depends_on(self):
        for packages in (python_packages(), npm_packages()):
            for name, (folder, _) in packages.items():
                for needed in folders_needed(packages, name):
                    self.assertIn(f"{needed}/**", FILTERS[Path(folder).name], name)

    def test_shared_files_run_every_app(self):
        for app in APPS | PACKAGES:
            self.assertLessEqual(FILTERS["_ci"], FILTERS[app])
            if app not in NO_PYTHON:
                self.assertLessEqual(FILTERS["_python"], FILTERS[app])

    def test_every_literal_path_exists(self):
        """A renamed file would otherwise never match again."""
        for path in set().union(*FILTERS.values()):
            self.assertTrue((ROOT / path.removesuffix("/**")).exists(), path)

    def test_a_hand_dispatch_runs_every_app(self):
        workflow = (ROOT / ".github/workflows/ci.yaml").read_text()
        listed = json.loads(re.findall(r"outputs\.changes \|\| '(\[.*?\])'", workflow)[0])
        self.assertEqual(set(listed), APPS | PACKAGES)


if __name__ == "__main__":
    unittest.main()
