"""Writes `packages/types/openapi.json`: the models as an OpenAPI document (ADR-0003, G-0003-4).

    python -m wrfdb_models.openapi

The TypeScript types are generated from it (`packages/types/README.md`). The API's routes are
added here when it exists.
"""

import json
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from pydantic import MISSING, BaseModel
from pydantic.json_schema import GenerateJsonSchema, models_json_schema

from wrfdb_models import MODELS

OPENAPI_FILE = Path(__file__).resolve().parents[3] / "types" / "openapi.json"


class _SchemaOfWrittenData(GenerateJsonSchema):
    """The schema of what the pipeline writes, not of what the models accept."""

    def field_is_required(self, field: Any, total: bool) -> bool:
        """A field with a default is always written, unless the default is to leave it out."""
        schema = field["schema"]
        if schema["type"] == "default" and "default" in schema:
            return schema["default"] is not MISSING
        return super().field_is_required(field, total)

    def field_title_should_be_set(self, schema: Any) -> bool:
        return False  # it would only repeat the field's name


def schemas(models: Iterable[type[BaseModel]]) -> dict[str, Any]:
    _, definitions = models_json_schema(
        [(model, "serialization") for model in models],
        ref_template="#/components/schemas/{model}",
        schema_generator=_SchemaOfWrittenData,
    )
    return definitions["$defs"]


def openapi() -> dict[str, Any]:
    return {
        "openapi": "3.1.0",
        "info": {"title": "WRFrontiersDB", "version": "0.1.0"},
        "paths": {},
        "components": {"schemas": schemas(MODELS.values())},
    }


def openapi_text() -> str:
    return json.dumps(openapi(), indent=2, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    OPENAPI_FILE.write_text(openapi_text(), encoding="utf-8")
