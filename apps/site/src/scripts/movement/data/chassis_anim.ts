/**
 * A chassis's animation settings, from the parsed data: its animation
 * Blueprint's class defaults merged over `ABP_Master_Chassis`
 * (`ChassisAnimation.json`, the Parser's chassis_animation.py), reached by
 * `CharacterModule.json` `chassis_animation_ref`.
 *
 * A property no Blueprint sets is missing from the data and has the native
 * class's constructor value (NATIVE below): the only values written here.
 *
 * Curves are kept in the export's shape and evaluated by rich_curve.ts.
 */
import { Reader, type Raw, type XYZ } from './anim_reader';
import { legSettings, type LegSettings } from './leg_anim';
import type { RichCurve } from './rich_curve';

/** `SPelvisSpringSettings`, per world axis. */
export interface PelvisSpringSettings {
  stiffness: XYZ;
  damping: XYZ;
  mass: XYZ;
  /** `PelvisLeanAngleMultiplier`: X scales roll, Y pitch. */
  lean: XYZ;
}

/** A jump reaction's settings: `GroundJumpSettings` (the Jump Jet) or
 * `InAirJumpSettings` (a multi-jump in the air). */
export interface JumpReactionSettings {
  duration: number;
  /** `PelvisJumpAddition`, cm. */
  scale: number;
  /** `JumpingZPelvisTrajectory` (`Curve_Jump_Animation_Float`). */
  zCurve: RichCurve;
  /** `JumpingXPelvisTrajectory`: empty for every two-legged chassis. */
  xCurve: RichCurve;
  /** `JumpFootsLiftOffRatio`: the feet stay planted until the jump's
   * progress over this is this (legs/jumps.ts). */
  liftOffRatio: number;
  /** `JetpackFXTurnOffTime`, s. */
  turnOffTime: number;
  /** `JumpEngineFXTimeRatio`. */
  burstRatio: number;
}

export interface ChassisAnimSettings {
  /** The animation class (for the details list). */
  animClass: string;
  /** `MinMaxPelvisMovementCounterOffset`, cm. */
  minMaxPelvisOffset: number;
  walking: PelvisSpringSettings;
  flying: PelvisSpringSettings;
  /** `FlyStateBlendTime`, s. */
  flyStateBlendTime: number;
  /** `DragDownToFootsClamp`, cm. */
  dragDownToFootsClamp: number;
  /** `WalkStepLengthMax`, cm (a double in the class). */
  walkStepLengthMax: number;
  /** `MaxWalkingSpeed`, cm/s: where the legs start to run. The animation's
   * own, not the chassis's max speed. */
  maxWalkingSpeed: number;
  /** `RunningExtraMaxSpeedMultiplier`. */
  runningExtraMaxSpeedMultiplier: number;
  /** `PelvisRollPitchAngleDependingOnSurfaceAngleScaling` X (roll) and Y
   * (pitch). */
  surfaceRollCurve: RichCurve;
  surfacePitchCurve: RichCurve;
  /** The Jump Jet's reaction (key 0). */
  groundJump: JumpReactionSettings;
  /** A mid-air multi-jump's (any other key); no MVP chassis has one. */
  inAirJump: JumpReactionSettings;
  /** The leg stepping's; null on four legs, whose stepping is not ported. */
  legs: LegSettings | null;
}

/** The settings of a chassis whose legs can be stepped. */
export type SteppedAnimSettings = ChassisAnimSettings & { legs: LegSettings };

/** `settings`, checked to have the leg stepping's. */
export function steppedAnim(
  settings: ChassisAnimSettings
): SteppedAnimSettings {
  if (!settings.legs)
    throw new Error(`${settings.animClass}: no leg stepping (four legs)`);
  return settings as SteppedAnimSettings;
}

/** The parsed tables the settings come from. */
export interface ChassisAnimTables {
  /** `Objects/CharacterModule.json`. */
  characterModules: Raw;
  /** `Objects/ChassisAnimation.json`. */
  chassisAnimations: Raw;
}

/** `USMasterChassisAnimInstance`'s constructor (`0x145161f80`), for what
 * no Blueprint of a chassis sets. The four-legged class's (`0x1450eb420`)
 * calls it and changes none of these. */
const NATIVE = {
  fly_state_blend_time: 1.65, // 0x1451622e4
  drag_down_to_foots_clamp: 300, // 0x1451620dd
  walk_step_length_max: 1000, // 0x1451620c2
  max_walking_speed: 2300, // 0x14516222d
  running_extra_max_speed_multiplier: 1, // 0x145162313
} as const;

/** The same constructor's flying pelvis spring (`+0xd90`, `+0xda8`): no
 * four-legged Blueprint sets its mass or lean. */
const NATIVE_FLYING = {
  mass: { X: Math.fround(0.6), Y: Math.fround(0.6), Z: Math.fround(0.1) },
  lean_angle_multiplier: { X: 1, Y: 1, Z: 1 },
} as const;

const REF_PREFIX = 'OBJID_ChassisAnimation::';

/** The jump settings' constructor values (`0x145161ad9` on). */
const JUMP_LIFT_OFF_RATIO = 0.5;
const JUMP_TURN_OFF_TIME = 1.5;
const JUMP_BURST_RATIO = 0.5;

const pelvisSpring = (r: Reader): PelvisSpringSettings => ({
  stiffness: r.xyz('stiffness'),
  damping: r.xyz('damping'),
  mass: r.xyz('mass'),
  lean: r.xyz('lean_angle_multiplier'),
});

const jumpReaction = (r: Reader): JumpReactionSettings => ({
  duration: r.number('duration'),
  scale: r.number('pelvis_addition'),
  zCurve: r.curve('z_trajectory'),
  xCurve: r.curve('x_trajectory'),
  liftOffRatio: r.number('feet_lift_off_ratio', JUMP_LIFT_OFF_RATIO),
  turnOffTime: r.number('jets_turn_off_time', JUMP_TURN_OFF_TIME),
  burstRatio: r.number('jets_burst_ratio', JUMP_BURST_RATIO),
});

/** `BP_Module_Loki_Chassis.0` -> `Loki`; a suffixed id keeps its suffix
 * (`BP_Module_Spider_Chassis_V2.0` -> `Spider_V2`). */
export function chassisName(chassisId: string): string | null {
  const m = /^BP_Module_(.+)_Chassis(_V\d+)?\.\d+$/.exec(chassisId);
  return m ? m[1] + (m[2] ?? '') : null;
}

/**
 * The animation settings of a two-legged or four-legged chassis id. Fails
 * loudly for any other, and for data from before the Parser carried them.
 */
export function chassisAnimSettings(
  chassisId: string,
  { characterModules, chassisAnimations }: ChassisAnimTables
): ChassisAnimSettings {
  const module = characterModules[chassisId] as
    | { chassis_animation_ref?: unknown }
    | undefined;
  const ref = module?.chassis_animation_ref;
  if (typeof ref !== 'string' || !ref.startsWith(REF_PREFIX))
    throw new Error(
      `CharacterModule.json ${chassisId}: no chassis_animation_ref`
    );
  const id = ref.slice(REF_PREFIX.length);
  const raw = chassisAnimations[id] as Raw | undefined;
  if (!raw)
    throw new Error(`ChassisAnimation.json ${id}: missing from the data`);
  const r = new Reader(raw, `ChassisAnimation.json ${id}`);
  // One foot pair is the master class, two the four-legged one.
  const feet = raw.foot_pairs;
  const pairs = Array.isArray(feet) ? feet.length : 0;
  if (pairs !== 1 && pairs !== 2)
    throw new Error(`${r.where}: neither two legs nor four (foot_pairs)`);
  const surface = r.struct('pelvis_surface_angle');
  const native = (key: keyof typeof NATIVE) => r.number(key, NATIVE[key]);
  return {
    animClass: id.replace(/\.\d+$/, '_C'),
    minMaxPelvisOffset: r.number('min_max_pelvis_movement_counter_offset'),
    walking: pelvisSpring(r.struct('walking_pelvis_spring')),
    flying: pelvisSpring(
      r.struct('flying_pelvis_spring', pairs === 2 ? NATIVE_FLYING : {})
    ),
    flyStateBlendTime: native('fly_state_blend_time'),
    dragDownToFootsClamp: native('drag_down_to_foots_clamp'),
    walkStepLengthMax: native('walk_step_length_max'),
    maxWalkingSpeed: native('max_walking_speed'),
    runningExtraMaxSpeedMultiplier: native(
      'running_extra_max_speed_multiplier'
    ),
    surfaceRollCurve: surface.curve('x'),
    surfacePitchCurve: surface.curve('y'),
    groundJump: jumpReaction(r.struct('ground_jump')),
    inAirJump: jumpReaction(r.struct('in_air_jump')),
    legs: pairs === 1 ? legSettings(r) : null,
  };
}
