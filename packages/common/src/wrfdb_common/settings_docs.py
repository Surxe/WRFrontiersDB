"""Writes the list of settings and secrets in this package's README, from the settings classes.

python -m wrfdb_common.settings_docs
"""

from pathlib import Path

from wrfdb_common import settings
from wrfdb_common.settings import Settings, secret_names

README_FILE = Path(__file__).resolve().parents[2] / "README.md"
START = "<!-- settings: written by python -m wrfdb_common.settings_docs -->"
END = "<!-- /settings -->"


def _default(value: object) -> str:
    return f"`{value}`" if value not in (None, (), "") else "none"


def settings_section() -> str:
    classes = [
        c for c in vars(settings).values() if isinstance(c, type) and issubclass(c, Settings) and c is not Settings
    ]
    secrets = ["| Secret file | What it is | Read by |", "| --- | --- | --- |"]
    variables = ["| Variable | What it is | Default | Read by |", "| --- | --- | --- | --- |"]
    for cls in classes:
        for name, field in cls.model_fields.items():
            what, read_by = f"{cls.__name__}: {field.description}", ", ".join(cls.read_by)
            if name in secret_names(cls):
                secrets.append(f"| `/run/secrets/{name}` | {what} | {read_by} |")
            else:
                default = "required" if field.is_required() else _default(field.default)
                variables.append(f"| `{name.upper()}` | {what} | {default} | {read_by} |")
    return "\n".join([START, "", *secrets, "", *variables, "", END])


def updated(readme: str) -> str:
    before, rest = readme.split(START)
    return before + settings_section() + rest.split(END)[1]


if __name__ == "__main__":
    README_FILE.write_text(updated(README_FILE.read_text(encoding="utf-8")), encoding="utf-8")
