"""A state with nothing in it, which is enough to write and read snapshots."""

from wrfdb_common.state import State
from wrfdb_models.state import (
    ADDED_LATER,
    BuildCodeRegistry,
    BuildCodes,
    DiscountWeeks,
    NewsPosts,
    PatchManifests,
    PredictionHistory,
    RobotReleases,
    SlugHistory,
)


def empty_state() -> State:
    return {
        "build_codes": BuildCodes(registry=BuildCodeRegistry(format=1, root_socket="chassis", sockets={}, modules={})),
        "robot_releases": RobotReleases(robots={}),
        "patch_manifests": PatchManifests(patches={}),
        "slug_history": SlugHistory(types={}),
        "discount_weeks": DiscountWeeks(weeks={}),
        "news_posts": NewsPosts(posts={}),
        "prediction_history": PredictionHistory(accuracy={}, weeks={}),
        **ADDED_LATER,
    }
