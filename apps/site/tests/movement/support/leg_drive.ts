/**
 * A driven robot with its legs stepping: the drawn feet of each frame
 * against the floor.
 */
import { chassisRig } from '../../../src/scripts/movement/data/chassis_rig';
import {
  transform,
  transformPosition,
} from '../../../src/scripts/movement/math/transform';
import type { Vec3 } from '../../../src/scripts/movement/math/vec';
import type { InputState } from '../../../src/scripts/movement/input/input_state';
import { RobotLegs } from '../../../src/scripts/movement/rules/mesh_pose/legs/robot_legs';
import type { MovementSession } from '../../../src/scripts/movement/session';
import { readModel } from './drive_session';
import { chassisAnim, LOKI, readTable } from './rules_fixture';
import { rigProgram } from './rig_frames';

export const DT = 1 / 60;

/** A seeded random, so a run repeats. */
export function seeded(seed = 1): () => number {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

export function legsOn(session: MovementSession, chassisId = LOKI): RobotLegs {
  const rig = chassisRig(
    chassisId,
    readTable('CharacterModule'),
    readTable('ChassisAnimation')
  );
  return new RobotLegs({
    robot: session.robot,
    settings: chassisAnim(chassisId),
    rig,
    program: rigProgram(rig.rigId),
    bones: readModel(chassisId).bones.map((b) => ({
      ...b,
      scale: b.scale ?? [1, 1, 1],
    })),
    random: seeded(),
  });
}

export const still = (yaw = 0): InputState => ({
  forward: 0,
  right: 0,
  viewYaw: yaw,
  viewPitch: -15,
  jump: false,
  dash: false,
});

export interface Frame {
  t: number;
  mode: string;
  phase: number;
  /** Which foot steps (true: the right one), of the front pair. */
  right: boolean;
  /** The drawn foot bones' height over the floor below them, less their
   * height in the reference pose, cm: left, right, back left, back right. */
  lift: number[];
  /** Where they are, world. */
  feet: Vec3[];
  /** Per pair: its step. */
  steps: { right: boolean; phase: number }[];
  speed: number;
}

/** Drive `seconds` with the input of each time; the floor's height under a
 * point is `floorZ`. */
export function drive(
  session: MovementSession,
  legs: RobotLegs,
  seconds: number,
  inputAt: (t: number) => InputState,
  floorZ: (p: Vec3) => number = () => 0
): Frame[] {
  const names = legs.stepping.body.feet.map((foot) => foot.bone);
  const ref = names.map((n) => legs.rig.restBone(n)!.Translation.z);
  const frames: Frame[] = [];
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const t = i * DT;
    session.update(DT, inputAt(t));
    legs.update(DT);
    const pose = session.robot.meshPose!.pose;
    const mesh = transform([...pose.rotation], pose.location);
    const feet = names.map((n) =>
      transformPosition(mesh, legs.rig.posedBone(n)!.Translation)
    );
    const lift = feet.map((p, k) => p.z - floorZ(p) - ref[k]);
    const { body } = legs.stepping;
    frames.push({
      t,
      mode: body.mode,
      phase: body.step.phase,
      right: body.step.right,
      lift,
      feet,
      steps: body.pairs.map(({ step }) => ({
        right: step.right,
        phase: step.phase,
      })),
      speed: Math.hypot(
        session.movement.velocity.x,
        session.movement.velocity.y
      ),
    });
  }
  return frames;
}
