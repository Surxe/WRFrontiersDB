"""The state tables: what has accumulated and cannot be rebuilt from the game (ADR-0012).

A state snapshot holds each table as a JSON file (`wrfdb_common.state` reads and writes them).
Nothing here is loose: a field this code does not know is an error, so that none is lost
unseen. A changed meaning or a renamed field needs a new `format`, and a loader for the old one.
"""

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints

from wrfdb_models.release import GAME_VERSION

type Date = Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}$")]
type GameVersion = Annotated[str, StringConstraints(pattern=rf"^{GAME_VERSION.pattern}$")]
type RobotId = Annotated[str, StringConstraints(pattern=r"^VB_\w+$")]


class _Strict(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class StateTable(_Strict):
    format: Literal[1] = 1


class SocketCandidates(_Strict):
    required: bool
    candidates: list[str]


class ModuleSockets(_Strict):
    sockets: list[list[str]]


class BuildCodeRegistry(_Strict):
    """What `wrfdb_build_codes` reads; its own `format` is the codec's."""

    format: int
    root_socket: str
    sockets: dict[str, SocketCandidates]
    modules: dict[str, ModuleSockets]


class BuildCodes(StateTable):
    """Only ever grows, at the end of each list (packages/build-codes)."""

    registry: BuildCodeRegistry


class RobotRelease(_Strict):
    name: str
    release_date: Date | None
    """The day players could first get it; None for a robot from before the launch."""
    manifest_id: str | None
    """The Steam build that shipped it, in `PatchManifests`."""
    pre_launch: bool
    release_context: str | None
    source_article_ids: list[int]
    notes: str | None = None


class RobotReleases(StateTable):
    robots: dict[RobotId, RobotRelease]


class PatchManifest(_Strict):
    version: GameVersion
    buildid: str | None
    patch_released_at_utc: str | None


class PatchManifests(StateTable):
    patches: dict[str, PatchManifest]
    """By Steam manifest id."""


class SlugRecord(_Strict):
    current: str
    previous: list[str] = []
    """Slugs it used to have, oldest first (ADR-0013)."""


class SlugHistory(StateTable):
    types: dict[str, dict[str, SlugRecord]]
    """Type name to object id."""


class LevelDiscount(_Strict):
    start: int
    end: int


class DiscountWeek(_Strict):
    ends: Date
    items: list[str]
    """Module ids; an announced robot is expanded to its core modules."""
    announced: list[str] | None
    """The names in the announcement; None for a week imported from the old system (G-0017-4)."""
    level_discount: LevelDiscount | None


class DiscountWeeks(StateTable):
    weeks: dict[Date, DiscountWeek]
    """By the day it starts."""


class NewsPosts(StateTable):
    posts: dict[Annotated[str, StringConstraints(pattern=r"^\d+@\d+$")], dict[str, Any]]
    """`<id>@<published_at>` to the post as the game's site gives it. Not by id alone: the weekly
    discount announcement is one post, rewritten and published again each week."""


class PredictionHistory(StateTable):
    accuracy: dict[Date, dict[str, Any]]
    """By the week predicted: how good the formula was when it made the prediction."""
    weeks: dict[Date, dict[str, Any]]
    """By week: what was predicted, and what was then discounted."""


class Canaries(StateTable):
    """Lookups that must work in every new database (ADR-0014, G-0014-5). One whose object is gone
    from the game only gives a warning, so that a removed robot cannot block a release."""

    searches: dict[str, str]
    """What is searched for, to the id of an object that must be among the results."""
    build_codes: dict[str, str]
    """A build code, to the chassis it must give."""


STATE_TABLES: dict[str, type[StateTable]] = {
    "build_codes": BuildCodes,
    "robot_releases": RobotReleases,
    "patch_manifests": PatchManifests,
    "slug_history": SlugHistory,
    "discount_weeks": DiscountWeeks,
    "news_posts": NewsPosts,
    "prediction_history": PredictionHistory,
    "canaries": Canaries,
}
"""Table name, also its file's name in a snapshot, to its model."""

ADDED_LATER: dict[str, StateTable] = {
    "canaries": Canaries(
        searches={
            "Alpha": "VB_Alpha",
            "Kate Sinclair": "DA_Pilot_Rare_KateSinclair.0",
            "Scourge": "DA_Module_Weapon_Scourge.0",
        },
        build_codes={"OQ2HQJC75": "DA_Module_ChassisMesa.2"},
    ),
}
"""What a table holds when a snapshot from before the table existed is read."""
