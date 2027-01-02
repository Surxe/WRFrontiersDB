/**
 * The wheels of the robot driven: the native animation
 * (wheel_animation.ts) fed from the movement each frame, and the chassis's
 * Control Rig posing the struts, pistons and wings from it. The monowheel's
 * legs/robot_legs.ts. Display only: the movement reads none of it.
 */
import type { RigProgram } from '../../../data/rig_program';
import { quatRotateVector } from '../../../math/quat';
import { transform, type Transform } from '../../../math/transform';
import { add } from '../../../math/vec';
import type { RobotCharacter } from '../../robot_character';
import { LegRig, type ModelBone } from '../rig/leg_rig';
import { WheelMeshPose } from '../wheel_response';
import type { WheelInput } from './posture';
import { WheelAnimation } from './wheel_animation';
import type { WheelAnimProperties } from './wheel_properties';

export interface RobotWheelsSetup {
  robot: RobotCharacter;
  program: RigProgram;
  bones: readonly ModelBone[];
  /** 0 to 1, for the side it carves to; default Math.random. */
  random?: () => number;
}

export class RobotWheels {
  readonly rig: LegRig;
  readonly animation: WheelAnimation;
  /** The rig's input of the last frame (null before the first). */
  properties: WheelAnimProperties | null = null;

  constructor(private readonly setup: RobotWheelsSetup) {
    const { robot } = setup;
    const pose = robot.meshPose;
    if (!(pose instanceof WheelMeshPose))
      throw new Error("the wheels need the monowheel's mesh pose");
    this.rig = new LegRig(setup.program, setup.bones);
    const rest = (name: string) => {
      const bone = this.rig.restBone(name);
      if (!bone) throw new Error(`the model has no ${name} bone`);
      return bone;
    };
    this.animation = new WheelAnimation({
      settings: pose.wheel,
      rests: {
        pelvis: rest('Pelvis'),
        chassis: rest('Chassis'),
        torso: rest('Torso'),
        left: rest('Wheel_L'),
        right: rest('Wheel_R'),
      },
      collision: robot.movement.collision,
      walkableFloorZ: () => robot.movement.params.walkableFloorZ,
      random: setup.random,
    });
  }

  get mode(): string {
    return this.animation.mode;
  }

  /** A respawn: it starts again from the reference pose. */
  reset(): void {
    this.animation.reset();
  }

  /** One drawn frame: the bones in the mesh's space, in the model's bone
   * order. */
  update(dt: number): readonly Transform[] {
    this.properties = this.animation.update(wheelInput(this.setup.robot, dt));
    return this.rig.evaluate(this.properties, dt);
  }
}

/** What the animation reads of the robot this frame. */
export function wheelInput(robot: RobotCharacter, dt: number): WheelInput {
  const m = robot.movement;
  const pose = robot.meshPose;
  if (!(pose instanceof WheelMeshPose))
    throw new Error("the wheels need the monowheel's mesh pose");
  const capsule = m.componentRotation;
  return {
    dt,
    mesh: transform([...pose.pose.rotation], pose.pose.location),
    capsule: transform(
      [...capsule],
      add(m.location, quatRotateVector(capsule, pose.base))
    ),
    capsuleRadius: m.capsule.radius,
    velocity: m.velocity,
    acceleration: m.acceleration,
    moveInput: m.consumedInput,
    walking: m.isMovingOnGround(),
    maxSpeed: m.getMaxSpeed(),
    maxAcceleration: m.getMaxAcceleration(),
    maxBrakingDeceleration: m.getMaxBrakingDeceleration(),
    sway: pose.sway,
    // The class listens to Bounce Drive's flight, not to Throttle Burst.
    jets: robot.jetpack?.state === 'fly',
  };
}
