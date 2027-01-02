/**
 * The frames the leg rigs are compared with UE on, and the chassis that
 * use them. scripts/movement/rig_oracle.ts gives UE the same ones.
 */
import fs from 'fs';
import path from 'path';
import {
  chassisRig,
  type ChassisRigRef,
} from '../../../src/scripts/movement/data/chassis_rig';
import {
  drivableChassis,
  monowheelChassis,
} from '../../../src/scripts/movement/data/chassis_list';
import { wheelAnimSettings } from '../../../src/scripts/movement/data/wheel_anim';
import { parseRigProgram } from '../../../src/scripts/movement/data/rig_program';
import { quatMul } from '../../../src/scripts/movement/math/quat';
import {
  quatFromEuler,
  transform,
} from '../../../src/scripts/movement/math/transform';
import { add, vec } from '../../../src/scripts/movement/math/vec';
import type { AnimProperties } from '../../../src/scripts/movement/rules/mesh_pose/anim_properties';
import type { WheelAnimProperties } from '../../../src/scripts/movement/rules/mesh_pose/wheels/wheel_properties';
import {
  LegRig,
  type ModelBone,
} from '../../../src/scripts/movement/rules/mesh_pose/rig/leg_rig';
import { standingProperties } from '../../../src/scripts/movement/rules/mesh_pose/rig/standing';
import type { ModuleModel } from '../../../src/types/model';

const DATA = path.join(process.cwd(), 'WRFrontiersDB-Data/current');

const readJson = <T>(file: string): T =>
  JSON.parse(fs.readFileSync(path.join(DATA, file), 'utf8')) as T;

const table = (name: string) =>
  readJson<Record<string, unknown>>(`Objects/${name}.json`);

const characterModules = table('CharacterModule');
const chassisAnimations = table('ChassisAnimation');

export interface RiggedChassis extends ChassisRigRef {
  chassisId: string;
}

/** Every drivable chassis with legs, and its rig. */
export const riggedChassis = (): RiggedChassis[] =>
  drivableChassis(characterModules)
    .filter((id) => !monowheelChassis(characterModules).includes(id))
    .map((chassisId) => ({
      chassisId,
      ...chassisRig(chassisId, characterModules, chassisAnimations),
    }));

/** Helios: a rig without feet. */
const wheeledChassis = (): RiggedChassis[] =>
  monowheelChassis(characterModules).map((chassisId) => {
    const settings = wheelAnimSettings(chassisId, {
      characterModules,
      chassisAnimations,
    });
    if (!settings) throw new Error(`${chassisId}: no wheel settings`);
    return { chassisId, rigId: settings.rigId, feet: [] };
  });

/** One chassis per rig: the relic variants share their original's. */
export function onePerRig(): RiggedChassis[] {
  const byRig = new Map<string, RiggedChassis>();
  for (const chassis of [...riggedChassis(), ...wheeledChassis()])
    if (!byRig.has(chassis.rigId)) byRig.set(chassis.rigId, chassis);
  return [...byRig.values()];
}

export const modelOf = (chassisId: string): ModuleModel =>
  readJson<ModuleModel>(`Models/${chassisId}.json`);

export const rigProgram = (rigId: string) =>
  parseRigProgram(readJson(`Rigs/${rigId}.json`), rigId);

export const legRig = (chassis: RiggedChassis): LegRig =>
  new LegRig(
    rigProgram(chassis.rigId),
    modelOf(chassis.chassisId).bones as ModelBone[]
  );

export const FRAME_COUNT = 150;

export interface RigFrame {
  dt: number;
  properties: AnimProperties | WheelAnimProperties;
}

/**
 * 2.8 s of made-up movement that changes every input: standing still and
 * not yet initialized, then a walk with turns and a swaying pelvis, a hop,
 * and an uneven time step.
 */
export function rigFrames(rig: LegRig, { feet }: ChassisRigRef): RigFrame[] {
  if (feet.length === 0) return wheelRigFrames(rig);
  const { sin, cos, abs, max, min, PI } = Math;
  return Array.from({ length: FRAME_COUNT }, (_, i): RigFrame => {
    const t = i / 60;
    const phase = t * PI * 2 * 1.2;
    const go = min(i / 30, 1);
    const air = i > 90 && i < 120 ? sin(((i - 90) / 30) * PI) : 0;
    const step = (side: 1 | -1) =>
      vec(
        220 * go * sin(phase * side) + (side > 0 ? 0 : 20),
        15 * go * sin(phase),
        max(0, 90 * go * cos(phase * side) * side) + air * 60
      );
    const turn = (side: 1 | -1) =>
      quatFromEuler(
        vec(6 * go * sin(phase), 14 * go * sin(phase * side), 8 * go * side),
        'ZYX'
      );
    // The back pair steps with the opposite sides.
    const standing = standingProperties(rig, feet, [
      { left: step(1), right: step(-1) },
      { left: step(-1), right: step(1) },
    ]);
    const back = feet.length > 1 && {
      ThighYaw_L_Back: -7 * sin(t),
      ThighYaw_R_Back: 9 * sin(t),
      Foot_L_Back: { ...standing.Foot_L_Back, Rotation: turn(-1) },
      Foot_R_Back: { ...standing.Foot_R_Back, Rotation: turn(1) },
    };
    return {
      dt: i % 7 === 3 ? 1 / 30 : 1 / 60,
      properties: {
        ...standing,
        bIsInitialized: i > 2,
        bStepRight: sin(phase) > 0,
        StepPhase: (t * 1.2) % 1,
        SpeedRatio: go * (0.3 + 0.7 * abs(sin(t))),
        Spread: 30 * abs(sin(t * 3)),
        WalkingSpread: 20 * go,
        FlyStateBlendAlpha: air,
        RunningRatio: go * 0.6,
        ImpactPhase: t % 1,
        ImpactDirection: vec(30 * sin(t * 5), 20 * cos(t * 4), -10),
        Velocity: vec(500 * go, 100 * sin(t), 0),
        TowerRotation: { pitch: 5 * sin(t), yaw: 40 * sin(t), roll: 3 },
        MeshToFloorAngle: 12 * sin(t),
        PelvisOffset: {
          Rotation: quatFromEuler(vec(4 * sin(t * 2), 5 * cos(t), 3), 'ZYX'),
          Translation: vec(
            10 * sin(t),
            8 * sin(t * 2),
            -40 * go + 20 * sin(phase * 2)
          ),
          Scale3D: vec(1, 1, 1),
        },
        ThighYaw_L: 12 * sin(t),
        ThighYaw_R: -10 * sin(t),
        Foot_L: { ...standing.Foot_L, Rotation: turn(1) },
        Foot_R: { ...standing.Foot_R, Rotation: turn(-1) },
        ...back,
      },
    };
  });
}

/** The same for the monowheel: every part moves about its rest, each to a
 * beat of its own. */
function wheelRigFrames(rig: LegRig): RigFrame[] {
  const { sin, cos } = Math;
  return Array.from({ length: FRAME_COUNT }, (_, i): RigFrame => {
    const t = i / 60;
    const go = Math.min(i / 30, 1);
    const moved = (bone: string, beat: number, far: number, turn: number) => {
      const rest = rig.restBone(bone)!;
      return transform(
        quatMul(
          quatFromEuler(
            vec(
              turn * go * sin(t * beat),
              turn * go * cos(t * beat * 1.3),
              turn * go * sin(t * beat * 0.7)
            ),
            'ZYX'
          ),
          rest.Rotation
        ),
        add(
          rest.Translation,
          vec(
            0.4 * far * go * sin(t * beat * 1.1),
            0.3 * far * go * cos(t * beat),
            far * go * sin(t * beat * 0.9)
          )
        )
      );
    };
    const turned = (x: number, y: number) =>
      transform(quatFromEuler(vec(x, y, 0), 'ZYX'), vec(0, 0, 0));
    return {
      dt: i % 7 === 3 ? 1 / 30 : 1 / 60,
      properties: {
        PelvisOffset: moved('Pelvis', 2.1, 60, 12),
        ChassisOffset: moved('Chassis', 2.6, 50, 9),
        WheelLeft: moved('Wheel_L', 3.3, 45, 14),
        WheelRight: moved('Wheel_R', 3.9, 45, 14),
        TyreLeft: turned(0, -400 * t),
        TyreRight: turned(0, -380 * t),
        TorsoOffset: moved('Torso', 1.7, 30, 10),
        WingLeftOffset: turned(28 * go * sin(t * 2), 0),
        Wing1LeftOffset: turned(18 * go * cos(t * 3), 0),
        Wing2LeftOffset: turned(9 * go * sin(t * 4), 0),
        WingRightOffset: turned(-25 * go * sin(t * 2.5), 0),
        Wing1RightOffset: turned(16 * go * cos(t * 2), 0),
        Wing2RightOffset: turned(-8 * go * sin(t * 3), 0),
        TowerRotation: { pitch: 6 * sin(t), yaw: 30 * sin(t), roll: 4 },
        Spread: i > 60 && i < 110 ? 1 : 0,
      },
    };
  });
}

/** The frames whose UE pose is kept: not initialized, walking on the
 * uneven steps, mid-hop and the last. */
export const KEPT_FRAMES = [1, 4, 43, 85, 105, 149] as const;

/** How far the port may be from UE: cm, and quaternion distance. The kept
 * poses are rounded to 1e-4 cm and 1e-6. */
export const UE_TOLERANCE = { position: 3e-4, rotation: 5e-6 } as const;

/** tests/movement/reference/rigs/ue_poses.json: per rig, the bones' names
 * and per kept frame x, y, z, qx, qy, qz, qw of each, in UE's component
 * space (cm). */
export type UePoses = Record<string, { bones: string[]; frames: number[][] }>;

export const UE_POSES = path.join(
  process.cwd(),
  'tests/movement/reference/rigs/ue_poses.json'
);
