/**
 * One wheel: its rest, the ground under it, its spring and its spin
 * (`SMonowheelWheelData`, 0x450 bytes: right at `+0x19a0`, left at
 * `+0x1df0`). Poses are in the mesh's space, contacts in the world.
 */
import type { CollisionWorld } from '../../../collision/world';
import type { WheelAnimValues } from '../../../data/wheel_anim';
import {
  quatMul,
  quatNormalize,
  quatRotateVector,
  quatUnrotateVector,
  type Quat,
  type QuatIn,
} from '../../../math/quat';
import {
  newVectorSpringState,
  vectorSpringInterp,
  type VectorSpringState,
} from '../../../math/spring';
import { axisAngle, type Transform } from '../../../math/transform';
import {
  add,
  addScaled,
  cross,
  dot,
  lerp,
  neg,
  safeNormal,
  scale,
  size,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../../math/vec';
import type { WheelInput } from './posture';
import {
  across,
  approach,
  axisX,
  axisY,
  clamp01,
  DEG,
  place,
  sineBetween,
  steps,
  TINY,
} from './wheel_math';

const UP = vec(0, 0, 1);
/** Half a tyre's width, of its radius, and at least, cm. */
const TYRE_WIDTH = 0.22;
const TYRE_WIDTH_MIN = 12;

export interface WheelPose {
  rotation: Quat;
  position: Vec3;
}

interface Ground {
  point: Vec3;
  normal: Vec3;
}

/** `0x14538f440`: a direction turned toward another by `share`. */
function turnToward(from: Vec3, to: Vec3, share: number): Vec3 {
  const cosine = dot(from, to);
  if (cosine < 0) return to;
  const angle = Math.acos(Math.min(cosine, 1));
  const side = safeNormal(sub(to, scale(from, cosine)));
  if (angle <= TINY || size(side) === 0) return to;
  const a = clamp01(share) * angle;
  return safeNormal(add(scale(side, Math.sin(a)), scale(from, Math.cos(a))));
}

export class Wheel {
  /** 1 on the right (+Y), -1 on the left. */
  readonly side: 1 | -1;
  /** The way it rolls and its axle at rest. */
  readonly forward: Vec3;
  readonly axle: Vec3;
  readonly radius: number;
  /** From the chassis to it at rest, cm (`+0x348`). */
  readonly reach: number;

  /** What it stands on, or null; its share of the weight (`+0x344`). */
  ground: Ground | null = null;
  load = 0;
  /** Steering by the way it goes, degrees (`+0xb8`). */
  travelYaw = 0;
  pose: WheelPose;
  /** Its turn about the axle, degrees, and the speed of it. */
  spin = 0;
  spinSpeed = 0;
  /** Lifted off its side in a curve, degrees, and the shift of that
   * (`+0x350`, `+0x354`, `+0x358`). */
  lift = 0;
  lifted = 0;
  liftShift: Vec3 = ZERO;

  private spring: Vec3;
  private springState: VectorSpringState = newVectorSpringState();
  private springFrom: Vec3 | null = null;
  /** The contact in the mesh's space, filtered, and how long it is
   * missing. */
  private seen: (Ground & { missing: number }) | null = null;
  private center: Vec3 | null = null;

  constructor(
    readonly rest: Transform,
    chassisRest: Vec3,
    private readonly values: WheelAnimValues
  ) {
    const { Rotation, Translation } = rest;
    this.side = Translation.y < 0 ? -1 : 1;
    this.forward = safeNormal(axisX(Rotation));
    this.axle = safeNormal(axisY(Rotation));
    this.radius = values.WheelRadiusOverride;
    this.reach = size(sub(chassisRest, Translation));
    this.spring = Translation;
    this.pose = { rotation: Rotation, position: Translation };
  }

  reset(): void {
    this.ground = null;
    this.load = 0;
    this.travelYaw = 0;
    this.spin = 0;
    this.spinSpeed = 0;
    this.lift = 0;
    this.lifted = 0;
    this.liftShift = ZERO;
    this.seen = null;
    this.center = null;
    this.pose = {
      rotation: this.rest.Rotation,
      position: this.rest.Translation,
    };
    this.restartSpring(this.rest.Translation);
  }

  /** The spring starts again from `place`, at rest. */
  restartSpring(from: Vec3): void {
    this.spring = from;
    this.springState = newVectorSpringState();
    this.springFrom = null;
  }

  /** The lowest point of the wheel at rest. */
  get restBottom(): Vec3 {
    return addScaled(this.rest.Translation, UP, -this.radius);
  }

  /** `0x145397d90`: from its centre to the ground along `up`, leaning as
   * it is. */
  extent(up: Vec3, rotation: QuatIn | null, roll: number): number {
    const r = this.rollingRadius;
    let axle = this.axle;
    if (rotation)
      axle = safeNormal(
        quatRotateVector(
          rotation,
          quatRotateVector(axisAngle(this.forward, roll * DEG), axle)
        )
      );
    const lean =
      Math.abs(dot(axle, safeNormal(up))) - Math.abs(dot(this.axle, UP));
    return Math.max(lean * this.halfWidth + sineBetween(axle, up) * r, 0);
  }

  get rollingRadius(): number {
    return this.radius / Math.max(sineBetween(this.axle, UP), TINY);
  }

  get halfWidth(): number {
    return Math.max(this.rollingRadius * TYRE_WIDTH, TYRE_WIDTH_MIN);
  }

  /** `0x1453aae00`: what is under it, by a line through its place at rest
   * along the gravity. On the floor only. */
  trace(
    input: WheelInput,
    collision: CollisionWorld,
    walkableFloorZ: number
  ): void {
    const { mesh, dt, walking } = input;
    const v = this.values;
    let found: Ground | null = null;
    if (walking) {
      const up = safeNormal(quatUnrotateVector(mesh.Rotation, UP));
      const rest = this.rest.Translation;
      const from = place(mesh, addScaled(rest, up, -this.extent(up, null, 0)));
      const reach = Math.max(Math.abs(rest.z), this.radius);
      const hit = collision.lineTrace(
        addScaled(from, UP, reach),
        addScaled(from, UP, -reach)
      );
      if (hit && !hit.startPenetrating && hit.impactNormal.z >= walkableFloorZ)
        found = {
          point: quatUnrotateVector(
            mesh.Rotation,
            sub(hit.impactPoint, mesh.Translation)
          ),
          normal: safeNormal(
            quatUnrotateVector(mesh.Rotation, hit.impactNormal)
          ),
        };
    }
    const { seen } = this;
    if (found) {
      const share = (rate: number) => 1 - Math.exp(-rate * dt);
      this.seen = {
        point: seen
          ? lerp(seen.point, found.point, share(v.WheelContactPointFilterSpeed))
          : found.point,
        normal: seen
          ? turnToward(
              seen.normal,
              found.normal,
              share(v.WheelContactNormalFilterSpeed)
            )
          : found.normal,
        missing: 0,
      };
    } else if (seen) {
      // It rides over a short gap.
      const missing = seen.missing + dt;
      this.seen =
        walking && missing <= v.WheelContactMissGraceSeconds
          ? { ...seen, missing }
          : null;
    }
    this.load = 0;
    this.ground = this.seen && {
      point: place(mesh, this.seen.point),
      normal: safeNormal(quatRotateVector(mesh.Rotation, this.seen.normal)),
    };
  }

  /** `0x1453b3590`: where its centre is when it stands on the ground, in
   * the mesh's space; null in the air. */
  standing(mesh: Transform, rotation: QuatIn, roll: number): Vec3 | null {
    const { ground } = this;
    if (!ground) return null;
    const normal = quatUnrotateVector(mesh.Rotation, ground.normal);
    return quatUnrotateVector(
      mesh.Rotation,
      sub(
        addScaled(
          ground.point,
          ground.normal,
          this.extent(normal, rotation, roll)
        ),
        mesh.Translation
      )
    );
  }

  /** The spring of `0x1453aecc0`, toward `target`. */
  follow(target: Vec3, dt: number): void {
    const v = this.values;
    const from = this.springFrom ?? target;
    steps(dt, (h, t) => {
      this.spring = vectorSpringInterp(
        this.spring,
        lerp(from, target, t),
        this.springState,
        v.WheelSpringStiffness,
        v.WheelSpringDamping,
        h,
        1,
        0
      );
    });
    this.springFrom = target;
    this.pose = { ...this.pose, position: this.spring };
  }

  /** Its rotation from `steered` (body.ts) and its camber. */
  face(steered: QuatIn, roll: number): void {
    this.pose = {
      ...this.pose,
      rotation: quatNormalize(
        quatMul(
          steered,
          quatMul(this.rest.Rotation, axisAngle(this.forward, roll * DEG))
        )
      ),
    };
  }

  /** `0x1453982a0`: the way it rolls on a floor, in the world. */
  rolling(mesh: QuatIn, steered: QuatIn, roll: number, normal: Vec3): Vec3 {
    const world = (a: Vec3) =>
      quatRotateVector(mesh, quatRotateVector(steered, a));
    const forward = safeNormal(across(world(this.forward), normal));
    const axle = world(
      quatRotateVector(axisAngle(this.forward, roll * DEG), this.axle)
    );
    const way = safeNormal(cross(normal, axle));
    if (size(way) === 0) return forward;
    return dot(way, forward) < 0 ? neg(way) : way;
  }

  /** `0x1453ce0a0`: it turns by the way its centre goes over the floor. */
  roll(
    input: WheelInput,
    shift: Vec3,
    steered: QuatIn,
    roll: number,
    held: boolean
  ): void {
    const { mesh, dt } = input;
    const center = place(
      mesh,
      add(sub(this.pose.position, this.liftShift), shift)
    );
    const last = this.center;
    const { ground } = this;
    if (held) {
      this.center = center;
      this.spinSpeed = 0;
    } else if (!ground) {
      this.center = null;
      const rate = this.values.WheelAirborneSpinBlendOutSpeed;
      const keep = Math.exp(-rate * dt);
      this.spin = wrap(this.spin + ((1 - keep) / rate) * this.spinSpeed);
      this.spinSpeed *= keep;
    } else {
      this.center = center;
      if (!last || dt <= TINY) {
        this.spinSpeed = 0;
        return;
      }
      const way = across(sub(center, last), ground.normal);
      const ahead = this.rolling(mesh.Rotation, steered, roll, ground.normal);
      const turn = -dot(way, ahead) / this.rollingRadius / DEG;
      this.spin = wrap(this.spin + turn);
      this.spinSpeed = turn / dt;
    }
  }

  /** `0x1453ce8f0`: moving, it turns the way it goes. */
  align(input: WheelInput, steered: QuatIn, roll: number, held: boolean): void {
    const v = this.values;
    let target = 0;
    if (!held && this.ground) {
      const { normal } = this.ground;
      const velocity = across(input.velocity, normal);
      const fast = smooth01(size(velocity), v.WheelTravelAlignmentSpeedRange);
      const ahead = this.rolling(input.mesh.Rotation, steered, roll, normal);
      let way = safeNormal(velocity);
      if (fast > TINY && size(way) > 0) {
        if (dot(way, ahead) < 0) way = neg(way);
        const off =
          Math.asin(Math.min(Math.max(dot(cross(ahead, way), normal), -1), 1)) /
          DEG;
        const most = 2 * v.WheelTravelAlignmentMaxYawDegrees;
        const past = Math.sign(off) * Math.max(Math.abs(off) - 5, 0);
        target = Math.min(Math.max(past + this.travelYaw, -most), most) * fast;
      }
    }
    this.travelYaw = approach(this.travelYaw, target, 10, input.dt);
  }
}

const smooth01 = (x: number, [lo, hi]: readonly [number, number]): number => {
  const t = clamp01((x - lo) / (hi - lo));
  return (3 - 2 * t) * t * t;
};

/** Degrees in (-360, 360), as UE's fmod leaves them. */
const wrap = (degrees: number): number => degrees % 360;
