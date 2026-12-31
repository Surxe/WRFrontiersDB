/**
 * The four-legged chassis's Pneumatic Vault (`USManeuverAbility`) entry in
 * `Objects/Ability.json` (4L-2, findings/4l-2-vault-2026-12-28.md): held
 * Left Shift. Cooked data omits a field equal to the C++ default, so an
 * absent one is the constructor's value (`0x14530db90`,
 * findings/static-4l-2026-12-15.md B.1), listed in `defaulted`. The
 * Blueprint `BP_Ability_Maneuverability` sets none.
 *
 * The chassis lists its abilities in `CharacterModule.json`
 * `abilities_refs`; the Vault is the one with `LevitationHeight`
 * (chassis_abilities.ts).
 */

type Raw = Record<string, unknown>;

/** `USManeuverAbility` constructor defaults (`0x14530db90`). */
export const VAULT_CPP_DEFAULTS = {
  LevitationHeight: 100,
  AccelerationForce: 9000,
  CompensationPower: 0.5,
  DragDownForce: 6000,
  MaxVelocityHorizontal: 6000,
  MaxVelocityAbsolute: 10000,
  MaxDurationInSeconds: 50,
  DragCoefficientX: 0.02,
  DragCoefficientY: 0.03,
  FuelUsagePerSecond: 1,
  MinFuelRequired: 1,
} as const;

/** `MinMaxVerticalAngleToFullImpulse`'s default, degrees. */
const VERTICAL_ANGLE_DEFAULT = { min: 35, max: 45 } as const;

export interface VaultData {
  /** The ability entry's id, for labels. */
  id: string;
  /** `+0x438`, cm: below this floor distance a start adds a 1 cm/s hop.
   * Nothing holds the robot at this height. */
  levitationHeight: number;
  /** `+0x43c`: the push along the direction, cm/s^2 (its impulse is
   * multiplied by 100, the Mass it is divided by). */
  accelerationForce: number;
  /** `+0x440`: the exponent that fades the push near the top speed. */
  compensationPower: number;
  /** `+0x444`: the pull down while rising near a floor. */
  dragDownForce: number;
  /** `+0x448`, cm/s: the push's target speed and the 2D cap. */
  maxVelocityHorizontal: number;
  /** `+0x44c`, cm/s: no push at or above this 3D speed. */
  maxVelocityAbsolute: number;
  /** `+0x450`, s. */
  maxDurationInSeconds: number;
  /** `+0x454`: the brake on a velocity opposing the direction. */
  dragCoefficientX: number;
  /** `+0x458`: the lateral drag. */
  dragCoefficientY: number;
  /** `+0x460`, degrees of climb: full push up to `min`, none from `max`. */
  verticalAngleToFullImpulse: { min: number; max: number };
  /** `+0x470`. */
  fuelUsagePerSecond: number;
  /** `+0x474`: only the game's HUD reads it (`0x1455dc600`); the Vault
   * starts without it. */
  minFuelRequired: number;
  /** Fields absent from the entry, taken from the C++ constructor. */
  defaulted: string[];
}

/** The Vault's values from its ability entry's `detail`. */
export function parseVault(id: string, detail: Raw): VaultData {
  const where = `Ability.json ${id}.detail`;
  const defaulted: string[] = [];
  const num = (field: keyof typeof VAULT_CPP_DEFAULTS): number => {
    const value = detail[field];
    if (value === undefined) {
      defaulted.push(field);
      return VAULT_CPP_DEFAULTS[field];
    }
    if (typeof value !== 'number' || !Number.isFinite(value))
      throw new Error(`${where}.${field}: not a number`);
    return value;
  };
  // No chassis stores it in this build, so its exported shape is unknown.
  if (detail.MinMaxVerticalAngleToFullImpulse !== undefined)
    throw new Error(
      `${where}.MinMaxVerticalAngleToFullImpulse: stored, but no build had it when this was written`
    );
  defaulted.push('MinMaxVerticalAngleToFullImpulse');
  return {
    id,
    levitationHeight: num('LevitationHeight'),
    accelerationForce: num('AccelerationForce'),
    compensationPower: num('CompensationPower'),
    dragDownForce: num('DragDownForce'),
    maxVelocityHorizontal: num('MaxVelocityHorizontal'),
    maxVelocityAbsolute: num('MaxVelocityAbsolute'),
    maxDurationInSeconds: num('MaxDurationInSeconds'),
    dragCoefficientX: num('DragCoefficientX'),
    dragCoefficientY: num('DragCoefficientY'),
    verticalAngleToFullImpulse: { ...VERTICAL_ANGLE_DEFAULT },
    fuelUsagePerSecond: num('FuelUsagePerSecond'),
    minFuelRequired: num('MinFuelRequired'),
    defaulted,
  };
}
