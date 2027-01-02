/**
 * Where the pelvis, the chassis and the wheels are, from the springs and
 * the posture: the class's shared frames
 * (findings/mw-4-wheel-anim-2027-01-01.md section 1). In the mesh's space.
 */
import {
  quatInverse,
  quatMul,
  quatNormalize,
  quatRotateVector,
  quatUnrotateVector,
  IDENTITY_QUAT,
  type Quat,
} from '../../../math/quat';
import { rotatorQuaternion } from '../../../math/rotator_quat';
import { quatSlerp, transform, type Transform } from '../../../math/transform';
import { add, scale, sub, vec, ZERO, type Vec3 } from '../../../math/vec';
import type { PelvisSpring } from './pelvis_spring';
import type { Posture } from './posture';
import type { Support } from './support';
import type { Wheel } from './wheel';
import {
  axisX,
  axisY,
  axisZ,
  clamp,
  clamp01,
  place,
  smooth,
  softClamp,
  TINY,
  turned,
} from './wheel_math';

/** The bones' places in the reference pose, in the mesh's space. */
export interface WheelRests {
  pelvis: Transform;
  chassis: Transform;
  torso: Transform;
  left: Transform;
  right: Transform;
}

export class Body {
  /** What the wheels pull the chassis and the pelvis by (`+0x17a0`,
   * `+0x17b8`). */
  chassisPull: Vec3 = ZERO;
  pelvisPull: Vec3 = ZERO;
  /** Speed for the wheels' lean (set each frame), cm/s; null in the air. */
  speed: number | null = 0;

  constructor(
    private readonly p: Posture,
    private readonly springs: PelvisSpring,
    private readonly support: Support,
    private readonly rests: WheelRests,
    private readonly wheels: { left: Wheel; right: Wheel }
  ) {}

  reset(): void {
    this.chassisPull = ZERO;
    this.pelvisPull = ZERO;
    this.speed = 0;
  }

  /** The heave as it shows, -1 to 1. */
  get heave(): number {
    return softClamp(this.p.heave, 1, 0.25);
  }

  /** `0x145395020`: the pelvis's turn against its rest. */
  pelvisRotation(): Quat {
    const { p } = this;
    const v = p.settings.values;
    const torso = this.support.torsoRotation;
    let q = quatNormalize(quatMul(this.springs.rotation, torso));
    q = turned(
      q,
      axisY(torso),
      p.flightPitch -
        clamp(p.drive, -1, 1) * v.DriveLoadBodyPitchDegrees * p.grounded
    );
    return turned(
      q,
      axisX(torso),
      -Math.sign(p.carveSide) *
        p.carving *
        clamp01(v.BrakeCarveBodyRollInfluence) *
        v.BrakeCarveWheelAnglesDegrees[1] +
        p.flightRoll -
        Math.sign(p.turn) * p.spot * v.TurnInPlaceAnglesDegrees[2]
    );
  }

  /** `0x1453960d0` and `0x14538fde0`: the chassis turned with the pelvis,
   * its wheels' middle where the springs have it. */
  carried(): Transform {
    const { rotation, chassis } = this.support;
    const pelvis = this.rests.pelvis.Translation;
    const turn = quatNormalize(
      quatMul(this.pelvisRotation(), quatInverse(rotation))
    );
    const q = quatNormalize(quatMul(turn, rotation));
    const at = add(
      add(quatRotateVector(turn, sub(chassis, pelvis)), pelvis),
      this.springs.offset
    );
    const middle = sub(
      scale(
        add(this.rests.left.Translation, this.rests.right.Translation),
        0.5
      ),
      this.rests.chassis.Translation
    );
    const lift = sub(
      add(quatRotateVector(rotation, middle), chassis),
      add(quatRotateVector(q, middle), at)
    );
    return transform(q, add(at, lift));
  }

  /** `0x145390110`: the heave along the pelvis's up. */
  private heaved(rotation: Quat): Vec3 {
    const travel = this.p.settings.values.BodyHeaveTravel[0];
    return scale(axisZ(rotation), -this.heave * travel);
  }

  /** `0x145394d50`. */
  pelvis(): Transform {
    const rest = this.rests.pelvis;
    const rotation = quatNormalize(
      quatMul(this.pelvisRotation(), rest.Rotation)
    );
    const { rotation: frame, chassis } = this.support;
    const carried = this.carried();
    // The same lift as in `carried`, for the pelvis.
    const turn = quatNormalize(quatMul(carried.Rotation, quatInverse(frame)));
    const unlifted = add(
      add(
        quatRotateVector(turn, sub(chassis, rest.Translation)),
        rest.Translation
      ),
      this.springs.offset
    );
    const lift = sub(carried.Translation, unlifted);
    const offset = sub(
      this.springs.offset,
      vec(0, 0, this.support.groundRest.z)
    );
    return transform(
      rotation,
      [offset, lift, this.pelvisPull, this.heaved(rotation)].reduce(
        add,
        rest.Translation
      )
    );
  }

  /** `0x145393820`. */
  chassis(): Transform {
    const v = this.p.settings.values;
    const carried = this.carried();
    const rotation = turned(
      carried.Rotation,
      axisX(this.support.rotation),
      this.p.driveRoll
    );
    const pelvisTurn = quatNormalize(
      quatMul(this.pelvisRotation(), this.rests.pelvis.Rotation)
    );
    const at = [this.chassisPull, this.heaved(pelvisTurn)].reduce(
      add,
      carried.Translation
    );
    // Against the pelvis it only moves up and down, and a little sideways.
    const pelvis = this.pelvis();
    const rest = quatUnrotateVector(
      this.rests.pelvis.Rotation,
      sub(this.rests.chassis.Translation, this.rests.pelvis.Translation)
    );
    const height = quatUnrotateVector(
      pelvis.Rotation,
      sub(at, pelvis.Translation)
    ).z;
    const sideways = clamp(
      quatUnrotateVector(pelvis.Rotation, this.chassisPull).y,
      -v.ChassisWheelFollowNegativeMaxDistance[1],
      v.ChassisWheelFollowPositiveMaxDistance[1]
    );
    return transform(
      rotation,
      place(
        pelvis,
        vec(rest.x, rest.y + sideways, height + this.pressed(height - rest.z))
      )
    );
  }

  /** `0x145393590`: the load on the chassis, cm down, within what is left
   * of its travel. */
  private pressed(off: number): number {
    const { p } = this;
    const v = p.settings.values;
    const { grounded } = p;
    const travel = v.DriveLoadChassisCompressionDistance;
    const press =
      (clamp01(-p.drive) * v.DriveLoadCatchLiftRatio - clamp01(p.drive)) *
        grounded *
        travel -
      p.carving * v.BrakeCarveChassisCompressionDistance +
      v.BodyHeaveTravel[1] * this.heave;
    const way = Math.sign(press);
    const room = v.ChassisMaxDistanceFromPelvis - way * off;
    return room <= TINY ? 0 : Math.tanh(Math.abs(press) / room) * room * way;
  }

  /** `0x145397730`: a wheel's steering, degrees. */
  yaw(wheel: Wheel, steering: number): number {
    const { p } = this;
    const v = p.settings.values;
    const turning =
      v.TurnInPlaceAnglesDegrees[0] * wheel.side * p.spot +
      (1 - p.spot) * steering;
    let more =
      p.carving * v.BrakeCarveWheelAnglesDegrees[0] * Math.sign(p.carveSide) +
      v.TurnEntrySteeringYawDegrees * p.entry +
      wheel.travelYaw;
    if (Math.abs(more) <= 1e-8) return turning;
    const most = Math.max(
      v.BrakeCarveMaxTotalWheelYawDegrees,
      v.WheelTravelAlignmentMaxYawDegrees,
      Math.abs(turning)
    );
    if (more * turning >= 0)
      more = softClamp(more, Math.max(most - Math.abs(turning), 0), 0.5);
    return clamp(turning + more, -most, most);
  }

  /** `0x1453975d0`: a wheel's camber, degrees. */
  camber(wheel: Wheel): number {
    const { p } = this;
    const v = p.settings.values;
    return (
      wheel.side *
        (v.FlightWheelTuckDegrees * p.flight +
          v.TurnInPlaceAnglesDegrees[1] * p.spot) -
      Math.sign(p.carveSide) *
        p.carving *
        v.BrakeCarveWheelAnglesDegrees[1] *
        (1 - clamp01(v.BrakeCarveBodyRollInfluence))
    );
  }

  /** `0x145396e10`: a wheel's frame: leaning with the pelvis the faster it
   * goes, and steered. */
  steered(base: Quat, yaw: number): Quat {
    const v = this.p.settings.values;
    const { pitch, roll } = this.springs.lean;
    const more = v.WheelAdditionalPelvisLeanMultiplier;
    const leaning = quatNormalize(
      quatMul(rotatorQuaternion(pitch * more, 0, roll * more), base)
    );
    const share =
      this.speed === null
        ? 1
        : smooth(
            this.speed,
            v.WheelIdleLockSpeedThreshold,
            v.WheelFullDynamicLeanSpeed
          );
    return turned(
      quatNormalize(quatSlerp(IDENTITY_QUAT, leaning, share)),
      axisZ(this.support.rotation),
      yaw
    );
  }

  /** `0x145396d00`: a wheel's place at rest, its track widened or narrowed
   * at speed. */
  track(wheel: Wheel): Vec3 {
    const v = this.p.settings.values;
    const s = clamp01(this.p.speedRatio);
    const wide =
      (s * (v.WheelsDistanceMaxSpeed - v.WheelsDistanceMinSpeed) +
        v.WheelsDistanceMinSpeed) *
      clamp01(this.p.surface);
    return add(wheel.rest.Translation, vec(0, wheel.side * wide, 0));
  }

  /** From the chassis to a wheel at rest. */
  fromChassis(wheel: Wheel): Vec3 {
    return sub(wheel.rest.Translation, this.rests.chassis.Translation);
  }

  get both(): readonly [Wheel, Wheel] {
    return [this.wheels.right, this.wheels.left];
  }
}
