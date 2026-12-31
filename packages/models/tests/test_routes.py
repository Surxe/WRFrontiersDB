import re
import unittest
from pathlib import Path

from wrfdb_models import MODELS
from wrfdb_models.routes import FIXED_PAGES, ROUTES, old_folder, page_path

PAGES_DIR = Path(__file__).resolve().parents[3] / "apps" / "site" / "src" / "pages"


class TestRoutes(unittest.TestCase):
    def test_every_type_has_a_model(self):
        self.assertLessEqual(set(ROUTES), set(MODELS))

    def test_folders_are_those_of_the_site(self):
        """Holds before and after the Site's folders change to hyphens."""
        pages = [*PAGES_DIR.glob("*/[[]slug].astro"), *PAGES_DIR.glob("*/[[]id].astro")]
        self.assertEqual(sorted(ROUTES.values()), sorted(p.parent.name.replace("_", "-") for p in pages))

    def test_fixed_pages_are_those_of_the_site(self):
        found = {}
        for type_name, folder in ROUTES.items():
            pages = [p for name in {folder, folder.replace("-", "_")} for p in (PAGES_DIR / name).glob("*.astro")]
            slugs = {p.stem for p in pages if not p.stem.startswith("[")}
            for page in pages:
                if page.stem not in ("[slug]", "[id]") and page.stem.startswith("["):
                    slugs |= set(re.findall(r"params: \{ \w+: '([^']+)' \}", page.read_text(encoding="utf-8")))
            if slugs:
                found[type_name] = slugs
        self.assertEqual(FIXED_PAGES, found)

    def test_page_path_ends_in_a_slash(self):
        self.assertEqual(page_path("ModuleGroup", "supply-gear"), "/module-groups/supply-gear/")

    def test_old_folder_has_underscores(self):
        self.assertEqual(old_folder("PilotTalentType"), "pilot_talent_types")
        self.assertEqual(old_folder("VirtualBot"), "robots")


if __name__ == "__main__":
    unittest.main()
