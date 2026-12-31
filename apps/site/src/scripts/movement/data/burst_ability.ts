/**
 * The monowheel's Throttle Burst (`USNitroAbility`) entry in
 * `Objects/Ability.json` (MW-2, findings/static-mw2-2026-12-15.md B): held
 * Left Shift.
 *
 * Its first six fields differ from the Blueprint `BP_Ability_Nitro_C`'s own
 * (x1.5, x5), which a missing field would mean and this data does not carry:
 * they are required. The last four are stored by neither, so an absent one
 * is the constructor's value (`0x14530dd70`), listed in `defaulted`.
 *
 * The burst is the ability with `MaxSpeedMultiplier` (chassis_abilities.ts).
 */

type Raw = Record<string, unknown>;

/** `USNitroAbility` constructor defaults (`0x14530dd70`) of the fields no
 * asset stores. */
export const BURST_CPP_DEFAULTS = {
  ReactivationCooldown: 1,
  bEnableMonowheelTakeoff: true,
  bOverrideWalkableFloorAngle: true,
  WalkableFloorAngleOverride: 85,
} as const;

export interface BurstData {
  /** The ability entry's id, for labels. */
  id: string;
  /** `+0x438`: Multiply on MaxSpeedChannel. */
  maxSpeedMultiplier: number;
  /** `+0x43c`: Multiply on MaxAccelerationChannel. */
  maxAccelerationMultiplier: number;
  /** `+0x440`: Multiply on RotationRateYawChannel. */
  rotationRateYawMultiplier: number;
  /** `+0x444`. */
  fuelUsagePerSecond: number;
  /** `+0x448`: fuel it needs to start. */
  minFuelRequired: number;
  /** `+0x44c`, s, from its end. */
  reactivationCooldown: number;
  /** `+0x450`: the monowheel may take off while it runs. */
  enableMonowheelTakeoff: boolean;
  /** `+0x451`, `+0x454`: the walkable floor angle while it runs, degrees
   * (null: not overridden). */
  walkableFloorAngle: number | null;
  /** Fields absent from the entry, taken from the C++ constructor. */
  defaulted: string[];
}

/** The burst's values from its ability entry's `detail`. */
export function parseBurst(id: string, detail: Raw): BurstData {
  const where = `Ability.json ${id}.detail`;
  const defaulted: string[] = [];
  const num = (field: string): number => {
    const value = detail[field];
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new Error(`${where}.${field}: missing or not a number`);
    return value;
  };
  const absent = (field: keyof typeof BURST_CPP_DEFAULTS): boolean => {
    if (detail[field] !== undefined) return false;
    defaulted.push(field);
    return true;
  };
  const numOr = (
    field: 'ReactivationCooldown' | 'WalkableFloorAngleOverride'
  ): number => (absent(field) ? BURST_CPP_DEFAULTS[field] : num(field));
  const flagOr = (
    field: 'bEnableMonowheelTakeoff' | 'bOverrideWalkableFloorAngle'
  ): boolean => {
    if (absent(field)) return BURST_CPP_DEFAULTS[field];
    const value = detail[field];
    if (typeof value !== 'boolean')
      throw new Error(`${where}.${field}: not a boolean`);
    return value;
  };
  const angle = numOr('WalkableFloorAngleOverride');
  return {
    id,
    maxSpeedMultiplier: num('MaxSpeedMultiplier'),
    maxAccelerationMultiplier: num('MaxAccelerationMultiplier'),
    rotationRateYawMultiplier: num('RotationRateYawMultiplier'),
    fuelUsagePerSecond: num('FuelUsagePerSecond'),
    minFuelRequired: num('MinFuelRequired'),
    reactivationCooldown: numOr('ReactivationCooldown'),
    enableMonowheelTakeoff: flagOr('bEnableMonowheelTakeoff'),
    walkableFloorAngle: flagOr('bOverrideWalkableFloorAngle') ? angle : null,
    defaulted,
  };
}
