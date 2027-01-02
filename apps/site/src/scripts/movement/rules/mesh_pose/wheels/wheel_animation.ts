/**
 * The monowheel's native animation (`USMonowheelChassisAnimInstance`, slot
 * 102 `0x14539fd30` and the suspension `0x1453cefc0`), in the game's order,
 * to the Control Rig's input (slot 142 `0x1453a7710`). Display only.
 *
 * Not here, since nothing of it is drawn: the tyre trails, dust and skids
 * (`0x1453ba4f0`, `0x1453bdf90`), the torso's aim (`0x1453c96a0`'s second
 * half) and the rebase after a teleport (`0x14538e970`; a respawn resets).
 */
import type { CollisionWorld } from '../../../collision/world';
import type { WheelAnimSettings } from '../../../data/wheel_anim';
import {
  IDENTITY_QUAT,
  quatInverse,
  quatMul,
  quatNormalize,
  quatRotateVector,
  quatRotator,
  quatUnrotateVector,
  type Quat,
  type QuatIn,
} from '../../../math/quat';
import { rotatorQuaternion } from '../../../math/rotator_quat';
import {
  newQuaternionSpringState,
  quaternionSpringInterp,
} from '../../../math/spring';
import { lerpTransform, quatSlerp, transform } from '../../../math/transform';
import {
  add,
  dot,
  scale,
  size,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../../math/vec';
import { Body, type WheelRests } from './body';
import { GroundHeight, Heave } from './heave';
import { WheelLimits } from './limits';
import { PelvisSpring } from './pelvis_spring';
import { Posture, type WheelInput } from './posture';
import {
  BrakeCarve,
  DriveLoad,
  TurnArc,
  TurnEntry,
  TurnInPlace,
} from './steering';
import { Support } from './support';
import { Wheel, type WheelPose } from './wheel';
import type { WheelAnimProperties } from './wheel_properties';
import {
  approach,
  axisY,
  axisZ,
  clamp,
  clamp01,
  DEG,
  place,
  smooth,
  softClamp,
  steps,
  SUB_STEP,
  TINY,
} from './wheel_math';
import { Wings } from './wings';

const UP = vec(0, 0, 1);

/** Standing still, the wheels hold their places (`+0x2590`). */
interface Held {
  right: WheelPose & { spin: number };
  left: WheelPose & { spin: number };
}

export interface WheelAnimationSetup {
  settings: WheelAnimSettings;
  rests: WheelRests;
  collision: CollisionWorld;
  walkableFloorZ: () => number;
  random?: () => number;
}

export class WheelAnimation {
  readonly posture: Posture;
  readonly left: Wheel;
  readonly right: Wheel;
  readonly support: Support;
  readonly body: Body;
  readonly pelvisSpring: PelvisSpring;
  private readonly limits: WheelLimits;
  private readonly heave: Heave;
  readonly height: GroundHeight;
  private readonly wings: Wings;
  private readonly turn: TurnInPlace;
  private readonly arc: TurnArc;
  private readonly carve: BrakeCarve;
  private readonly entry: TurnEntry;
  private readonly drive: DriveLoad;

  private held: Held | null = null;
  /** The last places it held, while it lets go of them (`+0x2594`). */
  private leaving: { from: Held; share: number } | null = null;
  private torso: Quat;
  private torsoSpring = newQuaternionSpringState();
  private last: { mesh: QuatIn; velocity: Vec3; walking: boolean } | null =
    null;

  constructor(private readonly setup: WheelAnimationSetup) {
    const { settings, rests } = setup;
    const p = new Posture(settings);
    this.posture = p;
    const chassis = rests.chassis.Translation;
    this.left = new Wheel(rests.left, chassis, settings.values);
    this.right = new Wheel(rests.right, chassis, settings.values);
    const wheels = { left: this.left, right: this.right };
    this.support = new Support(p, wheels, rests.pelvis.Translation, chassis);
    this.pelvisSpring = new PelvisSpring(p);
    this.body = new Body(p, this.pelvisSpring, this.support, rests, wheels);
    this.limits = new WheelLimits(p, this.body, this.support, wheels);
    this.heave = new Heave(p);
    this.height = new GroundHeight(p);
    this.wings = new Wings(p);
    this.turn = new TurnInPlace(p);
    this.arc = new TurnArc(p);
    this.carve = new BrakeCarve(p, setup.random ?? Math.random);
    this.entry = new TurnEntry(p);
    this.drive = new DriveLoad(p);
    this.torso = rests.torso.Rotation;
  }

  /** In the air, on the spot, or rolling (for the details list). */
  get mode(): string {
    if (this.held) return 'held';
    return this.support.plane ? 'roll' : 'air';
  }

  /** `0x1453a9330`: everything from the reference pose. */
  reset(): void {
    const p = this.posture;
    Object.assign(p, new Posture(p.settings));
    for (const part of [
      this.left,
      this.right,
      this.support,
      this.pelvisSpring,
      this.body,
      this.limits,
      this.heave,
      this.height,
      this.wings,
      this.turn,
      this.arc,
      this.carve,
      this.entry,
      this.drive,
    ])
      part.reset();
    this.held = null;
    this.leaving = null;
    this.torso = this.setup.rests.torso.Rotation;
    this.torsoSpring = newQuaternionSpringState();
    this.last = null;
  }

  update(frame: WheelInput): WheelAnimProperties {
    const v = this.posture.settings.values;
    let input = frame;
    // After a hitch it starts afresh.
    if (frame.dt > v.TransientIntegrationResetDeltaSeconds) {
      this.reset();
      input = { ...frame, dt: SUB_STEP };
    }
    if (input.dt > TINY) {
      const landed = this.landing(input);
      const p = this.posture;
      p.speedRatio = approach(
        p.speedRatio,
        clamp01(size(input.velocity) / Math.max(input.maxSpeed, TINY)),
        4,
        input.dt
      );
      this.pelvisSpring.update(input);
      this.drive.update(input);
      this.suspend(input, landed);
      const pelvis = this.body.pelvisRotation();
      this.wings.update(pelvis, input.jets, input.dt);
      this.turnTorso(pelvis, input.dt);
      this.last = {
        mesh: input.mesh.Rotation,
        velocity: input.velocity,
        walking: input.walking,
      };
    }
    return this.output(input);
  }

  /** The velocity it landed with this frame (`+0x2940`): the faster down of
   * this frame's and the last's. */
  private landing({ walking, velocity }: WheelInput): Vec3 | null {
    if (!walking || !this.last || this.last.walking) return null;
    const before = this.last.velocity;
    return dot(velocity, UP) < dot(before, UP) ? velocity : before;
  }

  /** `0x1453cefc0`. */
  private suspend(input: WheelInput, landed: Vec3 | null): void {
    const { posture: p, left, right, support, body, limits } = this;
    const v = p.settings.values;
    const { dt, mesh, walking } = input;
    const both = [right, left] as const;
    const spin = this.turning(input);
    p.yawRate = dot(spin, UP) / DEG;
    this.turn.update(input, p.yawRate, !this.last);
    const speed = size(input.velocity);
    const idle =
      walking && speed <= v.WheelIdleLockSpeedThreshold * (this.held ? 2 : 1);
    const turning = Math.max(
      Math.abs(p.turn) * p.grounded,
      Math.abs(p.turnTarget)
    );
    const still = idle || turning > 0.001;
    const slow = walking && speed <= Math.max(v.BrakeCarveSpeedRange[0], 0);
    const lock =
      idle &&
      Math.abs(p.turnTarget) <= 0.001 &&
      Math.abs(p.turn) <= 0.001 &&
      p.flight <= 0.001;
    if (this.held && !lock) {
      right.restartSpring(this.held.right.position);
      left.restartSpring(this.held.left.position);
      this.leaving = { from: this.held, share: 0 };
      this.held = null;
    }
    p.arcLimit = this.arcLimit(input);
    this.arc.update(input, dot(spin, UP), still);
    const standing = support.standing;
    this.carve.update(
      input,
      standing,
      this.pelvisSpring.acceleration,
      still || slow
    );
    for (const wheel of both)
      wheel.trace(input, this.setup.collision, this.setup.walkableFloorZ());
    p.surface = approach(
      p.surface,
      walking ? clamp01(p.speedRatio) : 0,
      v.WheelSurfaceRollingBlendSpeed,
      dt
    );
    support.find(
      input,
      add(this.setup.rests.pelvis.Translation, this.pelvisSpring.offset)
    );
    this.entry.update(input, support.standing, still);
    this.height.follow(input, support.standing);
    this.heave.update(
      input,
      support.plane && {
        point: support.plane.point,
        wheels: `${!!left.ground}${!!right.ground}`,
      },
      landed
    );
    support.settle(input);
    body.speed = walking ? speed : null;

    // The wheels, sprung under the chassis as the pelvis carries it.
    const carried = body.carried();
    const steering = this.arc.steering;
    const steered = (wheel: Wheel, base: Quat) =>
      body.steered(base, body.yaw(wheel, steering));
    for (const wheel of both)
      wheel.align(
        input,
        steered(wheel, carried.Rotation),
        body.camber(wheel),
        still
      );
    for (const wheel of both) {
      const rotation = steered(wheel, carried.Rotation);
      const roll = body.camber(wheel);
      const rest = sub(
        add(body.track(wheel), vec(0, p.arc, 0)),
        this.setup.rests.chassis.Translation
      );
      let target = wheel.standing(mesh, rotation, roll);
      if (!target) {
        target = place(carried, rest);
        if (!support.plane)
          target = add(
            target,
            scale(axisZ(carried.Rotation), -v.WheelAirborneDroopDistance)
          );
      }
      wheel.follow(target, dt);
      wheel.face(rotation, roll);
    }
    if (this.held) this.hold(this.held);
    else if (p.arcLimit > TINY || Math.abs(p.arc) > 1e-8)
      limits.shiftBy(input, p.arc);
    this.letGo(dt);

    const asked = [left.pose.position, right.pose.position] as const;
    limits.giveWay(dt);
    const chassis = body.chassis();
    for (const wheel of both)
      wheel.face(steered(wheel, chassis.Rotation), body.camber(wheel));
    limits.hold(chassis, true);
    if (this.held) this.hold(this.held);
    const before = { left: left.pose, right: right.pose };
    limits.overload(input, chassis, asked, lock);
    const after = { left: left.pose, right: right.pose };
    if (!this.held && (left.lifted > 0 || right.lifted > 0)) {
      limits.hold(chassis, false);
      limits.keepLift(left, before.left, after.left);
      limits.keepLift(right, before.right, after.right);
    }
    this.pushOuter();
    this.height.apply(input, both, (wheel) =>
      wheel.ground
        ? wheel.extent(
            quatUnrotateVector(mesh.Rotation, wheel.ground.normal),
            steered(wheel, chassis.Rotation),
            body.camber(wheel)
          )
        : 0
    );
    const holding = lock && !!this.held;
    for (const wheel of both)
      wheel.roll(
        input,
        this.height.shifts.wheels,
        steered(wheel, chassis.Rotation),
        body.camber(wheel),
        holding
      );
    if (lock && !this.held && this.settled()) this.take();
  }

  /** `0x145387ff0`: the mesh's turn since the last frame, rad/s, world. */
  private turning({ mesh, dt }: WheelInput): Vec3 {
    if (!this.last) return ZERO;
    let q = quatNormalize(quatMul(mesh.Rotation, quatInverse(this.last.mesh)));
    if (q[3] < 0) q = [-q[0], -q[1], -q[2], -q[3]];
    const axis = vec(q[0], q[1], q[2]);
    const sine = size(axis);
    if (sine <= 1e-8) return ZERO;
    return scale(axis, (2 * Math.acos(clamp(q[3], -1, 1))) / sine / dt);
  }

  /** `0x145395e10`: the wheels swing out as far as the capsule is wide. */
  private arcLimit({ capsuleRadius }: WheelInput): number {
    const v = this.posture.settings.values;
    const { left, right, body } = this;
    const l = body.track(left).y;
    const r = body.track(right).y;
    const middle = (l + r) / 2;
    const steer = Math.min(v.TurnArcMaxSteeringAngleDegrees * 1.5, 45) * DEG;
    const reach = (wheel: Wheel, y: number) =>
      Math.abs(y - middle) +
      wheel.halfWidth * Math.cos(steer) +
      wheel.rollingRadius * Math.sin(steer);
    return clamp(
      capsuleRadius +
        v.TurnArcOuterTyreOvershoot -
        Math.max(reach(left, l), reach(right, r)),
      0,
      v.TurnArcMaxCenterOffset
    );
  }

  /** In a curve, the outer wheel moves further out along its axle. */
  private pushOuter(): void {
    const { arc, arcLimit, settings } = this.posture;
    if (arcLimit <= TINY) return;
    const way =
      settings.values.TurnArcOuterWheelLocalYOffset *
      smooth(Math.abs(arc), 0, arcLimit);
    if (way <= TINY) return;
    const wheel = this.left.side * Math.sign(arc) <= 0 ? this.right : this.left;
    wheel.pose = {
      ...wheel.pose,
      position: add(
        wheel.pose.position,
        scale(axisY(wheel.pose.rotation), wheel.side * way)
      ),
    };
  }

  /** Quiet enough to hold the wheels where they are. */
  private settled(): boolean {
    const { posture: p, left, right } = this;
    return (
      [left, right].every(
        (w) => Math.abs(w.lift) <= 0.1 && Math.abs(w.travelYaw) <= 0.001
      ) &&
      Math.abs(this.arc.steering) <= 0.001 &&
      p.carve <= 0.001 &&
      Math.abs(p.entry) <= 0.001
    );
  }

  private take(): void {
    const { left, right } = this;
    this.held = {
      left: { ...left.pose, spin: left.spin },
      right: { ...right.pose, spin: right.spin },
    };
    this.leaving = null;
  }

  private hold({ left, right }: Held): void {
    for (const [wheel, at] of [
      [this.left, left],
      [this.right, right],
    ] as const) {
      wheel.pose = { rotation: at.rotation, position: at.position };
      wheel.spin = at.spin;
      wheel.spinSpeed = 0;
    }
  }

  /** `0x1453810d0`: from the held places to the springs'. */
  private letGo(dt: number): void {
    if (this.held || !this.leaving) return;
    const { from } = this.leaving;
    const share = 1 - Math.exp(-10 * dt) * (1 - this.leaving.share);
    this.leaving = share >= 0.9999 ? null : { from, share };
    if (!this.leaving) return;
    for (const [wheel, at] of [
      [this.left, from.left],
      [this.right, from.right],
    ] as const) {
      const mixed = lerpTransform(
        transform(at.rotation, at.position),
        transform(wheel.pose.rotation, wheel.pose.position),
        share
      );
      wheel.pose = {
        rotation: quatNormalize(mixed.Rotation),
        position: mixed.Translation,
      };
    }
  }

  /** `0x1453c96a0`, without the aim: the torso takes part of the pelvis's
   * turn. */
  private turnTorso(pelvis: Quat, dt: number): void {
    const v = this.posture.settings.values;
    const target = quatNormalize(
      quatMul(
        quatSlerp(
          IDENTITY_QUAT,
          pelvis,
          clamp01(v.TorsoRotationFromChassisInfluence)
        ),
        this.setup.rests.torso.Rotation
      )
    );
    const [stiffness, damping] = v.TorsoRotationStiffnessDamping;
    steps(dt, (h) => {
      this.torso = quaternionSpringInterp(
        this.torso,
        target,
        this.torsoSpring,
        stiffness,
        damping,
        h,
        1,
        0
      );
    });
  }

  /** `0x1453a7710`. */
  private output(input: WheelInput): WheelAnimProperties {
    const { posture: p, body, left, right, height, wings } = this;
    const v = p.settings.values;
    const { rests } = this.setup;
    const { shifts } = height;
    const pelvis = body.pelvis();
    const chassis = body.chassis();
    const pelvisAt = add(pelvis.Translation, shifts.body);
    const chassisAt = add(chassis.Translation, shifts.chassis);
    const inPelvis = (at: Vec3) =>
      quatUnrotateVector(
        rests.pelvis.Rotation,
        sub(at, rests.pelvis.Translation)
      );
    // The pelvis goes part of the way with the chassis's suspension.
    const travel = softClamp(
      clamp01(v.TorsoSuspensionTransferAlpha) *
        (quatUnrotateVector(pelvis.Rotation, sub(chassisAt, pelvisAt)).z -
          inPelvis(rests.chassis.Translation).z),
      v.TorsoSuspensionTransferMaxDistance,
      0.5
    );
    const torso = sub(
      inPelvis(rests.torso.Translation),
      vec(0, 0, v.BodyHeaveTravel[2] * body.heave)
    );
    const turn = (pitch: number, roll: number) =>
      transform(rotatorQuaternion(pitch, 0, roll), ZERO);
    const wheel = (w: Wheel) =>
      transform(w.pose.rotation, add(w.pose.position, shifts.wheels));
    return {
      PelvisOffset: transform(
        pelvis.Rotation,
        add(pelvisAt, quatRotateVector(pelvis.Rotation, vec(0, 0, travel)))
      ),
      ChassisOffset: transform(chassis.Rotation, chassisAt),
      WheelRight: wheel(right),
      WheelLeft: wheel(left),
      TyreRight: turn(right.spin, 0),
      TyreLeft: turn(left.spin, 0),
      TorsoOffset: transform(
        this.torso,
        add(quatRotateVector(pelvis.Rotation, torso), pelvisAt)
      ),
      WingLeftOffset: turn(0, wings.left[0]),
      Wing1LeftOffset: turn(0, -wings.left[1]),
      Wing2LeftOffset: turn(0, -wings.left[2]),
      WingRightOffset: turn(0, -wings.right[0]),
      Wing1RightOffset: turn(0, wings.right[1]),
      Wing2RightOffset: turn(0, wings.right[2]),
      TowerRotation: quatRotator(this.torso),
      Spread: input.jets ? 1 : 0,
    };
  }
}
