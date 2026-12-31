"""The published data, for the tests that need a clone of it."""

import json
import os
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = Path(os.environ.get("WRFDB_DATA_DIR") or ROOT.parent / "WRFrontiersDB-Data")

needs_data = unittest.skipUnless((DATA_DIR / "current/Objects").is_dir(), f"no published data at {DATA_DIR}")


def load(file: str):
    return json.loads((DATA_DIR / file).read_text(encoding="utf-8"))


def load_objects(type_name: str):
    return load(f"current/Objects/{type_name}.json")
