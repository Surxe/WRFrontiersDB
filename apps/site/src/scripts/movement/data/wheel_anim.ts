/**
 * The monowheel's animation settings (`USMonowheelChassisAnimInstance`;
 * Helios), from `ChassisAnimation.json`. Its class has no feet: the native
 * code springs the wheels, the chassis and the pelvis
 * (rules/mesh_pose/wheels/, findings/mw-4-wheel-anim-2027-01-01.md).
 *
 * What the Blueprint leaves out has the native constructor's value
 * (`0x145190b50`), the only numbers written here. A pair is (x, y): a
 * range, "stiffness, damping" or "growing, fading", as its name says.
 */
import type { Raw } from './anim_reader';

type Pair = readonly [number, number];
type Triple = readonly [number, number, number];

/** cm, degrees, s. Keys are the Blueprint's names. */
const NATIVE = {
  PelvisAccelerationForFullTravelRatio: 0.65,
  PelvisMaxTranslationAcceleration: [650, 650, 1200] as Triple,
  ChassisAxleAlignmentDeadZoneDegrees: 0.25,
  ChassisAxleAlignmentInterpSpeed: 8,
  SupportFrameRotationStiffnessDamping: [8, 0.85] as Pair,
  WheelAirborneSpinBlendOutSpeed: 3,
  WheelContactPointFilterSpeed: 20,
  WheelContactNormalFilterSpeed: 20,
  WheelContactMissGraceSeconds: 0.05,
  WheelSurfaceRollingBlendSpeed: 6,
  TurnArcStartSpeed: 100,
  TurnArcFullSpeed: 500,
  TurnArcFullYawRateDegreesPerSecond: 35,
  TurnArcResponseDistance: 250,
  TurnArcSteeringResponseDistance: 75,
  TurnArcMaxSteeringAngleDegrees: 14,
  WheelTravelAlignmentMaxYawDegrees: 18,
  WheelTravelAlignmentSpeedRange: [100, 500] as Pair,
  BrakeCarveDecelerationRatioRange: [0.1, 0.8] as Pair,
  BodyHeaveTerrainRecoverySpeed: 4,
  GroundHeightFollowSpringStiffnessDamping: [25, 1] as Pair,
  GroundHeightFollowMaxSpeed: 4000,
  GroundHeightFollowMaxAcceleration: 2400,
  GroundHeightTravelSoftZoneFraction: 0.35,
  GroundHeightWheelMaxPenetrationRatio: 0.08,
  GroundHeightChassisWheelFollowAlpha: 0.65,
  BodyHeaveFullLandingSpeed: 1000,
  TurnInPlaceYawRateRange: [1.5, 35] as Pair,
  TurnInPlaceFullPlanarSpeed: 100,
  TurnInPlaceMaxPlanarSpeed: 800,
  TurnInPlaceAnglesDegrees: [4.5, 6, 2] as Triple,
  TurnInPlaceSpringStiffnessDamping: [8, 0.95] as Pair,
  FlightBodyLeanDegrees: [14, 10] as Pair,
  FlightVerticalLeanDegrees: [6, 10] as Pair,
  FlightFullPlanarSpeed: 1200,
  FlightWheelTuckDegrees: 9,
  FlightPoseBlendSpeeds: [6, 8] as Pair,
  WingFullInput: [15, 45] as Pair,
  WingPitchResponseDegrees: [5, 7, -3] as Triple,
  WingRollResponseDegrees: [4, 11, -5] as Triple,
  WingTurnResponseDegrees: [45, 28, 14] as Triple,
  WingTurnEntryInfluence: 0.45,
  WingResponseSpeeds: [10, 6] as Pair,
  WingLimitSoftZoneFraction: 0.35,
  TransientIntegrationResetDeltaSeconds: 0.25,
} as const;

/** What Helios's Blueprint sets: no default, so that a patch that drops
 * one shows. */
const SET = {
  MinMaxPelvisMovementCounterOffset: 0,
  PelvisVerticalTravelMultiplier: 0,
  PelvisMaxTranslationSpeed: 3,
  PelvisLeanStabilityLimitDegrees: 2,
  PelvisWheelFollowAlpha: 3,
  PelvisWheelFollowMaxDistance: 3,
  ChassisSpringStiffness: 0,
  ChassisSpringDamping: 0,
  ChassisMaxDistanceFromPelvis: 0,
  ChassisDistanceConstraintSoftZoneFraction: 0,
  ChassisWheelFollowAlpha: 3,
  ChassisWheelFollowDeadZone: 3,
  ChassisWheelFollowPositiveMaxDistance: 3,
  ChassisWheelFollowNegativeMaxDistance: 3,
  ChassisWheelFollowSoftZoneFraction: 0,
  ChassisWheelFollowStiffnessDamping: 2,
  ChassisAxleAlignmentMaxCorrectionDegrees: 0,
  SupportFrameOrientationAlpha: 0,
  SupportFrameMaxPitchDegrees: 0,
  SupportFrameMaxRollDegrees: 0,
  SupportFrameRotationSoftZoneFraction: 0,
  WheelSpringStiffness: 0,
  WheelSpringDamping: 0,
  WheelAirborneDroopDistance: 0,
  WheelRadiusOverride: 0,
  WheelMaxDistanceFromChassis: 0,
  WheelDistanceConstraintSoftZoneFraction: 0,
  WheelOverloadLiftCompliance: 0,
  WheelOverloadLiftMaxAngleDegrees: 0,
  WheelIdleLockSpeedThreshold: 0,
  WheelsDistanceMinSpeed: 0,
  WheelsDistanceMaxSpeed: 0,
  WheelAdditionalPelvisLeanMultiplier: 0,
  WheelFullDynamicLeanSpeed: 0,
  TurnArcMaxCenterOffset: 0,
  TurnArcOuterTyreOvershoot: 0,
  TurnArcOuterWheelLocalYOffset: 0,
  TurnEntrySteeringYawDegrees: 0,
  TurnEntrySpeedRange: 2,
  TurnEntryIntentRange: 2,
  TurnEntryResponseSpeeds: 2,
  BrakeCarveSpeedRange: 2,
  BrakeCarveWheelAnglesDegrees: 2,
  BrakeCarveMaxTotalWheelYawDegrees: 0,
  BrakeCarveBodyRollInfluence: 0,
  BrakeCarveChassisCompressionDistance: 0,
  BrakeCarveBlendSpeeds: 2,
  DriveLoadStartSpeedDelta: 0,
  DriveLoadFullSpeedDelta: 0,
  DriveLoadSpringStiffnessDamping: 2,
  DriveLoadChassisCompressionDistance: 0,
  DriveLoadCatchLiftRatio: 0,
  DriveLoadChassisRollDegrees: 0,
  DriveLoadBodyPitchDegrees: 0,
  DriveLoadBodyCompressionAlpha: 0,
  BodyHeaveTravel: 3,
  TorsoSuspensionTransferAlpha: 0,
  TorsoSuspensionTransferMaxDistance: 0,
  BodyHeaveTerrainResponse: 0,
  GroundHeightBodyTravel: 2,
  GroundHeightWheelModuleTravel: 2,
  BodyHeaveAirborneExtension: 0,
  BodyHeaveFullAirborneSpeed: 0,
  BodyHeaveLandingImpulse: 0,
  BodyHeaveSpringStiffnessDamping: 2,
  WingPresentationAlpha: 0,
  WingDeployDegrees: 2,
  TorsoRotationStiffnessDamping: 2,
  TorsoRotationFromChassisInfluence: 0,
} as const;

/** Settings that turn a part of the code on that Helios leaves off. Not
 * ported: a value other than this one is an error, not a silent gap. */
const OFF: Readonly<Record<string, number>> = {
  TurnEntryLeadDistance: 0,
  MaxCapsuleAngularSpeedDegreesPerSecond: 0,
  DriveLoadCadenceAmplitude: 0,
  WheelsRollMinSpeed: 0,
  WheelsRollMaxSpeed: 0,
  WheelsDriftToMaxStateMultiplier: 0,
  WheelInitialRollOffsetDegrees: 0,
};

type Widen<T> = T extends number
  ? number
  : T extends { length: 2 }
    ? Pair
    : Triple;
type Shape<T> = T extends 0 ? number : T extends 2 ? Pair : Triple;

export type WheelAnimValues = {
  readonly [K in keyof typeof NATIVE]: Widen<(typeof NATIVE)[K]>;
} & { readonly [K in keyof typeof SET]: Shape<(typeof SET)[K]> };

/** `PelvisMovementCounterOffsetSettings`, per axis. */
export interface WheelPelvisSpring {
  stiffness: Triple;
  damping: Triple;
  mass: Triple;
  lean: Triple;
}

/** `MeshMovementResponseSettingsOverride`: how the movement component tilts
 * and shifts the whole mesh (rules/mesh_pose/wheel_response.ts). */
export interface MeshResponseOverride {
  maxOffset: Triple;
  translation: Pair;
  accelerationScale: number;
  groundTilt: number;
  /** While Throttle Burst runs. */
  burstTilt: number;
  airTilt: number;
  velocityTilt: Pair;
  velocityTiltFullSpeed: number;
  groundRotation: Pair;
}

export interface WheelAnimSettings {
  animClass: string;
  rigId: string;
  values: WheelAnimValues;
  pelvis: WheelPelvisSpring;
  response: MeshResponseOverride;
}

const snake = (name: string): string =>
  name.replace(/(?<!^)(?=[A-Z])/g, '_').toLowerCase();

function numbers(raw: Raw, key: string, count: number, where: string) {
  const value = raw[key] as Record<string, unknown> | number | undefined;
  const list =
    count === 0
      ? [value]
      : ['X', 'Y', 'Z']
          .slice(0, count)
          .map(
            (axis) => (value as Record<string, unknown> | undefined)?.[axis]
          );
  if (!list.every((v): v is number => typeof v === 'number'))
    throw new Error(`${where}.${key}: missing from the data`);
  return count === 0 ? list[0] : list;
}

const REF_PREFIX = 'OBJID_ChassisAnimation::';

/** The monowheel's settings, or null for a chassis with another animation
 * class. Fails loudly for one whose data misses a setting. */
export function wheelAnimSettings(
  chassisId: string,
  tables: { characterModules: Raw; chassisAnimations: Raw }
): WheelAnimSettings | null {
  const module = tables.characterModules[chassisId] as
    | { chassis_animation_ref?: string }
    | undefined;
  const id = module?.chassis_animation_ref?.slice(REF_PREFIX.length) ?? '';
  const raw = tables.chassisAnimations[id] as Raw | undefined;
  if (!raw?.is_monowheel) return null;
  const where = `ChassisAnimation.json ${id}`;
  for (const [name, off] of Object.entries(OFF))
    if ((raw[snake(name)] ?? off) !== off)
      throw new Error(`${where}.${snake(name)}: not ported, expected ${off}`);
  if (raw.keep_wheel_track_width_fixed !== true)
    throw new Error(`${where}: only a fixed wheel track is ported`);
  const values: Record<string, unknown> = {};
  for (const [name, count] of Object.entries(SET))
    values[name] = numbers(raw, snake(name), count, where);
  for (const [name, native] of Object.entries(NATIVE)) {
    const count = Array.isArray(native) ? native.length : 0;
    values[name] =
      raw[snake(name)] === undefined
        ? native
        : numbers(raw, snake(name), count, where);
  }
  const spring = raw.pelvis_spring as Raw;
  const response = raw.mesh_movement_response as Raw;
  if (!spring || !response || raw.override_mesh_movement_response !== true)
    throw new Error(`${where}: pelvis_spring or mesh response missing`);
  const axis = (key: string) =>
    numbers(spring, key, 3, `${where}.pelvis_spring`) as unknown as Triple;
  const r = (key: string, count: number) =>
    numbers(response, key, count, `${where}.mesh_movement_response`) as never;
  return {
    animClass: id.replace(/\.\d+$/, '_C'),
    rigId: String(raw.rig_id),
    values: values as unknown as WheelAnimValues,
    pelvis: {
      stiffness: axis('stiffness'),
      damping: axis('damping'),
      mass: axis('mass'),
      lean: axis('lean_angle_multiplier'),
    },
    response: {
      maxOffset: r('max_offset', 3),
      translation: r('translation_stiffness_damping', 2),
      accelerationScale: r('acceleration_response_scale', 0),
      groundTilt: r('grounded_acceleration_tilt_degrees', 0),
      burstTilt: r('nitro_acceleration_tilt_degrees', 0),
      airTilt: r('airborne_acceleration_tilt_degrees', 0),
      velocityTilt: r('grounded_velocity_tilt_degrees', 2),
      velocityTiltFullSpeed: r('grounded_velocity_tilt_full_speed', 0),
      groundRotation: r('grounded_rotation_stiffness_damping_override', 2),
    },
  };
}
