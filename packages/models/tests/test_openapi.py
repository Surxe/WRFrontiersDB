import unittest

from pydantic import MISSING

from wrfdb_models import MODELS
from wrfdb_models.base import WrfModel
from wrfdb_models.openapi import OPENAPI_FILE, openapi, openapi_text, schemas


class Example(WrfModel):
    always: int
    or_null: int | None = None
    or_absent: int | MISSING = MISSING


class TestSchemas(unittest.TestCase):
    def test_only_a_field_that_can_be_absent_is_optional(self):
        self.assertEqual(schemas([Example])["Example"]["required"], ["always", "or_null"])


class TestOpenapi(unittest.TestCase):
    def test_every_type_has_a_schema_under_its_own_name(self):
        found = openapi()["components"]["schemas"]
        self.assertLessEqual(set(MODELS), set(found))
        # Pydantic gives two models with one name longer names.
        self.assertEqual([name for name in found if "__" in name], [])

    def test_only_open_maps_allow_other_fields(self):
        """The models keep undeclared fields, but no reader may rely on one."""
        found = openapi()["components"]["schemas"]
        self.assertEqual([n for n, s in found.items() if "additionalProperties" in s], ["StatValues"])

    def test_file_is_current(self):
        self.assertTrue(
            OPENAPI_FILE.read_text(encoding="utf-8") == openapi_text(),
            "run `python -m wrfdb_models.openapi`, then `npm run generate -w packages/types`",
        )
