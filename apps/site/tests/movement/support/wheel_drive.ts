/** A driven Helios with its wheels animated, frame by frame. */
import type { InputState } from '../../../src/scripts/movement/input/input_state';
import {
  transform,
  transformPosition,
  type Transform,
} from '../../../src/scripts/movement/math/transform';
import type { Vec3 } from '../../../src/scripts/movement/math/vec';
import { RobotWheels } from '../../../src/scripts/movement/rules/mesh_pose/wheels/robot_wheels';
import type { MovementSession } from '../../../src/scripts/movement/session';
import { readModel } from './drive_session';
import { DT, seeded, still } from './leg_drive';
import { rigProgram } from './rig_frames';

export const HELIOS = 'BP_Module_Helios_Chassis.0';

export function wheelsOn(session: MovementSession): RobotWheels {
  return new RobotWheels({
    robot: session.robot,
    program: rigProgram('CR_Helios_Chassis'),
    bones: readModel(HELIOS).bones.map((b) => ({
      ...b,
      scale: b.scale ?? [1, 1, 1],
    })),
    random: seeded(),
  });
}

export interface WheelFrame {
  t: number;
  /** Bones in the world. */
  bone: (name: string) => Vec3;
  /** Bones in the mesh's space. */
  local: (name: string) => Transform;
  speed: number;
}

/** Drive `seconds` with the input of each time. */
export function driveWheels(
  session: MovementSession,
  wheels: RobotWheels,
  seconds: number,
  inputAt: (t: number) => Partial<InputState>,
  each?: (frame: WheelFrame) => void,
  dt = DT
): void {
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    const t = i * dt;
    session.update(dt, { ...still(), ...inputAt(t) });
    const pose = wheels.update(dt);
    if (!pose.every((b) => Number.isFinite(b.Translation.x + b.Rotation[3])))
      throw new Error(`not a number at ${t}`);
    const { pose: p } = session.robot.meshPose!;
    const mesh = transform([...p.rotation], p.location);
    const local = (name: string) => wheels.rig.posedBone(name)!;
    each?.({
      t,
      local,
      bone: (name) => transformPosition(mesh, local(name).Translation),
      speed: Math.hypot(
        session.movement.velocity.x,
        session.movement.velocity.y
      ),
    });
  }
}
