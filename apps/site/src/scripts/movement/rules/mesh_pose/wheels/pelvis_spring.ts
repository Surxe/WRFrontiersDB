/**
 * `0x1453c2370`: the pelvis lags behind the chassis's acceleration, and
 * leans with that lag. A spring per axis of the mesh, with its own caps on
 * speed and acceleration.
 */
import {
  IDENTITY_QUAT,
  quatRotateVector,
  quatUnrotateVector,
  type Quat,
  type QuatIn,
} from '../../../math/quat';
import { rotatorQuaternion } from '../../../math/rotator_quat';
import { add, scale, sub, vec, ZERO, type Vec3 } from '../../../math/vec';
import type { Posture, WheelInput } from './posture';
import { clamp, DEG, steps, TINY } from './wheel_math';

const AXES = ['x', 'y', 'z'] as const;

export class PelvisSpring {
  /** The pelvis's shift in the mesh's space (`+0x1670`). */
  offset: Vec3 = ZERO;
  /** Its lean (`+0x1650`). */
  rotation: Quat = IDENTITY_QUAT;
  /** The lean in degrees: pitch and roll. */
  lean = { pitch: 0, roll: 0 };
  /** The mesh's acceleration, in its own space (`+0x14e8`). */
  acceleration: Vec3 = ZERO;
  private speed: Vec3 = ZERO;
  private target: Vec3 = ZERO;
  private last: { mesh: QuatIn; velocity: Vec3 } | null = null;

  constructor(private readonly p: Posture) {}

  reset(): void {
    this.offset = ZERO;
    this.rotation = IDENTITY_QUAT;
    this.lean = { pitch: 0, roll: 0 };
    this.acceleration = ZERO;
    this.speed = ZERO;
    this.target = ZERO;
    this.last = null;
  }

  update(input: WheelInput): void {
    const { dt, velocity } = input;
    if (dt <= TINY) return;
    const mesh = input.mesh.Rotation;
    const { last } = this;
    this.last = { mesh, velocity };
    if (!last) return;
    // The springs stay where they are in the world as the mesh turns.
    const carry = (a: Vec3) =>
      quatUnrotateVector(mesh, quatRotateVector(last.mesh, a));
    this.offset = carry(this.offset);
    this.speed = carry(this.speed);
    const from = carry(this.target);
    this.acceleration = quatUnrotateVector(
      mesh,
      scale(sub(velocity, last.velocity), 1 / dt)
    );
    const { values: v, pelvis } = this.p.settings;
    const reach = v.MinMaxPelvisMovementCounterOffset;
    const limit = vec(
      reach,
      reach,
      reach * Math.max(v.PelvisVerticalTravelMultiplier, 0.1)
    );
    const full = Math.max(
      v.PelvisAccelerationForFullTravelRatio * input.maxAcceleration,
      1
    );
    const lag = (a: number, most: number) => -Math.tanh(a / full) * most;
    const a = this.acceleration;
    const target = sub(
      vec(lag(a.x, limit.x), lag(a.y, limit.y), lag(a.z, limit.z)),
      quatUnrotateVector(mesh, input.sway)
    );
    this.target = target;
    steps(dt, (h, t) => {
      const goal = add(from, scale(sub(target, from), t));
      const offset = { ...this.offset };
      const speed = { ...this.speed };
      AXES.forEach((axis, i) => {
        const most = limit[axis];
        const k = pelvis.stiffness[i] / pelvis.mass[i];
        const force = clamp(
          (clamp(goal[axis], -most, most) - offset[axis]) * k -
            2 * Math.sqrt(k) * pelvis.damping[i] * speed[axis],
          -v.PelvisMaxTranslationAcceleration[i],
          v.PelvisMaxTranslationAcceleration[i]
        );
        speed[axis] = clamp(
          speed[axis] + force * h,
          -v.PelvisMaxTranslationSpeed[i],
          v.PelvisMaxTranslationSpeed[i]
        );
        const next = offset[axis] + speed[axis] * h;
        offset[axis] = clamp(next, -most, most);
        // It stops at the end of its travel.
        if (next * speed[axis] > 0 && Math.abs(next) > most) speed[axis] = 0;
      });
      this.offset = offset;
      this.speed = speed;
    });
    this.tilt(reach);
  }

  /** `0x14538a4b0`: the lean that goes with the shift. */
  private tilt(reach: number): void {
    const { values: v, pelvis } = this.p.settings;
    const angle = (ratio: number, lean: number, most: number) => {
      const limit = clamp(Math.tanh((lean * 45) / most) * most, 0, 89);
      return Math.atan(Math.tan(limit * DEG) * clamp(ratio, -1, 1)) / DEG;
    };
    const [rollMost, pitchMost] = v.PelvisLeanStabilityLimitDegrees;
    this.lean = {
      pitch: angle(this.offset.x / reach, pelvis.lean[1], pitchMost),
      roll: -angle(this.offset.y / reach, pelvis.lean[0], rollMost),
    };
    this.rotation = rotatorQuaternion(this.lean.pitch, 0, this.lean.roll);
  }
}
