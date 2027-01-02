/**
 * The monowheel's reactions to being steered: turning on the spot, the
 * wheels swinging out in a curve, turning in, carving while it brakes, and
 * the drive's load (findings/mw-4-wheel-anim-2027-01-01.md section 1).
 * Each takes its target from the movement and follows it.
 */
import { quatUnrotateVector, type Quat } from '../../../math/quat';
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
import {
  across,
  approach,
  axisX,
  axisY,
  axisZ,
  clamp,
  clamp01,
  DEG,
  FloatSpring,
  smooth,
  TINY,
} from './wheel_math';

const UP = vec(0, 0, 1);

/** `0x1453cbef0`: turning on the spot, by the yaw rate at low speed. */
export class TurnInPlace {
  private readonly spring: FloatSpring;

  constructor(private readonly p: Posture) {
    this.spring = new FloatSpring(
      p.settings.values.TurnInPlaceSpringStiffnessDamping
    );
  }

  reset(): void {
    this.spring.reset();
  }

  /** `yawRate`, degrees/s. */
  update(input: WheelInput, yawRate: number, first: boolean): void {
    const { p } = this;
    const v = p.settings.values;
    let target = 0;
    if (input.walking && !first) {
      const speed = size(across(input.velocity, UP));
      const slow =
        1 -
        smooth(
          speed,
          v.TurnInPlaceFullPlanarSpeed,
          v.TurnInPlaceMaxPlanarSpeed
        );
      const [from, full] = v.TurnInPlaceYawRateRange;
      target =
        Math.sign(yawRate) * slow * smooth(Math.abs(yawRate), from, full);
    }
    p.turnTarget = target;
    p.turn = this.spring.update(target, input.dt);
  }
}

/** `0x1453ca610`: in a curve the pair of wheels swings to the outside,
 * like a trailer: by the way travelled, not by the time. */
export class TurnArc {
  /** The shift's slope over the way (`+0x276c`). */
  private slope = 0;
  /** The wheels' steering that goes with it, degrees (`+0x2770`). */
  steering = 0;
  private last: Vec3 | null = null;

  constructor(private readonly p: Posture) {}

  reset(): void {
    this.slope = 0;
    this.steering = 0;
    this.last = null;
    this.p.arc = 0;
  }

  /** `yaw`: the mesh's turn, rad/s. `held`: standing or turning on the
   * spot. */
  update(input: WheelInput, yaw: number, held: boolean): void {
    const { p } = this;
    const v = p.settings.values;
    const { dt } = input;
    const from = this.last;
    this.last = input.mesh.Translation;
    if (!from) return;
    const moved = across(sub(this.last, from), UP);
    const forward = safeNormal(across(axisX(input.mesh.Rotation), UP));
    if (p.arcLimit <= TINY && Math.abs(p.arc) <= 1e-8) {
      this.slope = 0;
      this.steering = 0;
      return;
    }
    if (!input.walking || held) {
      const fade = Math.exp(-10 * dt);
      this.slope = 0;
      p.arc *= fade;
      this.steering *= fade;
      return;
    }
    const velocity = across(input.velocity, UP);
    const ahead = dot(velocity, forward);
    const speed = size(velocity);
    const along = speed <= TINY ? 0 : clamp(ahead / speed, -1, 1);
    const ease = (x: number) => (3 - 2 * x) * x * x;
    const bySpeed = ease(
      clamp01(
        (Math.abs(ahead) - v.TurnArcStartSpeed) /
          (v.TurnArcFullSpeed - v.TurnArcStartSpeed)
      )
    );
    const byTurn = ease(
      clamp01(Math.abs(yaw) / DEG / v.TurnArcFullYawRateDegreesPerSecond)
    );
    const target = -Math.sign(yaw) * bySpeed * byTurn * p.arcLimit * along;
    const most = Math.min(v.TurnArcMaxSteeringAngleDegrees, 45);
    const steep = Math.tan(most * DEG);
    const wanted = () =>
      clamp(Math.atan(along * this.slope) / DEG, -most, most);
    let way = Math.abs(dot(moved, forward));
    if (way <= TINY) {
      this.steering = approach(this.steering, wanted(), 10, dt);
      return;
    }
    const limit = Math.max(Math.abs(p.arc), p.arcLimit);
    const lag = Math.max(v.TurnArcSteeringResponseDistance, 1);
    while (way > TINY) {
      const step = Math.min(way, 10);
      const slope = clamp(
        (target - p.arc) / Math.max(v.TurnArcResponseDistance, 1),
        -steep,
        steep
      );
      const keep = Math.exp(-step / lag);
      const off = this.slope - slope;
      this.slope = slope + off * keep;
      p.arc = clamp(
        p.arc + off * lag * (1 - keep) + slope * step,
        -limit,
        limit
      );
      way -= step;
    }
    this.steering = wanted();
  }
}

/** `0x1453b5770`: braking, the wheels turn across the way it goes, to the
 * side it turns to (or either). */
export class BrakeCarve {
  /** The side is kept while it lasts (`+0x27b8`). */
  private taken = false;

  constructor(
    private readonly p: Posture,
    private readonly random: () => number
  ) {}

  reset(): void {
    this.taken = false;
    this.p.carve = 0;
    this.p.carveSide = 1;
  }

  /** `acceleration`: the mesh's, in its own space. */
  update(
    input: WheelInput,
    support: Quat | null,
    acceleration: Vec3,
    held: boolean
  ): void {
    const { p } = this;
    const v = p.settings.values;
    let target = 0;
    let side = 1;
    if (!held && input.walking) {
      const mesh = input.mesh.Rotation;
      const up = support ? axisZ(support) : UP;
      const forward = support ? axisX(support) : vec(1, 0, 0);
      const velocity = across(quatUnrotateVector(mesh, input.velocity), up);
      const speed = size(velocity);
      side = dot(velocity, forward) < -TINY ? -1 : 1;
      const fast = smooth(speed, ...v.BrakeCarveSpeedRange);
      if (fast > TINY) {
        const way = scale(velocity, 1 / speed);
        const slowing = Math.max(-dot(across(acceleration, up), way), 0);
        const braking = smooth(
          slowing / Math.max(Math.abs(input.maxBrakingDeceleration), 1),
          ...v.BrakeCarveDecelerationRatioRange
        );
        const push = safeNormal(
          across(quatUnrotateVector(mesh, input.acceleration), up)
        );
        // Without input it brakes in full; else as far as it points back.
        const back = size(push) === 0 ? 1 : clamp01(-dot(push, way));
        const over =
          input.maxSpeed <= TINY
            ? 0
            : clamp01(
                (speed - input.maxSpeed) / Math.max(input.maxSpeed * 0.15, 100)
              );
        target = Math.max(back, over) * braking * fast;
      }
    }
    if (!this.taken) {
      if (target > 0.02) {
        p.carveSide =
          Math.abs(p.yawRate) > 0.25
            ? Math.sign(p.yawRate)
            : side * (this.random() < 0.5 ? -1 : 1);
        this.taken = true;
      }
    } else if (target <= 0.01 && p.carve <= 0.02) this.taken = false;
    const [growing, fading] = v.BrakeCarveBlendSpeeds;
    p.carve = approach(
      p.carve,
      target,
      target > p.carve ? growing : fading,
      input.dt
    );
  }
}

/** `0x1453cb3a0`: the wheels turn into a curve as the input asks for it. */
export class TurnEntry {
  constructor(private readonly p: Posture) {}

  reset(): void {
    this.p.entry = 0;
  }

  update(input: WheelInput, support: Quat | null, held: boolean): void {
    const { p } = this;
    const v = p.settings.values;
    let target = 0;
    if (!held && input.walking) {
      const mesh = input.mesh.Rotation;
      const up = support ? axisZ(support) : UP;
      const right = safeNormal(
        across(support ? axisY(support) : vec(0, 1, 0), up)
      );
      const push = safeNormal(
        across(quatUnrotateVector(mesh, input.moveInput), up)
      );
      const speed = size(across(quatUnrotateVector(mesh, input.velocity), up));
      const sideways = dot(push, right) * clamp01(size(input.moveInput));
      target =
        Math.sign(sideways) *
        smooth(Math.abs(sideways), ...v.TurnEntryIntentRange) *
        smooth(speed, ...v.TurnEntrySpeedRange);
    }
    const now = p.entry;
    const growing =
      Math.abs(now) > 1e-8
        ? now * target > 0 && Math.abs(target) > Math.abs(now)
        : Math.abs(target) > TINY;
    const [grow, other] = v.TurnEntryResponseSpeeds;
    p.entry = clamp(
      approach(now, target, growing ? grow : other, input.dt),
      -1,
      1
    );
  }
}

/** `0x1453bb350`: how hard it pushes forward: the input, and how far it is
 * from its top speed. */
export class DriveLoad {
  private readonly spring: FloatSpring;

  constructor(private readonly p: Posture) {
    this.spring = new FloatSpring(
      p.settings.values.DriveLoadSpringStiffnessDamping
    );
  }

  reset(): void {
    this.spring.reset();
  }

  update(input: WheelInput): void {
    const { p } = this;
    const v = p.settings.values;
    const mesh = input.mesh.Rotation;
    let target = 0;
    const flat = ({ x, y }: Vec3) => vec(x, y, 0);
    const push = input.walking
      ? flat(quatUnrotateVector(mesh, input.acceleration))
      : ZERO;
    const force = size(push);
    if (force > TINY) {
      const velocity = flat(quatUnrotateVector(mesh, input.velocity));
      // Not while it pushes against the way it goes.
      if (size(velocity) <= TINY || dot(velocity, push) >= 0) {
        const from = v.DriveLoadStartSpeedDelta;
        const short = Math.max(input.maxSpeed - velocity.x, 0);
        target =
          clamp01((short - from) / (v.DriveLoadFullSpeedDelta - from)) *
          clamp01(push.x / force) *
          clamp01(force / Math.max(input.maxAcceleration, TINY));
      }
    }
    p.driveTarget = target;
    p.drive = this.spring.update(target, input.dt);
  }
}
