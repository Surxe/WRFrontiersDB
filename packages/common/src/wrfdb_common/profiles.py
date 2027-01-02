"""Where each environment's outputs go, and the check that they are its own (ADR-0008, G-0008-10).

A profile is the destinations in `deploy/<environment>/settings.env`, under the environment's name.
A destination belongs to the environment when it is named after it and after what it holds:

    bucket    wrfdb-<environment>-databases               wrfdb-<environment>-assets
    folder    .../databases/<environment>                 .../assets/<environment>
"""

from dataclasses import dataclass
from pathlib import Path
from typing import Literal, cast

from pydantic import ValidationError
from wrfdb_models.release import ENVIRONMENTS, Environment

from wrfdb_common.settings import DestinationSettings

Holds = Literal["databases", "assets"]


class ProfileError(Exception):
    pass


@dataclass(frozen=True)
class Folder:
    path: Path
    """Absolute, with links followed."""


@dataclass(frozen=True)
class Bucket:
    name: str


Destination = Folder | Bucket


@dataclass(frozen=True)
class Profile:
    """Made by `load_profile`, which checks it."""

    environment: Environment
    databases: Destination
    """Private: databases and state snapshots."""
    assets: Destination
    """Public: images, models and maps."""
    production_databases: Destination
    """The same as `databases` in production. The others only read it."""


def load_profile(name: str, root: Path) -> Profile:
    """Reads the destinations from the environment variables. `root`: WRF_ROOT, which holds the folders."""
    if name not in ENVIRONMENTS:
        raise ProfileError(f"no profile {name!r}; there are {', '.join(ENVIRONMENTS)}")
    environment = cast(Environment, name)
    try:
        settings = DestinationSettings()  # pyright: ignore[reportCallIssue] - its fields come from the environment
    except ValidationError as e:
        missing = ", ".join(str(error["loc"][0]).upper() for error in e.errors())
        raise ProfileError(f"{missing} not set: load deploy/{environment}/settings.env") from e

    databases = _destination("DATABASES_STORE", settings.databases_store, root, environment, "databases")
    assets = _destination("ASSETS_STORE", settings.assets_store, root, environment, "assets")
    if environment == "dev" and (isinstance(databases, Bucket) or isinstance(assets, Bucket)):
        raise ProfileError("dev writes only to folders, never to a bucket (ADR-0008, G-0008-1)")

    source = settings.production_databases_store
    if source is not None:
        production = _destination("PRODUCTION_DATABASES_STORE", source, root, "production", "databases")
    elif environment == "production":
        production = databases
    else:
        raise ProfileError(f"PRODUCTION_DATABASES_STORE not set: load deploy/{environment}/settings.env")
    if environment == "production" and production != databases:
        raise ProfileError("PRODUCTION_DATABASES_STORE is not DATABASES_STORE; production does not need it")
    return Profile(environment, databases, assets, production)


def _destination(variable: str, value: str, root: Path, environment: Environment, holds: Holds) -> Destination:
    kind, _, place = value.partition(":")
    if kind == "bucket":
        expected = f"wrfdb-{environment}-{holds}"
        if place != expected:
            raise ProfileError(f"{variable} is the bucket {place!r}, but {environment}'s is {expected!r}")
        return Bucket(place)
    if kind == "folder" and place:
        # With links followed: dev's folder could be a link to production's.
        path = (root / place).resolve()
        if path.parts[-2:] != (holds, environment):
            raise ProfileError(f"{variable} is the folder {path}, but {environment}'s ends in {holds}/{environment}")
        return Folder(path)
    raise ProfileError(f"{variable} must be folder:<path> or bucket:<name>, not {value!r}")
