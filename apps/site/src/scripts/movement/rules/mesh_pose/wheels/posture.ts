/**
 * What the monowheel's pose is made from besides its springs: how hard it
 * drives, turns, brakes and flies. One number each, as the native class
 * keeps them (`USMonowheelChassisAnimInstance`, offsets in the comments).
 */
import type { WheelAnimSettings } from '../../../data/wheel_anim';
import type { Transform } from '../../../math/transform';
import type { Vec3 } from '../../../math/vec';
import { clamp01 } from './wheel_math';

/** What the animation reads of the robot this frame. Places are in the
 * world, cm. */
export interface WheelInput {
  /** At most the reset's step; the springs run on this. */
  dt: number;
  /** The mesh's transform, after the movement and its own springs. */
  mesh: Transform;
  /** The capsule's rotation, placed at its bottom. */
  capsule: Transform;
  capsuleRadius: number;
  velocity: Vec3;
  acceleration: Vec3;
  /** The movement input, length at most 1. */
  moveInput: Vec3;
  walking: boolean;
  maxSpeed: number;
  maxAcceleration: number;
  maxBrakingDeceleration: number;
  /** The mesh's shift against the capsule (wheel_response.ts). */
  sway: Vec3;
  /** Bounce Drive flies (`+0x9f0`). */
  jets: boolean;
}

export class Posture {
  /** Speed of the mesh's turn, degrees/s (`+0x2774`). */
  yawRate = 0;
  /** Turning on the spot, -1 to 1, and where to (`+0x28f4`, `+0x28f0`). */
  turn = 0;
  turnTarget = 0;
  /** The wheels' shift to the outside of a turn, cm (`+0x2768`), and how
   * far it can go (`+0x277c`). */
  arc = 0;
  arcLimit = 0;
  /** Braking sideways on the wheels, 0 to 1, and to which side (`+0x27a8`,
   * `+0x27ac`). */
  carve = 0;
  carveSide = 1;
  /** Turning into a curve, -1 to 1 (`+0x27a0`). */
  entry = 0;
  /** The load of the drive (`+0x27d8`, `+0x27dc`). */
  driveTarget = 0;
  drive = 0;
  /** The body's rise and dip, about -1 to 1 (`+0x27f4`). */
  heave = 0;
  /** 1 in the air (`+0x28b4`), and the body's lean there, degrees. */
  flight = 0;
  flightPitch = 0;
  flightRoll = 0;
  /** Speed of the top speed's, smoothed (`+0x27c4`), and that on the
   * ground only (`+0x27d0`). */
  speedRatio = 0;
  surface = 0;
  /** The drive's roll of the chassis, degrees (`+0x17e8`). */
  driveRoll = 0;

  constructor(readonly settings: WheelAnimSettings) {}

  /** How much of it shows on the ground. */
  get grounded(): number {
    return 1 - clamp01(this.flight);
  }

  /** How much it turns on the spot. */
  get spot(): number {
    return clamp01(Math.abs(this.turn)) * this.grounded;
  }

  /** How much it carves. */
  get carving(): number {
    return clamp01(this.carve) * (1 - this.spot) * this.grounded;
  }
}
