"""The pipeline's stages (dvc.yaml) declare what they depend on."""

import re
import tomllib
import unittest

import yaml

from wrfdb_orchestrator.workspace import CODE_DIR, RunInputs

DVC = yaml.safe_load((CODE_DIR / "dvc.yaml").read_text())["stages"]
PARAMS = yaml.safe_load((CODE_DIR / "params.yaml").read_text())
PREFIX = "${run.code_dir}/"

# The app whose code makes each stage's output. The download has none on purpose: see dvc.yaml.
APPS = {"mapper": "mapper", "export": "exporter", "parse": "parser", "images": "textures", "database": "db-build"}

# The Exporter calls the mapper only to make a mapping file, which is another stage's work.
NOT_USED = {"export": {"mapper"}}


def _folder(name: str) -> str:
    """wrfdb-db-build -> apps/db-build/src/wrfdb_db_build"""
    short = name.removeprefix("wrfdb-")
    parent = "apps" if (CODE_DIR / "apps" / short).is_dir() else "packages"
    return f"{parent}/{short}/src/wrfdb_{short.replace('-', '_')}"


def _with_dependencies(name: str, skipped: set[str]) -> set[str]:
    """The workspace members an app uses, itself included."""
    folder = CODE_DIR / _folder(name).split("/src/")[0]
    project = tomllib.loads((folder / "pyproject.toml").read_text())["project"]
    found = {name}
    for requirement in project["dependencies"]:
        dependency = requirement.split("[")[0]  # without its extras
        if dependency.startswith("wrfdb-") and dependency.removeprefix("wrfdb-") not in skipped:
            found |= _with_dependencies(dependency, skipped)
    return found


def _param(name: str):
    value = PARAMS
    for key in name.split("."):
        value = value[key]
    return value


class TestDvcStages(unittest.TestCase):
    def test_stages_are_all_known(self):
        self.assertEqual(set(DVC), {"download", *APPS})

    def test_stages_declare_their_code(self):
        for stage, app in APPS.items():
            with self.subTest(stage=stage):
                needed = {_folder(name) for name in _with_dependencies(f"wrfdb-{app}", NOT_USED.get(stage, set()))}
                declared = {dep.removeprefix(PREFIX) for dep in DVC[stage]["deps"] if dep.startswith(PREFIX)}
                self.assertEqual(declared, needed | {"uv.lock"})
                for path in declared:
                    self.assertTrue((CODE_DIR / path).exists(), path)

    def test_stages_declare_existing_params(self):
        for stage, definition in DVC.items():
            for name in definition["params"]:
                with self.subTest(stage=stage, param=name):
                    _param(name)

    def test_params_in_a_command_are_declared(self):
        """Except where the code and Python are, and the tools' releases in stages that do not use them."""
        used_by = {"cue4parse_release": {"export"}, "ue4ss_release": {"mapper"}}
        for stage, definition in DVC.items():
            command = definition["cmd"] if isinstance(definition["cmd"], str) else " ".join(definition["cmd"])
            for name in re.findall(r"\$\{([^}]+)\}", command):
                if name in ("run.code_dir", "run.python") or stage not in used_by.get(name, {stage}):
                    continue
                with self.subTest(stage=stage, param=name):
                    self.assertIn(name, definition["params"])

    def test_every_stage_but_the_download_can_be_invalidated(self):
        self.assertEqual(set(PARAMS["again"]), set(APPS))
        for stage in APPS:
            self.assertIn(f"again.{stage}", DVC[stage]["params"])

    def test_releases_are_exact_tags(self):
        for name in ("cue4parse_release", "ue4ss_release"):
            self.assertRegex(PARAMS[name], r"^v\d+\.\d+\.\d+")

    def test_run_params_are_the_ones_the_runner_fills_in(self):
        self.assertEqual(set(PARAMS["run"]), {"code_dir", "python", *RunInputs.__annotations__})
        self.assertEqual(set(PARAMS["run"].values()), {None})


if __name__ == "__main__":
    unittest.main()
