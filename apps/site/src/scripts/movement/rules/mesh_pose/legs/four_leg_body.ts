/**
 * What `USFourLeggedChassisAnimInstance` (vtable `0x148d6f270`) does
 * otherwise than the two-legged class: a front and a back pair that step on
 * opposite sides, sorted by the side of the robot that leads, and feet with
 * fewer limits (findings/4l-5-legs-2026-12-31.md section 1). Everything
 * else is LegBody's and the stepping's, run once per pair.
 */
import { fInterpTo } from '../../../math/spring';
import { quatRotateVector, quatRotator, type Quat } from '../../../math/quat';
import type { Transform } from '../../../math/transform';
import { rotatorRotateVector } from '../../../math/ue_rotation';
import {
  add,
  dot,
  f32,
  isNearlyZero,
  lerp,
  mul,
  safeNormal2D,
  vec,
  type Vec3,
} from '../../../math/vec';
import { LegBody, type LegInput } from './body';
import type { Foot } from './foot';
import { clamp01, RAD_TO_DEG } from './leg_math';

/** Virtual 150, for the front right foot when both pairs step the same
 * side. */
const TOGETHER = f32(0.05);

const forwardOf = (rotation: Quat): Vec3 =>
  quatRotateVector(rotation, vec(1, 0, 0));

const yawOf = (v: Vec3): number => Math.atan2(v.y, v.x) * RAD_TO_DEG;

export class FourLegBody extends LegBody {
  /** `+0x34e0`: the side that leads, world. */
  private forward: Vec3 = vec(1, 0, 0);
  /** `+0x34b0` to `+0x34c8`: the feet by where they are to that side. */
  private front: { left?: Foot; right?: Foot } = {};
  private back: { left?: Foot; right?: Foot } = {};

  /** `NativeUpdateAnimation` (`0x1453a0f00`): sorts the feet by the last
   * update's side and mesh, then takes the movement's side. A side that
   * changed was already set by the broadcast (`0x1453a3320`). */
  override begin({ mesh, leading }: LegInput, starting: boolean): void {
    if (starting) this.forward = leading?.direction ?? forwardOf(mesh.Rotation);
    if (leading?.announced) this.forward = leading.announced;
    for (const foot of this.feet) {
      const row = this.isFront(foot) ? this.front : this.back;
      row[this.isRight(foot) ? 'right' : 'left'] = foot;
    }
    if (leading) this.forward = leading.direction;
  }

  /** A reference place about the mesh's origin, in the world's axes. */
  private seen(foot: Foot): Vec3 {
    const { Rotation, Scale3D }: Transform = this.mesh;
    return quatRotateVector(Rotation, mul(Scale3D, foot.ref.Translation));
  }
  /** `0x14539a300`, `0x14539a480`. */
  private isFront(foot: Foot): boolean {
    return dot(this.seen(foot), this.forward) > 0;
  }
  private isRight(foot: Foot): boolean {
    const p = this.seen(foot);
    return p.x * this.forward.y - p.y * this.forward.x < 0;
  }

  /** The end of virtual 146 (`0x145398d90`): the front pair starts with the
   * side the back one does not, so opposite corners step together. */
  override startOnGround(): void {
    const [front, back] = this.pairs;
    front.step.right = !back.step.right;
  }

  /** Virtual 147 (`0x145394300`): the foot's whole reference place, with its
   * height, moved with the pelvis; wider in the air unless it moves where
   * the input points. */
  override hip(foot: Foot): Vec3 {
    const { Rotation, Translation } = this.pelvis;
    const wide =
      this.mode === 'air'
        ? 1.25 - f32(clamp01(dot(this.realDirection, this.moveInput))) * 0.25
        : 1;
    const { x, y, z } = foot.ref.Translation;
    return add(
      add(this.pelvisRest, Translation),
      rotatorRotateVector(quatRotator(Rotation), vec(x * wide, y * wide, z))
    );
  }

  /** Virtual 148 (`0x1453c60d0`): from none each update. */
  override updateSideways(): void {
    this.sideways = isNearlyZero(this.velocityDirection)
      ? 0
      : fInterpTo(0, Math.abs(this.velocityDirection.y), this.input.dt, 4);
  }

  /** Virtual 150 (`0x145395d50`): the front right foot aims less far the more
   * the pairs are out of step. */
  override strideAhead(foot: Foot): number {
    if (!this.isFront(foot) || !this.isRight(foot)) return 0.5;
    const [a, b] = this.pairs.map((p) => p.step);
    const gap = Math.abs(f32(a.phase - b.phase));
    const apart = gap > 0.5 ? f32(1 - gap) : gap;
    return f32(f32(1 - apart) * (a.right === b.right ? TOGETHER : 0.5));
  }

  /** Virtual 152 (`0x1453958f0`): only one that can run (Nipper) changes its
   * stride. */
  override get strideScale(): number {
    return this.settings.legs.canRun ? super.strideScale : 1;
  }

  /** Virtual 153 does nothing: the phase follows the distance. */
  override limitAdvance(advance: number): number {
    return advance;
  }

  /** Virtual 154 (`0x1453c1cc0`): on the standing side, from the back foot
   * to the front one over the step. */
  override leanPoint(): Vec3 {
    const { right, phase } = this.step;
    const side = right ? 'left' : 'right';
    const front = this.front[side] ?? this.standing;
    const back = this.back[side] ?? this.standing;
    return lerp(back.now.Translation, front.now.Translation, phase);
  }

  /** Virtual 157 (`0x14538e050`). */
  override limitHeight(z: number): number {
    return f32(z);
  }

  /** Virtual 158 (`0x14538e0a0`): the reach only. */
  override limitPlace(
    p: Vec3,
    origin: Vec3,
    reach: number,
    withSway: boolean
  ): Vec3 {
    return this.limitReach(p, origin, reach, withSway);
  }

  /** Virtual 160 (`0x141e905c0`): the legs do not keep to a side. */
  override limitSide(y: number): number {
    return y;
  }

  /** Virtual 161 (`0x145396360`): along the way it goes, whichever that
   * is. */
  override get forwardness(): number {
    return f32(
      dot(
        quatRotateVector(this.mesh.Rotation, this.realDirection),
        safeNormal2D(this.realVelocity)
      )
    );
  }

  /** Virtual 163 (`0x145386250`): the foot points away from the middle, and
   * running the way it goes. */
  override stepYaw(foot: Foot): number {
    const outward = yawOf(foot.now.Translation);
    return f32(
      this.ratios.running * (yawOf(this.realDirection) - outward) + outward
    );
  }

  /** Virtuals 168 and 169 (`0x1414417c0`): 1. */
  override runShare(): number {
    return 1;
  }
  override hangReach(): number {
    return 1;
  }
}
