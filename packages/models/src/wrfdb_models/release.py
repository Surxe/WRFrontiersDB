"""The id of a data release (ADR-0015): the game version and a counter, `2026-10-06.2`."""

import re
from dataclasses import dataclass
from datetime import date
from typing import Literal, Self, cast, get_args

Environment = Literal["production", "staging", "dev"]
ENVIRONMENTS: tuple[Environment, ...] = get_args(Environment)

# The game version is the build's date; a second build that day is `2026-10-06-1`.
GAME_VERSION = re.compile(r"(\d{4}-\d{2}-\d{2})(?:-([1-9]\d*))?", re.ASCII)
RELEASE = re.compile(r"([\d-]+)\.([1-9]\d*)(?:-(staging|dev))?", re.ASCII)


def _game_version_key(game_version: str) -> tuple[date, int]:
    match = GAME_VERSION.fullmatch(game_version)
    if match is None:
        raise ValueError(f"not a game version (yyyy-mm-dd[-N]): {game_version!r}")
    return date.fromisoformat(match[1]), int(match[2] or 0)


@dataclass(frozen=True)
class DataRelease:
    """`str()` gives the id and `parse()` reads one."""

    game_version: str
    n: int
    """Counts the databases built for the game version, from 1."""
    environment: Environment = "production"
    """Staging and dev count on their own, so their ids end in their name (ADR-0008, G-0008-6)."""

    def __post_init__(self):
        _game_version_key(self.game_version)
        if self.n < 1:
            raise ValueError(f"a release counter starts at 1: {self.n}")

    @classmethod
    def parse(cls, text: str) -> Self:
        match = RELEASE.fullmatch(text)
        if match is None:
            raise ValueError(f"not a data release id (<game version>.<n>): {text!r}")
        return cls(match[1], int(match[2]), cast(Environment, match[3] or "production"))

    def __str__(self) -> str:
        mark = "" if self.environment == "production" else f"-{self.environment}"
        return f"{self.game_version}.{self.n}{mark}"

    @property
    def file_name(self) -> str:
        """The name of the release's database file."""
        return f"wrfdb-{self}.sqlite"

    @property
    def order(self) -> tuple[tuple[date, int], int]:
        """To sort by: the game version decides, then `n`; the environment makes no difference."""
        return _game_version_key(self.game_version), self.n

    def is_older_than(self, other: "DataRelease") -> bool:
        return self.order < other.order
