/**
 * The monowheel's visible mesh: where the whole model is drawn against the
 * capsule (findings/mw-4-wheel-anim-2027-01-01.md section 2). The same
 * functions as on legs (mesh_pose.ts), by other branches:
 *
 * - it turns after the movement tick (`0x1455a69b0` runs `0x1455ae080`),
 *   not in PhysicsRotation;
 * - its spring turns to a target that itself moves evenly over the frame,
 *   at no more than 540 degrees/s, without the legs' yaw limit;
 * - it leans by its acceleration, more while Throttle Burst runs, and by
 *   its speed;
 * - the shift against the capsule is a spring behind the acceleration;
 * - a jump does not kick it (the base class's slot 122 `0x1453b4000`
 *   answers with nothing).
 *
 * Display only: nothing in the movement reads it.
 */
import type {
  MeshResponseOverride,
  WheelAnimSettings,
} from '../../data/wheel_anim';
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
  type QuatIn,
} from '../../math/quat';
import { rotatorQuaternion } from '../../math/rotator_quat';
import {
  newQuaternionSpringState,
  newVectorSpringState,
  quaternionSpringInterp,
  vectorSpringInterp,
} from '../../math/spring';
import { quatSlerp } from '../../math/transform';
import {
  add,
  lerp,
  safeNormal,
  scale,
  size,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../math/vec';
import type { ValueProvenance } from '../../placeholders';
import type { ThrottleBurst } from '../abilities/burst';
import type { TunedCharacterMovement } from '../tuned_movement';
import { LandingSweep } from './landing';
import {
  meshRelativeLocation,
  type MeshPoseReadout,
  type MeshTransform,
} from './mesh_pose';
import { IDENTITY_TRANSFORM } from './reaction';
import {
  airLean,
  clampTilt,
  MESH_RESPONSE,
  softClamp,
  velocityLean,
  type Tilt,
} from './tilt';
import { clamp, DEG, steps, TINY } from './wheels/wheel_math';

/** degrees/s (`0x44070000`), and the spring's own cap, rad/s. */
const MOST_TURN = 540;
const MOST_SPIN = 3 * Math.PI;
const NO_TILT: Tilt = { pitch: 0, roll: 0 };

const plus = (a: Tilt, b: Tilt): Tilt => ({
  pitch: a.pitch + b.pitch,
  roll: a.roll + b.roll,
});

/** `0x145577ab0`: the lean of a direction; nose up counts a quarter. */
function leanOf(direction: Vec3): Tilt {
  const d = safeNormal(direction);
  return {
    pitch: (Math.atan(d.x) / DEG) * (d.x > 0 ? 0.25 : 1),
    roll: -Math.atan(d.y) / DEG,
  };
}

/** `0x1455842c0`: how far a shift of the pivot leans it, each way no
 * further than `most`. */
export function shiftTilt(offset: Vec3, pivot: Vec3, most: Tilt): Tilt {
  const rest = leanOf(pivot);
  const now = leanOf(add(pivot, offset));
  return clampTilt(
    { pitch: now.pitch - rest.pitch, roll: now.roll - rest.roll },
    most
  );
}

/** `0x145583920` and what follows it: the lean by the acceleration, as the
 * shift shows it, both ways together no more than `most` degrees. */
export function accelerationTilt(
  offset: Vec3,
  { maxOffset }: MeshResponseOverride,
  most: number
): Tilt {
  const steep = Math.tan(clamp(most, 0, 45) * DEG);
  const part = (x: number, full: number) =>
    Math.atan(
      steep * softClamp(x / full, MESH_RESPONSE.tiltDampingStartRatio, 1)
    ) / DEG;
  const pitch = part(offset.x, maxOffset[0]);
  const roll = -part(offset.y, maxOffset[1]);
  const length = Math.hypot(pitch, roll);
  const fit = length <= most ? 1 : most / length;
  return { pitch: pitch * fit, roll: roll * fit };
}

export class WheelMeshPose {
  /** The shift against the capsule, in the capsule's frame, cm
   * (`+0x12c0`). */
  offset: Vec3 = ZERO;
  private offsetState = newVectorSpringState();
  private offsetTarget: Vec3 | null = null;
  private last: {
    place: Vec3;
    speed: Vec3 | null;
    capsule: QuatIn;
  } | null = null;
  /** The mesh's rotation in the world, and its spring. */
  private rotation: Quat | null = null;
  private spring = newQuaternionSpringState();
  private target: Quat | null = null;
  private tilt: Tilt = NO_TILT;
  private readonly landing = new LandingSweep();
  private transform: MeshTransform;

  constructor(
    private readonly movement: TunedCharacterMovement,
    readonly wheel: WheelAnimSettings,
    /** The `Pelvis` bone in the mesh's space (data/model_pivot.ts). */
    readonly pivot: Vec3,
    private readonly burst: Pick<ThrottleBurst, 'isActive'> | null
  ) {
    this.transform = this.placed();
  }

  get base(): Vec3 {
    return vec(0, 0, -this.movement.capsule.halfHeight);
  }

  get pose(): MeshTransform {
    return this.transform;
  }

  /** The shift in the world (`0x145591fa0`). */
  get sway(): Vec3 {
    return quatRotateVector(this.movement.componentRotation, this.offset);
  }

  beforeMovement(): void {
    this.landing.deliver();
  }

  /** After the movement tick: it turns with the last frame's shift, then
   * shifts. */
  afterMovement(dt: number): void {
    this.turn(dt);
    this.shift(dt);
    this.transform = this.placed();
  }

  reset(): void {
    this.offset = ZERO;
    this.offsetState = newVectorSpringState();
    this.offsetTarget = null;
    this.last = null;
    this.rotation = null;
    this.spring = newQuaternionSpringState();
    this.target = null;
    this.tilt = NO_TILT;
    this.landing.reset();
    this.transform = this.placed();
  }

  /** `0x145580570`. */
  private turn(dt: number): void {
    const m = this.movement;
    const walking = m.isMovingOnGround();
    const falling = m.isFalling();
    if (falling)
      this.landing.start({
        collision: m.collision,
        capsule: m.capsule,
        location: m.location,
        velocity: m.velocity,
        rotation: m.componentRotation,
        walkableFloorZ: m.params.walkableFloorZ,
      });
    else this.landing.reset();
    this.tilt = walking || falling ? this.tiltTarget(falling) : NO_TILT;
    const target = quatNormalize(
      quatMul(
        m.componentRotation,
        rotatorQuaternion(this.tilt.pitch, 0, this.tilt.roll)
      )
    );
    const { response } = this.wheel;
    const own = m.properties.meshRotationStiffnessDamping;
    const [stiffness, damping] =
      walking && response.groundRotation[0] > TINY
        ? response.groundRotation
        : [own.x * (falling ? 0.5 : 1), own.y];
    const before = this.rotation ?? m.componentRotation;
    const from = this.target ?? target;
    const near = quatDot(from, target) < 0 ? quatScale(target, -1) : target;
    let now: Quat = [...before];
    steps(dt, (h, t) => {
      now = quaternionSpringInterp(
        now,
        quatNormalize(quatSlerp(from, near, t)),
        this.spring,
        stiffness,
        damping,
        h,
        1,
        0
      );
    });
    this.target = target;
    const spin = size(this.spring.angularVelocity);
    if (spin > MOST_SPIN)
      this.spring.angularVelocity = scale(
        this.spring.angularVelocity,
        MOST_SPIN / spin
      );
    // `0x145587100`.
    const close = quatDot(before, now) < 0 ? quatScale(now, -1) : now;
    const angle = 2 * Math.acos(Math.min(Math.abs(quatDot(before, close)), 1));
    const most = MOST_TURN * dt * DEG;
    this.rotation = quatNormalize(
      angle > most && angle > TINY
        ? quatSlerp(before, close, most / angle)
        : close
    );
  }

  private tiltTarget(falling: boolean): Tilt {
    const m = this.movement;
    const { response } = this.wheel;
    const r = MESH_RESPONSE;
    const limit = falling ? 0.5 : 1;
    const most = clamp(
      falling
        ? response.airTilt
        : this.burst?.isActive
          ? response.burstTilt
          : response.groundTilt,
      0,
      45
    );
    let tilt = plus(
      shiftTilt(this.offset, this.pivot, {
        pitch: r.maxTilt.pitch * limit,
        roll: r.maxTilt.roll * limit,
      }),
      most > TINY ? accelerationTilt(this.offset, response, most) : NO_TILT
    );
    const [pitch, roll] = response.velocityTilt;
    const forward = m.forwardVector();
    if (!falling) {
      tilt = plus(
        tilt,
        velocityLean(forward, m.velocity, response.velocityTiltFullSpeed, {
          pitch,
          roll,
        })
      );
      return clampTilt(tilt, {
        pitch: r.maxTilt.pitch + pitch + most,
        roll: r.maxTilt.roll + roll + most,
      });
    }
    tilt = plus(
      tilt,
      airLean({
        forward,
        velocity: m.velocity,
        input: m.consumedInput,
        acceleration: m.acceleration,
        maxAcceleration: m.getMaxAcceleration(),
      })
    );
    tilt = this.landing.backPitch(tilt, m.velocity);
    return clampTilt(tilt, {
      pitch: Math.max(
        r.landingBackPitch,
        Math.max(r.verticalPitch.rising, r.verticalPitch.falling) +
          1.5 * r.maxTilt.pitch +
          most
      ),
      roll: 1.5 * r.maxTilt.roll + most,
    });
  }

  /** `0x1455ab8b0`, for an animation that is not a legged one. */
  private shift(dtIn: number): void {
    const m = this.movement;
    const dt = Math.min(dtIn, 1);
    if (dt <= TINY) return;
    const capsule = m.componentRotation;
    const place = add(m.location, quatRotateVector(capsule, this.base));
    const { last } = this;
    const speed = last && scale(sub(place, last.place), 1 / dt);
    let acceleration = ZERO;
    if (last) {
      // What it has carries over as the capsule turns.
      const carry = (v: Vec3) =>
        quatUnrotateVector(capsule, quatRotateVector(last.capsule, v));
      this.offset = carry(this.offset);
      this.offsetState.velocity = carry(this.offsetState.velocity);
      this.offsetTarget = this.offsetTarget && carry(this.offsetTarget);
      if (speed && last.speed)
        acceleration = quatUnrotateVector(
          capsule,
          scale(sub(speed, last.speed), 1 / dt)
        );
    }
    this.last = { place, speed, capsule };
    const { maxOffset, accelerationScale, translation } = this.wheel.response;
    const lag = (a: number, full: number) =>
      -Math.tanh(a / accelerationScale) * full;
    const target =
      m.isMovingOnGround() || m.isFalling()
        ? vec(
            lag(acceleration.x, maxOffset[0]),
            lag(acceleration.y, maxOffset[1]),
            lag(acceleration.z, maxOffset[2])
          )
        : ZERO;
    const from = this.offsetTarget ?? target;
    steps(dt, (h, t) => {
      this.offset = vectorSpringInterp(
        this.offset,
        lerp(from, target, t),
        this.offsetState,
        translation[0],
        translation[1],
        h,
        1,
        0
      );
    });
    this.offsetTarget = target;
  }

  /** `0x14557c470`, without a reaction. */
  private placed(): MeshTransform {
    const m = this.movement;
    const capsule = m.componentRotation;
    const rotation = this.rotation ?? ([...capsule] as Quat);
    const relative = meshRelativeLocation({
      capsuleRotation: capsule,
      meshRotation: rotation,
      reaction: IDENTITY_TRANSFORM,
      offset: this.offset,
      pivot: this.pivot,
      base: this.base,
    });
    return {
      location: add(m.location, quatRotateVector(capsule, relative)),
      rotation,
    };
  }

  readout(): MeshPoseReadout {
    return {
      relative: quatRotator(
        quatMul(
          quatInverse(this.movement.componentRotation),
          this.rotation ?? IDENTITY_QUAT
        )
      ),
      tilt: this.tilt,
      offset: this.offset,
      flyBlend: this.movement.isFalling() ? 1 : 0,
      reactions: 0,
    };
  }

  provenance(): ValueProvenance[] {
    const r = this.readout();
    const { response: s, animClass } = this.wheel;
    const o = r.offset;
    return [
      {
        name: 'Model rotation',
        value: `yaw ${r.relative.yaw.toFixed(1)}, pitch ${r.relative.pitch.toFixed(1)}, roll ${r.relative.roll.toFixed(1)} from the capsule; spring (${s.groundRotation.join(', ')}) on the floor`,
        source: 'finding',
        note: "the monowheel's branch of 0x145580570: a spring to the capsule's rotation and the tilt, at most 540 deg/s (findings/mw-4-wheel-anim-2027-01-01.md)",
      },
      {
        name: 'Model tilt target',
        value: `pitch ${r.tilt.pitch.toFixed(1)}, roll ${r.tilt.roll.toFixed(1)}`,
        source: 'finding',
        note: `by the shift, the acceleration (${s.groundTilt} degrees, ${s.burstTilt} in Throttle Burst, ${s.airTilt} in the air) and the speed (${s.velocityTilt.join(', ')}); ${animClass}'s MeshMovementResponseSettingsOverride`,
      },
      {
        name: 'Model shift',
        value: `(${o.x.toFixed(0)}, ${o.y.toFixed(0)}, ${o.z.toFixed(0)}) cm of (${s.maxOffset.join(', ')})`,
        source: 'finding',
        note: 'a spring behind the acceleration (0x1455ab8b0, not a legged animation)',
      },
    ];
  }
}
