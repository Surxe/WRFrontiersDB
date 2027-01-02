/**
 * The body's rise and dip (`0x1453b4800`: the drive pushes it down, the
 * air lets it out, a landing and bumps shake it), its lean in the air, and
 * how far it trails the ground's height (`0x1453bd2a0`, `0x14539a660`).
 */
import {
  quatInverse,
  quatRotateVector,
  quatUnrotateVector,
  type Quat,
} from '../../../math/quat';
import {
  dot,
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
  approach,
  axisZ,
  clamp,
  clamp01,
  FloatSpring,
  place,
  smooth,
  softClamp,
  softClampTo,
  steps,
  TINY,
} from './wheel_math';

const UP = vec(0, 0, 1);

export class Heave {
  private readonly spring: FloatSpring;
  /** Bumps of the ground, fading (`+0x27f0`). */
  private bumps = 0;
  /** The plane's place in the capsule's frame, and by which wheels. */
  private last: { point: Vec3; wheels: string } | null = null;

  constructor(private readonly p: Posture) {
    this.spring = new FloatSpring(
      p.settings.values.BodyHeaveSpringStiffnessDamping
    );
  }

  reset(): void {
    this.spring.reset();
    this.bumps = 0;
    this.last = null;
  }

  /** `ground`: the plane's place in the world, and which wheels stand on
   * it; `landed`: the velocity it came down with. */
  update(
    input: WheelInput,
    ground: { point: Vec3; wheels: string } | null,
    landed: Vec3 | null
  ): void {
    const { p } = this;
    const v = p.settings.values;
    const { dt, walking } = input;
    const rise = Math.tanh(
      dot(input.velocity, UP) / Math.max(v.BodyHeaveFullAirborneSpeed, 1)
    );
    // Down by the drive's load; out in the air, a little less when falling.
    const press = walking
      ? clamp01(p.driveTarget) * clamp01(v.DriveLoadBodyCompressionAlpha)
      : (Math.max(-rise, 0) * 0.15 - (Math.max(rise, 0) * 0.2 + 1)) *
        clamp01(v.BodyHeaveAirborneExtension);
    let bump = 0;
    const { last } = this;
    this.last = null;
    if (walking && ground) {
      const inverse = quatInverse(input.capsule.Rotation);
      const point = quatRotateVector(
        inverse,
        sub(ground.point, input.capsule.Translation)
      );
      this.last = { point, wheels: ground.wheels };
      if (last?.wheels === ground.wheels)
        bump =
          (dot(sub(point, last.point), quatRotateVector(inverse, UP)) /
            Math.max(v.BodyHeaveTravel[0], 1)) *
          v.BodyHeaveTerrainResponse;
    }
    const fade = v.BodyHeaveTerrainRecoverySpeed;
    const keep = Math.exp(-dt * fade);
    if (fade > TINY && dt > TINY) bump *= (1 - keep) / (dt * fade);
    this.bumps = clamp(keep * this.bumps + bump, -4, 4);
    if (landed)
      this.spring.kick(
        smooth(Math.max(-dot(landed, UP), 0), 0, v.BodyHeaveFullLandingSpeed) *
          v.BodyHeaveLandingImpulse
      );
    p.heave = this.spring.update(
      Math.tanh(softClamp(this.bumps, 1, 0.25) + press),
      dt
    );
    this.fly(input, rise);
  }

  /** The body's lean in the air, by the way it goes. */
  private fly(input: WheelInput, rise: number): void {
    const { p } = this;
    const v = p.settings.values;
    const { dt, walking } = input;
    const rate = v.FlightPoseBlendSpeeds[walking ? 1 : 0];
    p.flight = approach(p.flight, walking ? 0 : 1, rate, dt);
    let pitch = 0;
    let roll = 0;
    if (!walking) {
      const level = across(input.velocity, UP);
      const way = safeNormal(quatUnrotateVector(input.mesh.Rotation, level));
      const fast = smooth(size(level), 0, v.FlightFullPlanarSpeed);
      const [byPitch, byRoll] = v.FlightBodyLeanDegrees;
      const [rising, falling] = v.FlightVerticalLeanDegrees;
      roll = byRoll * way.y * fast;
      pitch = softClamp(
        (rise < 0 ? falling : rising) * rise - byPitch * way.x * fast,
        20,
        0.25
      );
    }
    p.flightPitch = approach(p.flightPitch, pitch, rate, dt);
    p.flightRoll = approach(p.flightRoll, roll, rate, dt);
  }
}

/** The shifts along the capsule's up, in the mesh's space. */
export interface HeightShifts {
  body: Vec3;
  chassis: Vec3;
  wheels: Vec3;
}

export const NO_SHIFTS: HeightShifts = {
  body: ZERO,
  chassis: ZERO,
  wheels: ZERO,
};

export class GroundHeight {
  /** The body's height (`+0x2824`) and its speed, cm. */
  private height: number | null = null;
  private speed = 0;
  private from = 0;
  /** How far behind it is: the body (`+0x2828`) and the wheels
   * (`+0x2868`), cm. */
  private lag = 0;
  private wheelLag = 0;
  private readonly settling: FloatSpring;
  private settled = false;
  shifts: HeightShifts = NO_SHIFTS;
  /** The wheels' shift, cm (`+0x286c`). */
  gap = 0;

  constructor(private readonly p: Posture) {
    this.settling = new FloatSpring(
      p.settings.values.GroundHeightFollowSpringStiffnessDamping
    );
  }

  reset(): void {
    this.height = null;
    this.speed = 0;
    this.lag = 0;
    this.wheelLag = 0;
    this.settling.reset();
    this.settled = false;
    this.shifts = NO_SHIFTS;
    this.gap = 0;
  }

  /** `0x1453bd2a0`: a spring behind the mesh's height, which knows the
   * slope it goes up. */
  follow(input: WheelInput, support: Quat | null): void {
    const v = this.p.settings.values;
    const now = dot(input.mesh.Translation, UP);
    const most = v.GroundHeightFollowMaxSpeed;
    let climb = dot(input.velocity, UP);
    if (input.walking && support) {
      const normal = safeNormal(
        quatRotateVector(input.mesh.Rotation, axisZ(support))
      );
      const level = across(input.velocity, UP);
      const upright = dot(normal, UP);
      if (upright > TINY && size(level) > TINY)
        climb = -dot(level, normal) / upright;
    }
    climb = clamp(climb, -most, most);
    if (this.height === null) {
      this.height = now;
      this.speed = climb;
    } else {
      const [stiffness, damping] = v.GroundHeightFollowSpringStiffnessDamping;
      const k = Math.sqrt(stiffness);
      const { from } = this;
      const cap = v.GroundHeightFollowMaxAcceleration;
      steps(input.dt, (h, t) => {
        const force = clamp(
          (from + (now - from) * t - this.height!) * k * k +
            (climb - this.speed) * 2 * damping * k,
          -cap,
          cap
        );
        this.speed = clamp(this.speed + force * h, -most, most);
        this.height! += this.speed * h;
      });
    }
    this.from = now;
    const soft = v.GroundHeightTravelSoftZoneFraction;
    this.lag = softClampTo(
      this.height - now,
      ...v.GroundHeightBodyTravel,
      soft
    );
    this.wheelLag = softClampTo(
      this.lag,
      ...v.GroundHeightWheelModuleTravel,
      soft
    );
  }

  /** `0x14539a660`: what of it shows. `extent` gives a wheel's distance
   * from its centre to the ground along the contact's normal. */
  apply(
    input: WheelInput,
    wheels: readonly Wheel[],
    extent: (wheel: Wheel) => number
  ): void {
    const v = this.p.settings.values;
    let down = this.wheelLag;
    if (down < 0) {
      // No deeper into the ground than a tyre gives.
      let deepest = 0;
      for (const wheel of wheels) {
        const { ground } = wheel;
        const upright = ground ? dot(ground.normal, UP) : 0;
        if (!ground || upright <= TINY) continue;
        const height = dot(
          sub(place(input.mesh, wheel.pose.position), ground.point),
          ground.normal
        );
        const give =
          wheel.radius * Math.min(v.GroundHeightWheelMaxPenetrationRatio, 0.25);
        deepest = Math.max(
          down,
          Math.min((-give - (height - extent(wheel))) / upright, 0)
        );
        down = deepest;
      }
    }
    const between = down - this.lag;
    if (!this.settled) {
      this.settled = true;
      this.settling.reset(between);
    }
    const settling = this.settling.update(between, input.dt);
    const up = quatUnrotateVector(input.mesh.Rotation, UP);
    const body = down - settling;
    this.gap = down;
    this.shifts = {
      body: scale(up, body),
      chassis: scale(
        up,
        clamp01(v.GroundHeightChassisWheelFollowAlpha) * settling + body
      ),
      wheels: scale(up, down),
    };
  }
}
