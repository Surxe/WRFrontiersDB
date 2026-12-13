"""Repos: the apps come from this checkout, Data from REPOS_DIR."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT_DIR / "src"))

from repos import Repos  # noqa: E402

APPS = ROOT_DIR.parent


class ReposTests(unittest.TestCase):
    def test_apps_come_from_this_checkout(self):
        repos = Repos(wrf_root=Path("/wrf"), repos_dir=Path("/repos"))
        self.assertEqual(repos.exporter_dir, APPS / "exporter")
        self.assertEqual(repos.parser_dir, APPS / "parser")
        self.assertEqual(repos.site_dir, APPS / "site")
        self.assertEqual(repos.news_scraper_dir, APPS / "news-scraper")
        self.assertTrue((repos.parser_dir / "src" / "run.py").is_file())

    def test_data_still_comes_from_repos_dir(self):
        repos = Repos(wrf_root=Path("/wrf"), repos_dir=Path("/repos"))
        self.assertEqual(repos.data_dir, Path("/repos/WRFrontiersDB-Data"))

    def test_apps_dir_can_be_overridden(self):
        repos = Repos(wrf_root=Path("/wrf"), repos_dir=Path("/repos"), apps_dir=Path("/x"))
        self.assertEqual(repos.site_dir, Path("/x/site"))


if __name__ == "__main__":
    unittest.main()
