import os
import unittest
from unittest import mock

os.environ["SHOULD_PARSE"] = "false"
os.environ.setdefault("EXPORT_DIR", "/tmp/test_export")
os.environ.setdefault("OUTPUT_DIR", "/tmp/test_output")


from wrfdb_parser.parse.parsers import module as module_parser  # noqa: E402


class TestModuleAbilityScalars(unittest.TestCase):
    """abilities_scalars[i] must stay aligned with the character module's abilities_refs[i]."""

    def _parse(self, parsed_scalars):
        module = module_parser.Module.__new__(module_parser.Module)
        module.id = "DA_Module_ChassisTest.2"
        elems = [{"ObjectPath": f"elem{i}"} for i in range(len(parsed_scalars))]
        with (
            mock.patch.object(module_parser, "asset_to_data", side_effect=lambda elem: elem),
            mock.patch.object(module_parser.Module, "_p_scalars", side_effect=parsed_scalars),
        ):
            module._p_ability_scalars(elems)
        return module.abilities_scalars

    def test_empty_scaler_keeps_its_index(self):
        # e.g. a chassis whose first ability scaler only holds bAllowStatsReporting
        charge_regen = {"default_scalars": {"ChargeRegenDuration": 20.0}}
        self.assertEqual(self._parse([{}, charge_regen]), [{}, charge_regen])

    def test_scaler_without_properties_keeps_its_index(self):
        # _p_scalars returns None for a struct without 'Properties'
        charge_regen = {"default_scalars": {"ChargeRegenDuration": 20.0}}
        self.assertEqual(self._parse([None, charge_regen]), [{}, charge_regen])


if __name__ == "__main__":
    unittest.main()
