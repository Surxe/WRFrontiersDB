"""The stats of every shoulder at every level, for the Site's shoulder comparison.

Until the cutover the Site reads them from the Parser's Analysis/shoulder_profiles.json.
"""

from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from typing import Any

from wrfdb_common.slugs import Object, ref_to_id

LEVELS = 13
STATS = (
    "Armor",
    "ShieldAmount",
    "ShieldDelayReduction",
    "ShieldRegeneration",
    "RechargeDelay",
    "RechargeTime",
    "DelayAndRechargeTotal",
)
LIGHT_SOCKET = "DA_ModuleSocketType_Weapon.0"
HEAVY_SOCKET = "DA_ModuleSocketType_WeaponHeavy.0"


@dataclass(frozen=True)
class ShoulderProfile:
    """The Site groups shoulders with the same weight and slots."""

    module_id: str
    weight_drain: float
    light_slots: int
    heavy_slots: int
    levels: dict[str, dict[str, float]]
    """`1` to `13`, to stat name to value."""


def shoulder_profiles(modules: Mapping[str, Object]) -> Iterator[ShoulderProfile]:
    for module_id, module in modules.items():
        if "Shoulder" not in module_id or module.get("production_status") != "Ready":
            continue
        levels = module["module_scalars"].get("levels", {})
        constants, variables = levels.get("constants", {}), levels.get("variables", [])
        weight_drain = constants.get("WeightDrain")
        if not weight_drain:
            continue  # a titan's
        sockets = [ref_to_id(s["socket_type_ref"]) for s in module.get("sockets", [])]
        yield ShoulderProfile(
            module_id=module_id,
            weight_drain=weight_drain,
            light_slots=sockets.count(LIGHT_SOCKET),
            heavy_slots=sockets.count(HEAVY_SOCKET),
            levels={str(i + 1): _stats(variables[i] if i < len(variables) else {}, constants) for i in range(LEVELS)},
        )


def _stats(level: Mapping[str, Any], constants: Mapping[str, Any]) -> dict[str, float]:
    return {stat: round(level.get(stat, constants.get(stat, 0.0)), 5) for stat in STATS}
