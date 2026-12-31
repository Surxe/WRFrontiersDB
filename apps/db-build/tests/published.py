"""The published data as the Parser will write it for this app: with the robots' new ids
(`VB_Inquisitor` for `purifier`; the Parser's `ROBOT_IDS=chassis`)."""

import json
import os
import re
import unittest
from pathlib import Path
from typing import Any

from wrfdb_models.assets import AssetList, Texture

ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = Path(os.environ.get("WRFDB_DATA_DIR") or ROOT.parent / "WRFrontiersDB-Data")

needs_data = unittest.skipUnless((DATA_DIR / "current/Localization").is_dir(), f"no published data at {DATA_DIR}")

CHASSIS = re.compile(r"OBJID_Module::DA_Module_Chassis(\w+)\.\d+")


def load(file: str) -> Any:
    return json.loads((DATA_DIR / file).read_text(encoding="utf-8"))


def assets() -> AssetList:
    """What `apps/textures` lists, with made-up sizes and hashes: the images themselves are 146 MB."""
    image = Texture(width=512, height=512, hash="0" * 16, copies=[128])
    # The Parser lists the engine's images too, but the export has no files of them.
    listed = [path for path in load("current/Image.json") if not path.startswith("/Engine/")]
    return AssetList(textures=dict.fromkeys(listed, image), files={})


def robot_ids() -> dict[str, str]:
    """Old id to new."""
    robots = load("current/Objects/VirtualBot.json")
    if any(robot_id.startswith("VB_") for robot_id in robots):
        return {robot_id: robot_id for robot_id in robots}
    return {
        old: f"VB_{next(m[1] for ref in robot['core_module_refs'] if (m := CHASSIS.fullmatch(ref)))}"
        for old, robot in robots.items()
    }


def write_parsed(folder: Path) -> None:
    """What the Parser writes, as far as this app reads it."""
    ids = robot_ids()
    (folder / "Objects").mkdir(parents=True)
    (folder / "Localization").symlink_to(DATA_DIR / "current/Localization")
    for file in (DATA_DIR / "current/Objects").glob("*.json"):
        text = re.sub(
            r"OBJID_VirtualBot::([\w-]+)", lambda m: "OBJID_VirtualBot::" + ids[m[1]], file.read_text(encoding="utf-8")
        )
        if file.stem == "VirtualBot":
            text = json.dumps({ids[old]: {**robot, "id": ids[old]} for old, robot in json.loads(text).items()})
        (folder / "Objects" / file.name).write_text(text, encoding="utf-8")
