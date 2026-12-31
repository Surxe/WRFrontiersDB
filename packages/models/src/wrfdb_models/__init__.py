"""The shape of the objects the Parser writes (ADR-0010, ADR-0011).

Beside the models: `routes`, where objects have their page, `release`, the data release id,
`state`, the tables of what cannot be rebuilt, `assets`, the files in public storage, and
`openapi`, which writes the schema that the TypeScript types are made from."""

from collections.abc import Mapping
from typing import Any

from pydantic import ValidationError

from wrfdb_models import characters, customization, economy, matches, modules, pilots
from wrfdb_models.base import GameObject

# Type name, as in Objects/<Type>.json, to its model.
MODELS: dict[str, type[GameObject]] = {
    model.__name__: model
    for group in (characters, customization, economy, matches, modules, pilots)
    for model in vars(group).values()
    if isinstance(model, type) and issubclass(model, GameObject) and model is not GameObject
}


def problems(type_name: str, objects: Mapping[str, Any]) -> list[str]:
    """What is wrong with the objects of an Objects/<Type>.json, one line for each problem."""
    model = MODELS.get(type_name)
    if model is None:
        return [f"{type_name}: no model"]
    found = []
    for key, data in objects.items():
        try:
            obj = model.model_validate(data)
        except ValidationError as e:
            for error in e.errors():
                field = ".".join(str(part) for part in error["loc"])
                found.append(f"{type_name} {key}: {field}: {error['msg']}")
        else:
            if obj.id != key:
                found.append(f"{type_name} {key}: its id is {obj.id}")
    return found
