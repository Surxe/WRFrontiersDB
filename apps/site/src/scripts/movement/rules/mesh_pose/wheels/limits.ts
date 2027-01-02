/**
 * What holds the two wheels to the chassis: the pair stays its track apart
 * and near its rest (`0x1453accb0`), the inner wheel lifts off in a curve
 * that asks for more (`0x1453cdc90`), and the chassis and the pelvis give
 * way to them (`0x1453b7390`).
 */
import {
  IDENTITY_QUAT,
  quatNormalize,
  quatRotateVector,
  quatUnrotateVector,
  type Quat,
} from '../../../math/quat';
import {
  quatBetweenNormals,
  quatSlerp,
  type Transform,
} from '../../../math/transform';
import {
  add,
  cross,
  dot,
  safeNormal,
  scale,
  size,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../../math/vec';
import type { Body } from './body';
import type { Posture, WheelInput } from './posture';
import type { Support } from './support';
import type { Wheel, WheelPose } from './wheel';
import {
  across,
  approach,
  axisX,
  axisZ,
  clamp,
  clamp01,
  DEG,
  place,
  softLimit,
  TINY,
  turned,
} from './wheel_math';

/** `0x1453accb0`: the two wheels at most `max` from their rests, still as
 * far apart as at rest: the line between them turns, then moves. */
export function keepPair(
  [left, right]: readonly [Vec3, Vec3],
  [leftRest, rightRest]: readonly [Vec3, Vec3],
  max: number,
  soft: number | null
): [Vec3, Vec3] {
  const span = sub(rightRest, leftRest);
  const track = size(span);
  if (track <= TINY) return [leftRest, rightRest];
  const limit = (x: number, most: number) =>
    soft === null ? Math.min(x, most) : softLimit(x, most, soft);
  const rest = scale(span, 1 / track);
  const half = track / 2;
  let line = safeNormal(add(across(sub(right, left), rest), span));
  const swing = size(sub(line, rest)) * half;
  const allowed = limit(swing, max);
  if (allowed + TINY < swing) {
    const angle = Math.acos(clamp(dot(line, rest), -1, 1));
    const share =
      angle <= TINY
        ? 0
        : clamp01((2 * Math.asin(clamp01(allowed / track))) / angle);
    const turn = quatSlerp(
      IDENTITY_QUAT,
      quatBetweenNormals(rest, line),
      share
    );
    line = safeNormal(quatRotateVector(quatNormalize(turn), rest));
  }
  const middleRest = scale(add(leftRest, rightRest), 0.5);
  let moved = sub(scale(add(left, right), 0.5), middleRest);
  const way = size(moved);
  if (way > TINY) {
    const n = scale(moved, 1 / way);
    const swung = scale(sub(line, rest), half);
    const along = Math.abs(dot(n, swung));
    const room = Math.max(
      Math.sqrt(Math.max(max * max - dot(swung, swung), 0) + along * along) -
        along,
      0
    );
    moved = scale(n, limit(way, room));
  }
  const middle = add(middleRest, moved);
  return [sub(middle, scale(line, half)), add(middle, scale(line, half))];
}

/** `0x145376830`: part of `x`, past a dead zone, up to a limit. */
function yielded(
  x: number,
  share: number,
  dead: number,
  limit: number,
  soft: number
): number {
  const past = Math.max(Math.abs(x) - Math.max(dead, 0), 0) * clamp01(share);
  return Math.sign(x) * softLimit(past, Math.max(limit, 0), soft);
}

/** The signed angle from `a` to `b` about `axis`, degrees, less a dead zone
 * and no more than `most` (`0x145388790`). */
function angleAbout(
  a: Vec3,
  b: Vec3,
  axis: Vec3,
  dead: number,
  most: number
): number {
  const from = safeNormal(across(a, axis));
  const to = safeNormal(across(b, axis));
  if (size(from) === 0 || size(to) === 0) return 0;
  const angle = Math.atan2(dot(cross(from, to), axis), dot(from, to)) / DEG;
  return Math.sign(angle) * clamp(Math.abs(angle) - Math.max(dead, 0), 0, most);
}

export class WheelLimits {
  /** The chassis's way to the wheels, before its dead zone (`+0x17d0`). */
  private pull: Vec3 = ZERO;
  /** How far one wheel lifts more than the other, degrees (`+0x258c`). */
  private leaning = 0;

  constructor(
    private readonly p: Posture,
    private readonly body: Body,
    private readonly support: Support,
    private readonly wheels: { left: Wheel; right: Wheel }
  ) {}

  reset(): void {
    this.pull = ZERO;
    this.leaning = 0;
  }

  /** `0x1453b7390`: the chassis rolls and moves with its wheels. */
  giveWay(dt: number): void {
    const { p, body, wheels } = this;
    const v = p.settings.values;
    const { left, right } = wheels;
    const frame = this.support.rotation;
    const axis = axisX(frame);
    const carried = body.carried();
    const at = (wheel: Wheel, q: Quat) =>
      add(quatRotateVector(q, body.fromChassis(wheel)), carried.Translation);
    const most = v.ChassisAxleAlignmentMaxCorrectionDegrees;
    let roll = angleAbout(
      sub(at(right, carried.Rotation), at(left, carried.Rotation)),
      sub(right.pose.position, left.pose.position),
      axis,
      v.ChassisAxleAlignmentDeadZoneDegrees,
      most
    );
    if (this.support.plane?.both)
      roll = clamp(
        roll -
          clamp(right.load - left.load, -1, 1) *
            v.DriveLoadChassisRollDegrees *
            clamp01(p.surface),
        -most,
        most
      );
    p.driveRoll = approach(
      p.driveRoll,
      roll,
      v.ChassisAxleAlignmentInterpSpeed,
      dt
    );
    const rolled = turned(carried.Rotation, axis, p.driveRoll);
    const off = scale(
      add(
        sub(left.pose.position, at(left, rolled)),
        sub(right.pose.position, at(right, rolled))
      ),
      0.5
    );
    const keep = Math.exp(-v.ChassisWheelFollowStiffnessDamping[0] * dt);
    this.pull = add(off, scale(sub(this.pull, off), keep));
    const local = quatUnrotateVector(frame, this.pull);
    const along = (
      share: readonly number[],
      up: readonly number[],
      down: readonly number[]
    ): Vec3 => {
      const part = (x: number, i: number) =>
        yielded(
          x,
          share[i],
          v.ChassisWheelFollowDeadZone[i],
          x >= 0 ? up[i] : down[i],
          v.ChassisWheelFollowSoftZoneFraction
        );
      return quatRotateVector(
        frame,
        vec(part(local.x, 0), part(local.y, 1), part(local.z, 2))
      );
    };
    body.pelvisPull = along(
      v.PelvisWheelFollowAlpha,
      v.PelvisWheelFollowMaxDistance,
      v.PelvisWheelFollowMaxDistance
    );
    body.chassisPull = along(
      v.ChassisWheelFollowAlpha,
      v.ChassisWheelFollowPositiveMaxDistance,
      v.ChassisWheelFollowNegativeMaxDistance
    );
  }

  /** `0x145383f60`: both near their rests under `chassis`. */
  hold(chassis: Transform, bendOff: boolean): void {
    const { left, right } = this.wheels;
    const v = this.p.settings.values;
    const [l, r] = keepPair(
      [left.pose.position, right.pose.position],
      [
        place(chassis, this.body.fromChassis(left)),
        place(chassis, this.body.fromChassis(right)),
      ],
      v.WheelMaxDistanceFromChassis,
      bendOff ? v.WheelDistanceConstraintSoftZoneFraction : null
    );
    left.pose = { ...left.pose, position: l };
    right.pose = { ...right.pose, position: r };
  }

  /** `0x1453cdc90`: a wheel asked further than its arm reaches swings off
   * the ground; `asked` is where each was wanted (left, right). */
  overload(
    input: WheelInput,
    chassis: Transform,
    asked: readonly [Vec3, Vec3],
    locked: boolean
  ): void {
    const { p, wheels } = this;
    const v = p.settings.values;
    const { left, right } = wheels;
    const most = clamp(v.WheelOverloadLiftMaxAngleDegrees, 0, 45);
    const on =
      !locked &&
      !!this.support.plane?.both &&
      v.WheelOverloadLiftCompliance > TINY;
    const demand = (wheel: Wheel, at: Vec3) =>
      on && wheel.ground ? this.demand(wheel, chassis, at) : 0;
    const wanted = [demand(left, asked[0]), demand(right, asked[1])];
    let [l, r] = wanted.map(
      (d) => clamp01(d / v.WheelMaxDistanceFromChassis) * most
    );
    if (l > TINY && r > TINY) {
      // Only one: the inner one of the turn, or the one asked for more.
      let side = p.carving > 0.001 ? p.carveSide : p.yawRate;
      if (p.carving <= 0.001 && Math.abs(side) <= 0.25) side = 0;
      if (side > 0 || (side === 0 && l >= r)) r = 0;
      else l = 0;
    }
    const target = l - r;
    this.leaning = approach(
      this.leaning,
      target,
      Math.max(v.ChassisWheelFollowStiffnessDamping[0], 1),
      input.dt
    );
    if (Math.abs(target) <= TINY && Math.abs(this.leaning) <= 0.1)
      this.leaning = 0;
    left.lift = Math.max(this.leaning, 0);
    right.lift = Math.max(-this.leaning, 0);
    this.swing(input, chassis, left, wanted[0], most);
    this.swing(input, chassis, right, wanted[1], most);
  }

  /** `0x14537ebe0`: cm past the arm's reach. */
  private demand(wheel: Wheel, chassis: Transform, asked: Vec3): number {
    const v = this.p.settings.values;
    const max = v.WheelMaxDistanceFromChassis;
    const past = Math.max(
      size(sub(chassis.Translation, asked)) - wheel.reach,
      0
    );
    return softLimit(
      Math.max(past - max / v.WheelOverloadLiftCompliance, 0),
      max,
      v.WheelDistanceConstraintSoftZoneFraction
    );
  }

  /** `0x145381a30`: the wheel swings up about the chassis. */
  private swing(
    { mesh }: WheelInput,
    chassis: Transform,
    wheel: Wheel,
    demand: number,
    most: number
  ): void {
    const v = this.p.settings.values;
    wheel.liftShift = ZERO;
    wheel.lifted = 0;
    if (wheel.lift <= TINY) return;
    const arm = sub(wheel.pose.position, chassis.Translation);
    const length = size(arm);
    if (length <= TINY) return;
    const give = Math.min(
      clamp01(wheel.lift / most) * v.WheelMaxDistanceFromChassis,
      demand
    );
    const shorter = scale(arm, Math.max(length - give, TINY) / length);
    const up = wheel.ground
      ? safeNormal(quatUnrotateVector(mesh.Rotation, wheel.ground.normal))
      : axisZ(this.support.rotation);
    const axis = safeNormal(cross(shorter, up));
    if (size(axis) === 0) return;
    const free = Math.acos(clamp(dot(safeNormal(shorter), up), -1, 1)) / DEG;
    wheel.lifted = Math.min(wheel.lift, free);
    const rotation = turned(wheel.pose.rotation, axis, wheel.lifted);
    const turn = turned(IDENTITY_QUAT, axis, wheel.lifted);
    wheel.liftShift = sub(quatRotateVector(turn, shorter), arm);
    wheel.pose = {
      rotation,
      position: add(wheel.pose.position, wheel.liftShift),
    };
  }

  /** `0x145383ac0`: after the pair is held again, only as much of the lift
   * stays as the place shows. */
  keepLift(wheel: Wheel, before: WheelPose, after: WheelPose): void {
    const wanted = sub(after.position, before.position);
    const shift = sub(wheel.pose.position, before.position);
    wheel.liftShift = shift;
    const length = dot(wanted, wanted);
    const share =
      length <= TINY * TINY ? 0 : clamp01(dot(shift, wanted) / length);
    wheel.lifted *= share;
    wheel.pose = {
      ...wheel.pose,
      rotation: quatNormalize(
        quatSlerp(before.rotation, after.rotation, share)
      ),
    };
  }

  /** `0x14538a7f0`: both wheels move along the capsule's side until their
   * middle is `arc` off its place at rest. */
  shiftBy(input: WheelInput, arc: number): void {
    const { left, right } = this.wheels;
    const { mesh, capsule } = input;
    const aside = (p: Vec3) =>
      quatUnrotateVector(
        capsule.Rotation,
        sub(place(mesh, p), capsule.Translation)
      ).y;
    const middle = (a: Vec3, b: Vec3) => scale(add(a, b), 0.5);
    const rest = aside(middle(this.body.track(left), this.body.track(right)));
    const now = aside(middle(left.pose.position, right.pose.position));
    const shift = quatUnrotateVector(
      mesh.Rotation,
      quatRotateVector(capsule.Rotation, vec(0, rest + arc - now, 0))
    );
    for (const wheel of [left, right])
      wheel.pose = {
        ...wheel.pose,
        position: add(wheel.pose.position, shift),
      };
  }
}
