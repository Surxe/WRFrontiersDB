/**
 * What the two wheels stand on: the plane through their contacts
 * (`0x1453ae000`), the chassis's and the torso's rotation that follow it
 * (`0x1453c6280`, `0x14537cb70`), and the chassis's spring over it
 * (`0x1453b64d0`).
 */
import type { WheelAnimValues } from '../../../data/wheel_anim';
import {
  IDENTITY_QUAT,
  quatDot,
  quatInverse,
  quatMul,
  quatNormalize,
  quatRotateVector,
  quatRotator,
  quatScale,
  quatUnrotateVector,
  type Quat,
} from '../../../math/quat';
import { rotatorQuaternion } from '../../../math/rotator_quat';
import {
  newQuaternionSpringState,
  newVectorSpringState,
  quaternionSpringInterp,
  vectorSpringInterp,
  type QuaternionSpringState,
  type VectorSpringState,
} from '../../../math/spring';
import { quatSlerp } from '../../../math/transform';
import {
  add,
  cross,
  dot,
  lerp,
  safeNormal,
  scale,
  size,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../../math/vec';
import type { Posture, WheelInput } from './posture';
import type { Wheel } from './wheel';
import {
  across,
  axisX,
  axisY,
  clamp,
  clamp01,
  keepNear,
  place,
  softClamp,
  steps,
} from './wheel_math';

const UP = vec(0, 0, 1);

/** The plane, in the world. */
export interface SupportPlane {
  point: Vec3;
  forward: Vec3;
  up: Vec3;
  /** Both wheels stand on it, apart. */
  both: boolean;
}

/** `0x1453ae000`: null in the air. */
export function supportPlane(
  left: Wheel,
  right: Wheel,
  input: WheelInput
): SupportPlane | null {
  const l = left.ground;
  const r = right.ground;
  const one = l ?? r;
  if (!one) return null;
  const line = l && r ? sub(r.point, l.point) : ZERO;
  const both = size(line) >= 1;
  const normal = safeNormal(add(l?.normal ?? ZERO, r?.normal ?? ZERO));
  const rough = size(normal) === 0 ? UP : normal;
  const level = (v: Vec3) => safeNormal(across(v, rough));
  const capsule = input.capsule.Rotation;
  let aside = level(both ? line : axisY(capsule));
  if (size(aside) === 0) aside = level(axisY(capsule));
  const forward = safeNormal(cross(aside, rough));
  return {
    point: l && r ? scale(add(l.point, r.point), 0.5) : one.point,
    forward,
    up: safeNormal(cross(forward, aside)),
    both,
  };
}

/** UE's MakeRotFromXZ: X along `x`, Z as near `z` as that allows. */
function rotationFromXZ(x: Vec3, z: Vec3): Quat {
  const X = safeNormal(x);
  const Y = safeNormal(cross(z, X));
  const Z = cross(X, Y);
  // FQuat(FMatrix) by the angles: yaw, pitch and roll of the axes.
  const DEG = 180 / Math.PI;
  const yaw = Math.atan2(X.y, X.x) * DEG;
  const pitch = Math.atan2(X.z, Math.hypot(X.x, X.y)) * DEG;
  const flat = quatRotateVector(rotatorQuaternion(pitch, yaw, 0), vec(0, 1, 0));
  const roll = Math.atan2(dot(Z, flat), dot(Y, flat)) * DEG;
  return rotatorQuaternion(pitch, yaw, roll);
}

/** A rotation on a spring whose target moves evenly over the frame. */
class RotationSpring {
  value: Quat = IDENTITY_QUAT;
  private state: QuaternionSpringState = newQuaternionSpringState();
  private from: Quat | null = null;

  constructor(private readonly tuning: readonly [number, number]) {}

  reset(): void {
    this.value = IDENTITY_QUAT;
    this.state = newQuaternionSpringState();
    this.from = null;
  }

  update(target: Quat, dt: number): void {
    const from = this.from ?? target;
    const near = quatDot(from, target) < 0 ? quatScale(target, -1) : target;
    const [stiffness, damping] = this.tuning;
    steps(dt, (h, t) => {
      this.value = quaternionSpringInterp(
        this.value,
        quatNormalize(quatSlerp(from, near, t)),
        this.state,
        stiffness,
        damping,
        h,
        1,
        0
      );
    });
    this.from = target;
  }
}

export class Support {
  plane: SupportPlane | null = null;
  private readonly frame: RotationSpring;
  private readonly torso: RotationSpring;
  /** The chassis's place in the mesh's space (`+0x1730`), its spring
   * before the limit. */
  chassis: Vec3;
  private sprung: Vec3;
  private springState: VectorSpringState = newVectorSpringState();
  private springFrom: Vec3 | null = null;
  /** The middle of the wheels' lowest points at rest (`+0x1840`). */
  readonly groundRest: Vec3;
  private readonly v: WheelAnimValues;

  constructor(
    private readonly p: Posture,
    private readonly wheels: { left: Wheel; right: Wheel },
    private readonly pelvisRest: Vec3,
    private readonly chassisRest: Vec3
  ) {
    this.v = p.settings.values;
    const tuning = this.v.SupportFrameRotationStiffnessDamping;
    this.frame = new RotationSpring(tuning);
    this.torso = new RotationSpring(tuning);
    this.groundRest = scale(
      add(wheels.left.restBottom, wheels.right.restBottom),
      0.5
    );
    this.chassis = chassisRest;
    this.sprung = chassisRest;
  }

  reset(): void {
    this.plane = null;
    this.frame.reset();
    this.torso.reset();
    this.chassis = this.chassisRest;
    this.sprung = this.chassisRest;
    this.springState = newVectorSpringState();
    this.springFrom = null;
    this.targets = [IDENTITY_QUAT, IDENTITY_QUAT];
  }

  /** The chassis's rotation against the mesh (`+0x18b0`). */
  get rotation(): Quat {
    return this.frame.value;
  }

  /** The torso's share of it (`+0x1930`). */
  get torsoRotation(): Quat {
    return this.torso.value;
  }

  /** The chassis's rotation while it stands on something, else null. */
  get standing(): Quat | null {
    return this.plane && this.rotation;
  }

  private targets: [Quat, Quat] = [IDENTITY_QUAT, IDENTITY_QUAT];

  /** `0x1453c6280`; `pelvis`: its place in the mesh's space. */
  find(input: WheelInput, pelvis: Vec3): void {
    const { left, right } = this.wheels;
    const plane = supportPlane(left, right, input);
    this.plane = plane;
    left.load = left.ground ? (right.ground ? 0.5 : 1) : 0;
    right.load = right.ground ? (left.ground ? 0.5 : 1) : 0;
    if (!plane) {
      this.targets = [IDENTITY_QUAT, IDENTITY_QUAT];
      return;
    }
    const alpha = clamp01(this.p.surface) * this.v.SupportFrameOrientationAlpha;
    // The torso follows the floor against the level, not against the mesh.
    const mesh = input.mesh.Rotation;
    let ahead = safeNormal(across(axisX(mesh), UP));
    if (size(ahead) === 0) ahead = axisX(input.capsule.Rotation);
    const level = rotationFromXZ(ahead, UP);
    let along = safeNormal(across(ahead, plane.up));
    if (size(along) === 0) along = plane.forward;
    this.targets = [
      this.toward(mesh, plane.forward, plane.up, alpha),
      this.toward(level, along, plane.up, alpha),
    ];
    if (plane.both && left.ground && right.ground) {
      // The weight on each, by where the pelvis is between them.
      const line = across(sub(right.ground.point, left.ground.point), UP);
      const at = sub(place(input.mesh, pelvis), left.ground.point);
      const length = dot(line, line);
      const t = length <= 1e-4 ? 0.5 : clamp(dot(at, line) / length, 0.1, 0.9);
      left.load = 1 - t;
      right.load = t;
    }
  }

  /** `0x145380ba0`: pitch and roll of the plane against `frame`. */
  private toward(frame: Quat, forward: Vec3, up: Vec3, alpha: number): Quat {
    const { v } = this;
    const r = quatRotator(
      rotationFromXZ(
        quatUnrotateVector(frame, forward),
        quatUnrotateVector(frame, up)
      )
    );
    const soft = v.SupportFrameRotationSoftZoneFraction;
    return rotatorQuaternion(
      softClamp(r.pitch, v.SupportFrameMaxPitchDegrees, soft) * alpha,
      0,
      softClamp(r.roll, v.SupportFrameMaxRollDegrees, soft) * alpha
    );
  }

  /** `0x1453b64d0`: the rotations, then the chassis over the plane. */
  settle(input: WheelInput): void {
    const { v } = this;
    const { dt } = input;
    this.frame.update(this.targets[0], dt);
    this.torso.update(this.targets[1], dt);
    const target = this.chassisTarget(input);
    const from = this.springFrom ?? target;
    steps(dt, (h, t) => {
      this.sprung = vectorSpringInterp(
        this.sprung,
        lerp(from, target, t),
        this.springState,
        v.ChassisSpringStiffness,
        v.ChassisSpringDamping,
        h,
        1,
        0
      );
    });
    this.springFrom = target;
    this.chassis = keepNear(
      this.sprung,
      sub(this.pelvisRest, vec(0, 0, this.groundRest.z)),
      quatRotateVector(this.rotation, sub(this.chassisRest, this.pelvisRest)),
      v.ChassisMaxDistanceFromPelvis,
      v.ChassisDistanceConstraintSoftZoneFraction
    );
  }

  private chassisTarget({ mesh }: WheelInput): Vec3 {
    const { plane } = this;
    if (!plane) return this.chassisRest;
    const { left, right } = this.wheels;
    const world = quatNormalize(quatMul(mesh.Rotation, this.rotation));
    let { point } = plane;
    if (!left.ground !== !right.ground) {
      // On one wheel: the middle is where that wheel has it.
      const wheel = left.ground ? left : right;
      point = add(
        point,
        quatRotateVector(world, sub(this.groundRest, wheel.restBottom))
      );
    }
    const chassis = add(
      point,
      quatRotateVector(world, sub(this.chassisRest, this.groundRest))
    );
    return quatRotateVector(
      quatInverse(mesh.Rotation),
      sub(chassis, mesh.Translation)
    );
  }
}
