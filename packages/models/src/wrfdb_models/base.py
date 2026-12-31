"""What the models share: the base classes, references and the shapes many types use.

- A field some objects do not have is `T | MISSING = MISSING`. That is not the same as null,
  which only `T | None` accepts (ADR-0010, G-0010-6).
- `Any = MISSING` declares a field without checking it: nothing but the Site's drive mode
  reads it, or nothing at all (G-0010-5).
- An undeclared field is kept and not reported: new game data must not stop a release.
"""

from typing import Annotated, Any

from pydantic import MISSING, BaseModel, ConfigDict, StringConstraints, model_validator


def _only_declared_fields(schema: dict[str, Any]) -> None:
    schema.pop("additionalProperties", None)


class WrfModel(BaseModel):
    # Undeclared fields are kept, but not promised: the types made from the schema must not
    # accept any field name.
    model_config = ConfigDict(strict=True, extra="allow", json_schema_extra=_only_declared_fields)


class GameObject(WrfModel):
    """One object of an `Objects/<Type>.json`."""

    id: str


def Ref(type_name: str) -> StringConstraints:
    """`Annotated[str, Ref("Module")]`: a reference to an object of that type."""
    return StringConstraints(pattern=rf"^OBJID_{type_name}::.")


class Text(WrfModel):
    """A localized text: a key into the string tables, or text that is the same in every language."""

    Key: str | MISSING = MISSING
    TableNamespace: str | MISSING = MISSING
    en: str | MISSING = MISSING
    InvariantString: str | MISSING = MISSING

    @model_validator(mode="after")
    def _has_text(self):
        if self.Key is MISSING and self.InvariantString is MISSING:
            raise ValueError("a text needs Key or InvariantString")
        return self


class Rgba(WrfModel):
    R: float
    G: float
    B: float
    A: float


class Color(WrfModel):
    RGBA: Rgba
    Hex: str


class Badge(WrfModel):
    image_path: str

    # Not checked
    color: Any = MISSING


class ColorBadge(WrfModel):
    image_path: str
    color: Color


class StatValues(WrfModel):
    """Stat name to value, for one level or for all. The values are numbers, texts or booleans, so
    they are not checked until Module is reshaped (docs/schema.md, 1.6)."""

    model_config = ConfigDict(json_schema_extra=None)  # a map: its other fields are the point

    upgrade_cost_ref: Annotated[str, Ref("UpgradeCost")] | MISSING = MISSING
    scrap_rewards_refs: list[Annotated[str, Ref("ScrapReward")]] | MISSING = MISSING
