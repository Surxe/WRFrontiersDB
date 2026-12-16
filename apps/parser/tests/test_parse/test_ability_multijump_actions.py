import os
import sys
import types
import unittest
from unittest import mock

os.environ['SHOULD_PARSE'] = 'false'
os.environ.setdefault('EXPORT_DIR', '/tmp/test_export')
os.environ.setdefault('OUTPUT_DIR', '/tmp/test_output')

src_path = os.path.join(os.path.dirname(__file__), '..', '..', 'src')
parse_path = os.path.join(src_path, 'parse')
# Parsers import both 'parsers.*' and 'parse.parsers.*'. As in run.py, 'parse' must be
# the src/parse package, not src/parse/parse.py (which wins once src/parse is on sys.path)
if not hasattr(sys.modules.get('parse'), '__path__'):
    parse_pkg = types.ModuleType('parse')
    parse_pkg.__path__ = [parse_path]
    sys.modules['parse'] = parse_pkg
sys.path.insert(0, src_path)
sys.path.insert(0, parse_path)

import utils  # noqa: E402
from parsers import ability as ability_parser  # noqa: E402

KUMO = "/Game/Sparrow/Modules/Armor/Kumo/BP_Module_Kumo_Chassis"
CURVES = "/Game/Sparrow/Mechanics/MovementCurves"
GROUND_CURVE = f"{CURVES}/Curve_DoubleJumpAcceleration_Float.0"
FLY_CURVE = f"{CURVES}/Curve_DoubleJumpAccelerationFly_Float.0"


def ref(path):
    return {"ObjectName": "irrelevant", "ObjectPath": path}


def key(time, value):
    return {"InterpMode": "RCIM_Linear", "TangentMode": "RCTM_Auto", "TangentWeightMode": "RCTWM_WeightedNone",
            "Time": time, "Value": value, "ArriveTangent": 0.0, "ArriveTangentWeight": 0.0,
            "LeaveTangent": 0.0, "LeaveTangentWeight": 0.0}


def curve(*keys):
    return {"Keys": [key(t, v) for t, v in keys]}


GROUND_FORCE = curve((0.0, 750000.0))
FLY_INLINE_START = curve((-5000.0, 700000.0), (-10.2, 300000.0), (5000.0, 0.0))
FLY_FORCE = curve((-5000.0, 1500000.0), (0.0, 600000.0), (1000.0, 600000.0), (4500.0, 0.0))
GROUND_CURVE_ASSET = curve((0.1, 0.0))
FLY_CURVE_ASSET = curve((-5000.0, 0.0), (0.0, 0.0), (5000.0, 0.0))

# Shaped like the 2026-11-05 export: Kumo's chassis Blueprint holds both actions in the same file
# (no Template); the in-air start curve stores an ExternalCurve beside unused inline keys.
EXPORT = {
    f"{KUMO}.44": {"Type": "SMultiJumpImpulseAction", "Name": "SMultiJumpImpulseAction_0", "Properties": {
        "StartImpulseDependedOnVerticalVelocity": {"ExternalCurve": ref(GROUND_CURVE)},
        "ContinuousForceDependOnVerticalVelocity": {"EditorCurveData": GROUND_FORCE},
        "Duration": 0.4, "FuelUsageOnStart": 4.0, "FuelUsagePerSecond": 0.0}},
    f"{KUMO}.45": {"Type": "SMultiJumpImpulseAction", "Name": "SMultiJumpImpulseAction_1", "Properties": {
        "StartImpulseDependedOnVerticalVelocity": {"EditorCurveData": FLY_INLINE_START, "ExternalCurve": ref(FLY_CURVE)},
        "ContinuousForceDependOnVerticalVelocity": {"EditorCurveData": FLY_FORCE},
        "Duration": 0.7, "FuelUsageOnStart": 6.0, "FuelUsagePerSecond": 0.0}},
    # A chassis action made from Kumo's in-air action that changes only its duration
    f"{KUMO}.90": {"Type": "SMultiJumpImpulseAction", "Name": "SMultiJumpImpulseAction_2",
                   "Template": ref(f"{KUMO}.45"), "Properties": {"Duration": 0.5}},
    # ... and one that swaps only its start curve for an inline one
    f"{KUMO}.91": {"Type": "SMultiJumpImpulseAction", "Name": "SMultiJumpImpulseAction_3",
                   "Template": ref(f"{KUMO}.45"), "Properties": {
                       "StartImpulseDependedOnVerticalVelocity": {"EditorCurveData": curve((0.0, 1.0))}}},
    # An action that stores nothing: every field at the C++ default
    f"{KUMO}.92": {"Type": "SMultiJumpImpulseAction", "Name": "SMultiJumpImpulseAction_4"},
    # A stale index pointing at something else
    f"{KUMO}.93": {"Type": "SFloatChannel", "Name": "CooldownChannel"},
    GROUND_CURVE: {"Type": "CurveFloat", "Properties": {"FloatCurve": GROUND_CURVE_ASSET}},
    FLY_CURVE: {"Type": "CurveFloat", "Properties": {"FloatCurve": FLY_CURVE_ASSET}},
}


def lookup(asset_or_path):
    path = asset_or_path["ObjectPath"] if isinstance(asset_or_path, dict) else asset_or_path
    if path not in EXPORT:
        raise FileNotFoundError(path)
    return EXPORT[path]


class TestMultiJumpImpulseActions(unittest.TestCase):
    """Glide Thrusters' GroundAction / InAirAction, followed into the same export."""

    def _parse(self, path):
        ability = ability_parser.Ability.__new__(ability_parser.Ability)
        ability.id = "BP_Module_Kumo_Chassis.2"
        with mock.patch.object(ability_parser, "asset_to_data", side_effect=lookup), \
                mock.patch.object(utils, "asset_path_to_data", side_effect=lookup):
            return ability._p_multi_jump_impulse_action(ref(path))

    def test_kumo_ground_action(self):
        self.assertEqual(self._parse(f"{KUMO}.44"), {
            "StartImpulseDependedOnVerticalVelocity": {
                "curve_ref": "Curve_DoubleJumpAcceleration_Float.0", "EditorCurveData": GROUND_CURVE_ASSET},
            "ContinuousForceDependOnVerticalVelocity": {"EditorCurveData": GROUND_FORCE},
            "Duration": 0.4, "FuelUsageOnStart": 4.0, "FuelUsagePerSecond": 0.0, "NumCharges": 0,
        })

    def test_kumo_in_air_start_curve_is_the_external_curve(self):
        action = self._parse(f"{KUMO}.45")
        self.assertEqual(action["StartImpulseDependedOnVerticalVelocity"], {
            "curve_ref": "Curve_DoubleJumpAccelerationFly_Float.0", "EditorCurveData": FLY_CURVE_ASSET})
        self.assertEqual(action["ContinuousForceDependOnVerticalVelocity"], {"EditorCurveData": FLY_FORCE})
        self.assertEqual({k: action[k] for k in ("Duration", "FuelUsageOnStart", "FuelUsagePerSecond", "NumCharges")},
                         {"Duration": 0.7, "FuelUsageOnStart": 6.0, "FuelUsagePerSecond": 0.0, "NumCharges": 0})

    def test_one_field_overlaid_on_the_archetype(self):
        action = self._parse(f"{KUMO}.90")
        self.assertEqual(action, dict(self._parse(f"{KUMO}.45"), Duration=0.5))

    def test_overlaid_curve_replaces_the_archetype_curve_whole(self):
        action = self._parse(f"{KUMO}.91")
        # no curve_ref left over from the archetype's ExternalCurve
        self.assertEqual(action["StartImpulseDependedOnVerticalVelocity"], {"EditorCurveData": curve((0.0, 1.0))})
        self.assertEqual(action["ContinuousForceDependOnVerticalVelocity"], {"EditorCurveData": FLY_FORCE})
        self.assertEqual(action["Duration"], 0.7)

    def test_unset_fields_take_the_cpp_defaults(self):
        warnings = []
        handler_id = ability_parser.logger.add(lambda m: warnings.append(m), level="WARNING")
        try:
            action = self._parse(f"{KUMO}.92")
        finally:
            ability_parser.logger.remove(handler_id)
        self.assertEqual(action, {"Duration": 1.0, "FuelUsageOnStart": 1.0, "FuelUsagePerSecond": 1.0, "NumCharges": 0})
        self.assertEqual(len(warnings), 2)

    def test_missing_object_raises(self):
        with self.assertRaises(FileNotFoundError):
            self._parse(f"{KUMO}.99")

    def test_reference_to_another_type_raises(self):
        with self.assertRaises(ValueError):
            self._parse(f"{KUMO}.93")


if __name__ == '__main__':
    unittest.main()
