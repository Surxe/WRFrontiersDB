"""Records new robots and the Steam build in the state.

A robot is new when the state does not have it. That is the whole test: the Parser makes a
robot only of modules that a factory preset uses, and the studio ships a preset only with a
robot that players can get.
"""

from wrfdb_common.slugs import Object
from wrfdb_models.state import PatchManifest, PatchManifests, RobotRelease, RobotReleases

from wrfdb_db_build.names import name_of


def record_robots(
    recorded: RobotReleases, robots: dict[str, Object], game_version: str, manifest_id: str
) -> tuple[RobotReleases, list[str]]:
    """With new robots added, and what a person should look at. What only an article tells (the
    context, its id) stays empty."""
    new = {
        robot_id: RobotRelease(
            name=name_of(robot, robot_id),
            release_date=game_version[:10],  # a second build of a day has `-1` after it
            manifest_id=manifest_id,
            pre_launch=False,
            release_context=None,
            source_article_ids=[],
        )
        for robot_id, robot in robots.items()
        if robot_id not in recorded.robots
    }
    notes = [f"{robot_id} ({release.name}) is new" for robot_id, release in new.items()]
    gone = [robot_id for robot_id in recorded.robots if robot_id not in robots]
    suspect = "; perhaps a new one is the same robot with another id" if new else ""
    notes += [f"{robot_id} has a release date but is no longer in the game{suspect}" for robot_id in gone]
    return RobotReleases(robots={**recorded.robots, **new}), notes


def record_build(recorded: PatchManifests, manifest_id: str, build: PatchManifest) -> tuple[PatchManifests, list[str]]:
    """With the build added. Of a build that is known, only empty fields are filled."""
    known = recorded.patches.get(manifest_id)
    notes = []
    if known is not None:
        for name, value in build:
            old = getattr(known, name)
            if None not in (old, value) and old != value:
                notes.append(f"build {manifest_id}: {name} stays {old}, though this run says {value}")
        build = PatchManifest(**{**build.model_dump(), **known.model_dump(exclude_none=True)})
    patches = {**recorded.patches, manifest_id: build}
    return PatchManifests(patches=dict(sorted(patches.items(), key=lambda item: item[1].version))), notes
