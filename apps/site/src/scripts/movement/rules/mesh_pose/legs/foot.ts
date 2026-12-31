/**
 * One foot of `USMasterChassisAnimInstance` (a 0x550-byte block; two of
 * them and the step's progress make a 0xad0-byte pair; the pairs are at
 * `+0xcb0`).
 * `mesh` is the mesh component's space, `world` the world's.
 */
import {
  IDENTITY_TRANSFORM,
  transformMul,
  normalizeRotation,
  type Transform,
} from '../../../math/transform';
import { ZERO, type Vec3 } from '../../../math/vec';
import {
  newVectorSpringState,
  type VectorSpringState,
} from '../../../math/spring';

export interface Foot {
  readonly bone: string;
  /** `+0x20`: the bone's reference pose, mesh. */
  readonly ref: Transform;
  /** `+0x80`: where the foot is planted, world: the posed bone when a mode
   * starts, then where each step ends. */
  planted: Transform;
  /** `+0xe0`, `+0x140`, `+0x1a0`: the step's start, the foot now, and the
   * step's target, mesh. */
  start: Transform;
  now: Transform;
  target: Transform;
  /** `+0x260`: the foot held to the world through a jump's push-off. */
  anchor: Transform;
  /** `+0x350`: how near the floor is below it in the air, 0 to 1. */
  floorNear: number;
  /** `+0x360`: the spring it hangs on in the air. */
  spring: VectorSpringState;
  /** `+0x4f8`, degrees: the rigs' `ThighYaw`. */
  thighYaw: number;
}

export function newFoot(bone: string, ref: Transform): Foot {
  return {
    bone,
    ref,
    planted: IDENTITY_TRANSFORM,
    start: ref,
    now: ref,
    target: ref,
    anchor: IDENTITY_TRANSFORM,
    floorNear: 0,
    spring: newVectorSpringState(),
    thighYaw: 0,
  };
}

/** The pair's step (`+0xaa0` to `+0xacf`). */
export interface Step {
  /** `bStepRight`: the right foot steps, the left stands. */
  right: boolean;
  phase: number;
  /** The mesh's move since the step began, and its length. */
  travel: Vec3;
  travelled: number;
  /** An idle step's time, s. */
  time: number;
}

/** Two feet that take turns: all of a two-legged robot's, the front or the
 * back ones of a four-legged one's. */
export interface FootPair {
  readonly left: Foot;
  readonly right: Foot;
  readonly step: Step;
}

export const newPair = (left: Foot, right: Foot): FootPair => ({
  left,
  right,
  step: { right: false, phase: 0, travel: ZERO, travelled: 0, time: 0 },
});

/** +1 for the right foot, -1 for the left: the sign of the reference
 * pose's Y. */
export const footSide = (foot: Foot): number =>
  Math.sign(foot.ref.Translation.y);

/** A mesh-space transform in the world. */
export const toWorld = (t: Transform, mesh: Transform): Transform =>
  normalizeRotation(transformMul(t, mesh));
