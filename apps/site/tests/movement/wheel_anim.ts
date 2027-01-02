/**
 * The monowheel's drawn mesh and its wheels (rules/mesh_pose/wheels/,
 * wheel_response.ts; findings/mw-4-wheel-anim-2027-01-01.md): each rule read
 * in the code, and Helios driven. The Control Rig itself is checked against
 * UE in leg_rig.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  emptyColliderSet,
  type HullCollider,
} from '../../src/scripts/movement/collision/exact/colliders';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import type { InputState } from '../../src/scripts/movement/input/input_state';
import { wheelAnimSettings } from '../../src/scripts/movement/data/wheel_anim';
import {
  quatRotateVector,
  quatRotator,
  type Quat,
} from '../../src/scripts/movement/math/quat';
import { rotatorQuaternion } from '../../src/scripts/movement/math/rotator_quat';
import { transform } from '../../src/scripts/movement/math/transform';
import {
  add,
  dot,
  scale,
  size,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../src/scripts/movement/math/vec';
import { keepPair } from '../../src/scripts/movement/rules/mesh_pose/wheels/limits';
import type { WheelInput } from '../../src/scripts/movement/rules/mesh_pose/wheels/posture';
import { WheelAnimation } from '../../src/scripts/movement/rules/mesh_pose/wheels/wheel_animation';
import {
  accelerationTilt,
  shiftTilt,
  WheelMeshPose,
} from '../../src/scripts/movement/rules/mesh_pose/wheel_response';
import { driveSession } from './support/drive_session';
import { DT, seeded } from './support/leg_drive';
import { legRig, onePerRig } from './support/rig_frames';
import { FLOOR, box, ramp, readTable, restingZ } from './support/rules_fixture';
import { driveWheels, HELIOS, wheelsOn } from './support/wheel_drive';

const tables = {
  characterModules: readTable('CharacterModule'),
  chassisAnimations: readTable('ChassisAnimation'),
};
const SETTINGS = wheelAnimSettings(HELIOS, tables)!;
const RADIUS = 225;
const RIG = legRig(onePerRig().find((c) => c.chassisId === HELIOS)!);
const rest = (name: string) => RIG.restBone(name)!;
const worldOf = (...hulls: HullCollider[]) =>
  new ExactCollisionWorld({ ...emptyColliderSet(), hulls });
const yawed = (yaw: number, pitch = 0, roll = 0): Quat =>
  rotatorQuaternion(pitch, yaw, roll);

/** The animation alone, on `world`, and a robot moved by hand over it. */
class Bench {
  readonly animation: WheelAnimation;
  at: Vec3 = ZERO;
  yaw = 0;
  velocity: Vec3 = ZERO;
  /** Degrees/s. */
  turning = 0;
  tilt = { pitch: 0, roll: 0 };
  input: Partial<WheelInput> = {};

  constructor(world = worldOf(FLOOR), random = seeded()) {
    this.animation = new WheelAnimation({
      settings: SETTINGS,
      rests: {
        pelvis: rest('Pelvis'),
        chassis: rest('Chassis'),
        torso: rest('Torso'),
        left: rest('Wheel_L'),
        right: rest('Wheel_R'),
      },
      collision: world,
      walkableFloorZ: () => Math.cos((50 * Math.PI) / 180),
      random,
    });
  }

  get posture() {
    return this.animation.posture;
  }

  run(seconds: number, each?: () => void, dt = DT) {
    let out;
    for (let i = 0; i < Math.max(1, Math.round(seconds / dt)); i++) {
      this.at = add(this.at, scale(this.velocity, dt));
      this.yaw += this.turning * dt;
      const level = yawed(this.yaw);
      out = this.animation.update({
        dt,
        mesh: transform(
          yawed(this.yaw, this.tilt.pitch, this.tilt.roll),
          this.at
        ),
        capsule: transform(level, this.at),
        capsuleRadius: 600,
        velocity: this.velocity,
        acceleration: ZERO,
        moveInput: ZERO,
        walking: true,
        maxSpeed: 2500,
        maxAcceleration: 3000,
        maxBrakingDeceleration: 2000,
        sway: ZERO,
        jets: false,
        ...this.input,
      });
      each?.();
    }
    return out!;
  }
}

/** A bench that rolls straight on, settled. */
function rolling(speed: number, seconds = 3): Bench {
  const bench = new Bench();
  bench.velocity = vec(speed, 0, 0);
  bench.run(seconds);
  return bench;
}

const values = SETTINGS.values;
const wheelsOf = ({ animation: { left, right } }: Bench) =>
  [left, right] as const;

describe('the settings', () => {
  it("has Helios's, and the constructor's where the Blueprint sets none", () => {
    expect(SETTINGS.animClass).toBe('ABP_Helios_Chassis_C');
    expect(SETTINGS.rigId).toBe('CR_Helios_Chassis');
    expect(values.WheelRadiusOverride).toBe(RADIUS);
    expect(values.BrakeCarveSpeedRange).toEqual([50, 2500]);
    expect(values.TurnArcResponseDistance).toBe(250);
    expect(values.BrakeCarveDecelerationRatioRange).toEqual([0.1, 0.8]);
    expect(SETTINGS.pelvis.stiffness).toEqual([9, 9, 14.5]);
    expect(SETTINGS.response.burstTilt).toBe(30);
  });

  it('is null for a legged chassis, and fails loudly on a gap or on what is not ported', () => {
    expect(wheelAnimSettings('BP_Module_Loki_Chassis.0', tables)).toBeNull();
    const id = 'ABP_Helios_Chassis.1';
    const raw = tables.chassisAnimations[id] as Record<string, unknown>;
    const withChange = (change: object) => () =>
      wheelAnimSettings(HELIOS, {
        ...tables,
        chassisAnimations: { [id]: { ...raw, ...change } },
      });
    expect(withChange({})).not.toThrow();
    expect(withChange({ wheel_spring_stiffness: undefined })).toThrow(
      /wheel_spring_stiffness: missing/
    );
    expect(withChange({ turn_entry_lead_distance: 5 })).toThrow(/not ported/);
    expect(withChange({ keep_wheel_track_width_fixed: false })).toThrow(
      /fixed wheel track/
    );
  });
});

describe('on the ground', () => {
  it('stands on both wheels, as high as their radius, and then holds them', () => {
    const bench = new Bench();
    // Dropped in, as a robot spawns: the lean of the air has to fade first.
    bench.input = { walking: false };
    bench.run(0.5);
    bench.input = {};
    bench.run(0.5);
    expect(bench.animation.mode).toBe('roll');
    const out = bench.run(2.5);
    expect(bench.animation.mode).toBe('held');
    for (const t of [out.WheelLeft, out.WheelRight])
      expect(Math.abs(t.Translation.z - RADIUS)).toBeLessThan(6);
    for (const wheel of wheelsOf(bench)) expect(wheel.load).toBeCloseTo(0.5, 1);
    const before = bench.animation.left.pose.position;
    bench.run(1);
    expect(bench.animation.left.pose.position).toEqual(before);
  });

  it('lets go of the held places smoothly (0x1453810d0)', () => {
    const bench = new Bench();
    bench.run(3);
    const { right, posture } = bench.animation;
    const before = right.pose.position;
    bench.velocity = vec(600, 0, 0);
    // The pair (but for the left wheel, the outer one, pushed further
    // out) wants 60 cm aside at once; its place is eased, while its
    // rotation is set anew after that (0x145383660).
    posture.arc = -60;
    bench.run(DT);
    expect(bench.animation.mode).toBe('roll');
    const moved = size(sub(right.pose.position, before));
    expect(moved).toBeGreaterThan(3);
    expect(moved).toBeLessThan(20);
  });

  it('rolls without slipping: the way over the radius (0x1453ce0a0)', () => {
    const bench = rolling(1500);
    for (const wheel of wheelsOf(bench))
      expect(wheel.spinSpeed).toBeCloseTo(
        (-1500 / RADIUS) * (180 / Math.PI),
        0
      );
  });

  it('spins on in the air, slower and slower', () => {
    const bench = rolling(1500);
    const { left } = bench.animation;
    const speed = left.spinSpeed;
    bench.input = { walking: false };
    bench.run(0.5);
    expect(left.spinSpeed / speed).toBeCloseTo(Math.exp(-1.5), 1);
  });

  it('rides over a gap shorter than 0.05 s only (0x1453c57d0)', () => {
    const grounded = (gap: number) => {
      const bench = new Bench(
        worldOf(
          box([-20000, -5000, -500], [0, 5000, 0]),
          box([gap, -5000, -500], [20000, 5000, 0])
        )
      );
      bench.velocity = vec(1500, 0, 0);
      bench.at = vec(-3000, 0, 0);
      let held = true;
      bench.run(3.5, () => {
        held &&= !!bench.animation.left.ground;
      });
      return held;
    };
    expect(grounded(60)).toBe(true);
    expect(grounded(400)).toBe(false);
  });

  it('stands on a steep floor no more: past the walkable angle', () => {
    const t = Math.tan((60 * Math.PI) / 180) * 5000;
    const bench = new Bench(
      worldOf(ramp(-5000, 5000, -5000, 5000, -t, t, -t - 100))
    );
    bench.run(0.2);
    expect(bench.animation.left.ground).toBeNull();
  });

  it('puts all the weight on the one wheel that stands (0x1453c6280)', () => {
    const bench = new Bench(worldOf(box([-5000, 0, -500], [5000, 5000, 0])));
    bench.run(0.5);
    const { left, right } = bench.animation;
    expect([left.load, right.load]).toEqual([0, 1]);
  });

  it('draws the wheels 15 cm nearer together at speed (0x145396d00)', () => {
    const { body, left } = rolling(2500, 5).animation;
    expect(body.track(left).y - rest('Wheel_L').Translation.y).toBeCloseTo(
      15,
      0
    );
  });

  it('sinks the tyres by 8 % of their radius at most (0x145377490)', () => {
    const bench = rolling(2500, 2);
    let deepest = 0;
    // The floor comes up under it faster than it follows.
    bench.velocity = vec(2500, 0, 900);
    bench.run(0.25, () => {
      deepest = Math.min(deepest, bench.animation.height.gap);
    });
    expect(deepest).toBeLessThan(-5);
    expect(deepest).toBeGreaterThan(-0.08 * RADIUS - 12);
  });
});

describe('its support on slopes', () => {
  const onSlope = (degrees: number, yaw: number) => {
    const t = Math.tan((degrees * Math.PI) / 180) * 20000;
    const bench = new Bench(
      worldOf(ramp(-20000, 20000, -20000, 20000, -t, t, -t - 100))
    );
    const way = quatRotateVector(yawed(yaw), vec(1, 0, 0));
    bench.yaw = yaw;
    bench.velocity = vec(
      way.x * 2000,
      way.y * 2000,
      way.x * 2000 * Math.tan((degrees * Math.PI) / 180)
    );
    bench.run(3);
    return quatRotator(bench.animation.support.rotation);
  };

  it('pitches and rolls with the floor (0x145380ba0)', () => {
    expect(onSlope(12, 0).pitch).toBeGreaterThan(8);
    expect(Math.abs(onSlope(12, 0).roll)).toBeLessThan(0.5);
    expect(Math.abs(onSlope(12, 90).roll)).toBeGreaterThan(8);
    expect(Math.abs(onSlope(12, 90).pitch)).toBeLessThan(0.5);
  });

  it('by no more than 22 and 28 degrees', () => {
    // (The spring swings a little over.)
    expect(onSlope(40, 0).pitch).toBeLessThan(22.5);
    expect(onSlope(40, 0).pitch).toBeGreaterThan(16);
    expect(Math.abs(onSlope(40, 90).roll)).toBeLessThan(28.5);
  });

  it('keeps the chassis within 40 cm of its place', () => {
    const bench = new Bench(
      worldOf(box([-9000, -9000, -600], [9000, 9000, 150]))
    );
    bench.run(2);
    const { support } = bench.animation;
    const home = sub(
      rest('Chassis').Translation,
      vec(0, 0, support.groundRest.z)
    );
    const off = size(sub(support.chassis, home));
    expect(off).toBeGreaterThan(25);
    expect(off).toBeLessThanOrEqual(40);
  });
});

describe('steering', () => {
  it('turning on the spot shows by the yaw rate, and not at speed (0x1453cbef0)', () => {
    const turn = (speed: number, rate: number) => {
      const bench = new Bench();
      bench.velocity = vec(speed, 0, 0);
      bench.turning = rate;
      bench.run(3);
      return bench.posture.turn;
    };
    expect(turn(0, 40)).toBeCloseTo(1, 1);
    expect(turn(0, -40)).toBeCloseTo(-1, 1);
    expect(turn(0, 1)).toBeCloseTo(0, 5);
    expect(turn(900, 40)).toBeCloseTo(0, 5);
  });

  it('the wheels swing to the outside of a curve, by the way and not the time (0x1453ca610)', () => {
    const curve = (speed: number, seconds: number, rate = 60) => {
      const bench = new Bench();
      bench.velocity = vec(speed, 0, 0);
      bench.turning = rate;
      bench.run(seconds, () => {
        bench.velocity = quatRotateVector(yawed(bench.yaw), vec(speed, 0, 0));
      });
      return bench.posture.arc;
    };
    expect(curve(2000, 1)).toBeLessThan(-40);
    expect(curve(2000, 1, -60)).toBeGreaterThan(40);
    expect(Math.abs(curve(2000, 4))).toBeLessThanOrEqual(80.001);
    // 400 cm of it, fast or slow.
    const short = curve(2000, 0.2);
    expect(Math.abs(short - curve(1000, 0.4))).toBeLessThan(4);
    expect(Math.abs(short - curve(1000, 0.2))).toBeGreaterThan(15);
  });

  it('the outer wheel moves 40 cm further out', () => {
    const bench = new Bench();
    const go = (rate: number) => {
      bench.turning = rate;
      bench.run(3, () => {
        bench.velocity = quatRotateVector(yawed(bench.yaw), vec(2000, 0, 0));
      });
      const { left, right } = bench.animation;
      return size(sub(right.pose.position, left.pose.position));
    };
    const track = size(
      sub(rest('Wheel_R').Translation, rest('Wheel_L').Translation)
    );
    expect(go(60) - track).toBeGreaterThan(25);
    expect(go(0) - track).toBeLessThan(1);
  });

  it('turns in with the input, sooner than it comes back (0x1453cb3a0)', () => {
    const bench = rolling(2000);
    bench.input = { moveInput: vec(0, 1, 0) };
    bench.run(0.1);
    const after = bench.posture.entry;
    expect(after).toBeCloseTo(1 - Math.exp(-1.2), 1);
    bench.run(1);
    bench.input = {};
    bench.run(0.1);
    expect(bench.posture.entry).toBeCloseTo(Math.exp(-0.5), 1);
    // A push nearly ahead is none.
    bench.run(3);
    bench.input = { moveInput: vec(0.995, 0.1, 0) };
    bench.run(0.5);
    expect(Math.abs(bench.posture.entry)).toBeLessThan(0.01);
  });

  it('a wheel turns 30 degrees at most in all (0x145397730)', () => {
    const { posture, body, left } = rolling(2000).animation;
    Object.assign(posture, { carve: 1, carveSide: 1, entry: 1 });
    left.travelYaw = 20;
    expect(body.yaw(left, 14)).toBeLessThanOrEqual(30);
    expect(body.yaw(left, 14)).toBeGreaterThan(20);
  });

  it('a wheel turns the way it goes, past 5 degrees (0x1453ce8f0)', () => {
    const drift = (degrees: number) => {
      const bench = new Bench();
      const a = (degrees * Math.PI) / 180;
      bench.velocity = vec(2000 * Math.cos(a), 2000 * Math.sin(a), 0);
      bench.run(2);
      return bench.animation.left.travelYaw;
    };
    expect(Math.abs(drift(4))).toBeLessThan(0.1);
    expect(drift(15)).toBeGreaterThan(3);
    expect(drift(-15)).toBeLessThan(-3);
  });
});

describe('braking and driving', () => {
  /** Slows from `speed` by 2000 cm/s2 over `seconds`. */
  const brake = (bench: Bench, seconds: number) =>
    bench.run(seconds, () => {
      bench.velocity = vec(Math.max(bench.velocity.x - 2000 * DT, 0), 0, 0);
    });

  it('carves while it brakes, not while it pushes on (0x1453b5770)', () => {
    const coasting = rolling(2500);
    brake(coasting, 0.5);
    expect(coasting.posture.carve).toBeGreaterThan(0.4);
    const pushing = rolling(2500);
    pushing.input = { acceleration: vec(3000, 0, 0) };
    brake(pushing, 0.5);
    expect(pushing.posture.carve).toBeLessThan(0.01);
  });

  it('to the side it turns to, else to either, and keeps it', () => {
    for (const way of [-1, 1]) {
      const turning = rolling(2500);
      turning.turning = 20 * way;
      brake(turning, 0.3);
      expect(turning.posture.carveSide).toBe(way);
      turning.turning = -20 * way;
      brake(turning, 0.2);
      expect(turning.posture.carveSide).toBe(way);
    }
    const side = (random: number) => {
      const bench = new Bench(worldOf(FLOOR), () => random);
      bench.velocity = vec(2500, 0, 0);
      bench.run(2);
      brake(bench, 0.3);
      return bench.posture.carveSide;
    };
    expect([side(0.1), side(0.9)]).toEqual([-1, 1]);
  });

  it('carving turns the wheels aside and rolls the body less', () => {
    const { posture, body, left, right } = rolling(2000).animation;
    const level = quatRotator(body.pelvisRotation()).roll;
    Object.assign(posture, { carve: 1, carveSide: 1 });
    // 26 degrees, eased off below the 30 in all.
    expect(body.yaw(left, 0)).toBeCloseTo(22.8, 1);
    expect(body.yaw(right, 0)).toBeCloseTo(22.8, 1);
    expect(body.camber(left)).toBeCloseTo(-18 * 0.35, 1);
    expect(
      Math.abs(quatRotator(body.pelvisRotation()).roll - level)
    ).toBeCloseTo(18 * 0.65, 0);
  });

  it('loads the drive by the input and the speed still to gain (0x1453bb350)', () => {
    const load = (speed: number, push: Vec3) => {
      const bench = rolling(speed);
      bench.input = { acceleration: push };
      bench.run(DT);
      return bench.posture.driveTarget;
    };
    expect(load(0, vec(3000, 0, 0))).toBe(1);
    expect(load(1700, vec(3000, 0, 0))).toBeCloseTo(0.5, 2);
    expect(load(2450, vec(3000, 0, 0))).toBe(0);
    expect(load(1000, vec(-3000, 0, 0))).toBe(0);
    expect(load(0, vec(0, 3000, 0))).toBe(0);
  });

  it('crouches under that load: lower chassis, nose up against the mesh', () => {
    const bench = new Bench();
    const calm = bench.run(2);
    bench.input = { acceleration: vec(3000, 0, 0) };
    const loaded = bench.run(1.5);
    expect(
      calm.ChassisOffset.Translation.z - loaded.ChassisOffset.Translation.z
    ).toBeGreaterThan(20);
    expect(quatRotator(loaded.PelvisOffset.Rotation).pitch).toBeGreaterThan(10);
    // The chassis against the pelvis, in the 40 cm of its travel.
    const { posture, body } = bench.animation;
    const height = (drive: number) => {
      posture.drive = drive;
      const pelvis = body.pelvis();
      return dot(
        sub(body.chassis().Translation, pelvis.Translation),
        quatRotateVector(pelvis.Rotation, vec(0, 0, 1))
      );
    };
    const pressed = height(0) - height(1);
    expect(pressed).toBeGreaterThan(15);
    expect(pressed).toBeLessThan(60);
  });

  it('the pelvis lags behind the acceleration, within its caps (0x1453c2370)', () => {
    const bench = new Bench();
    bench.run(1);
    const { pelvisSpring: spring } = bench.animation;
    let last = spring.offset.x;
    let fastest = 0;
    bench.run(1.5, () => {
      bench.velocity = add(bench.velocity, vec(6000 * DT, 0, 0));
      fastest = Math.max(fastest, Math.abs(spring.offset.x - last) / DT);
      last = spring.offset.x;
    });
    expect(spring.offset.x).toBeLessThan(-45);
    expect(spring.offset.x).toBeGreaterThanOrEqual(-60);
    expect(spring.lean.pitch).toBeLessThan(-5);
    // From one end to the other it reaches its cap.
    bench.run(1.5, () => {
      bench.velocity = add(bench.velocity, vec(-9000 * DT, 0, 0));
      fastest = Math.max(fastest, Math.abs(spring.offset.x - last) / DT);
      last = spring.offset.x;
    });
    expect(fastest).toBeCloseTo(100, 1);
  });
});

describe('in the air', () => {
  const jump = (velocity = vec(0, 0, 0)) => {
    const bench = new Bench();
    bench.run(2);
    bench.at = vec(0, 0, 3000);
    bench.velocity = velocity;
    bench.input = { walking: false };
    const out = bench.run(1.5);
    return { bench, out };
  };

  it('lets the wheels hang 45 cm lower and folds them in (0x1453aecc0)', () => {
    const { bench } = jump();
    const { posture, body, left, right } = bench.animation;
    const carried = body.carried();
    const along = (wheel: typeof left) =>
      dot(
        sub(wheel.pose.position, carried.Translation),
        quatRotateVector(carried.Rotation, vec(0, 0, 1))
      ) - body.fromChassis(wheel).z;
    expect(along(left)).toBeLessThan(-30);
    expect(along(left)).toBeGreaterThan(-60);
    expect(posture.flight).toBeCloseTo(1, 2);
    expect(body.camber(right)).toBeCloseTo(9, 0);
    expect(body.camber(left)).toBeCloseTo(-9, 0);
  });

  it('leans into the way it flies, 20 degrees at most (0x1453b4800)', () => {
    expect(jump(vec(1200, 0, 0)).bench.posture.flightPitch).toBeLessThan(-10);
    expect(jump(vec(0, 1200, 0)).bench.posture.flightRoll).toBeCloseTo(10, 0);
    const fall = jump(vec(2000, 0, -3000)).bench.posture.flightPitch;
    expect(fall).toBeGreaterThan(-20);
    expect(fall).toBeLessThan(-16);
  });

  it('lets the body out, and a landing shakes it down', () => {
    const { bench } = jump(vec(0, 0, -1500));
    expect(bench.posture.heave).toBeLessThan(-0.5);
    bench.at = ZERO;
    bench.velocity = ZERO;
    bench.input = {};
    let most = 0;
    bench.run(0.5, () => {
      most = Math.max(most, bench.posture.heave);
    });
    expect(most).toBeGreaterThan(2);
  });

  it('opens the wings, 30 degrees at most; Bounce Drive does on the ground too', () => {
    const { bench } = jump();
    const angle = (q: Quat) => quatRotator(q).roll;
    const out = bench.run(0.5);
    const open = angle(out.WingLeftOffset.Rotation);
    expect(Math.abs(open)).toBeGreaterThan(22);
    expect(Math.abs(open)).toBeLessThan(30);
    expect(angle(out.WingRightOffset.Rotation)).toBeCloseTo(-open, 0);
    const jets = new Bench();
    jets.run(1);
    jets.input = { jets: true };
    const flown = jets.run(1);
    expect(Math.abs(angle(flown.WingLeftOffset.Rotation))).toBeGreaterThan(20);
    expect(flown.Spread).toBe(1);
  });
});

describe('the wheels and the chassis', () => {
  const REST = [vec(0, -134, 0), vec(0, 134, 0)] as const;

  it('the pair keeps its track and goes 50 cm at most (0x1453accb0)', () => {
    for (const [l, r] of [
      [vec(200, -134, 0), vec(200, 134, 0)],
      [vec(0, -134, 300), vec(0, 134, -300)],
      [vec(90, -200, 40), vec(-70, 150, 130)],
    ]) {
      const [left, right] = keepPair([l, r], REST, 50, null);
      expect(size(sub(right, left))).toBeCloseTo(268, 6);
      expect(size(sub(left, REST[0]))).toBeLessThanOrEqual(50.001);
      expect(size(sub(right, REST[1]))).toBeLessThanOrEqual(50.001);
    }
    const near = keepPair([vec(5, -134, 0), vec(5, 134, 0)], REST, 50, 0.35);
    expect(near[0].x).toBeCloseTo(5, 6);
  });

  it('a wheel asked too far lifts off: the inner one only (0x1453cdc90)', () => {
    const lifts = (rate: number) => {
      const { animation } = rolling(2000);
      const limits = animation['limits'];
      const chassis = animation.body.chassis();
      const far = (w: 'left' | 'right') =>
        add(animation[w].pose.position, vec(0, 0, -400));
      animation.posture.yawRate = rate;
      const input = { dt: 1, mesh: transform(yawed(0), ZERO) } as WheelInput;
      limits.overload(input, chassis, [far('left'), far('right')], false);
      return [animation.left.lift > 1, animation.right.lift > 1];
    };
    expect(lifts(20)).toEqual([true, false]);
    expect(lifts(-20)).toEqual([false, true]);
  });

  it('the chassis rolls after its wheels, 3 degrees at most (0x1453b7390)', () => {
    const step = worldOf(
      box([-20000, -5000, -500], [20000, 0, 0]),
      box([-20000, 0, -500], [20000, 5000, 120])
    );
    const bench = new Bench(step);
    bench.velocity = vec(300, 0, 0);
    bench.run(2);
    expect(Math.abs(bench.posture.driveRoll)).toBeGreaterThan(1.5);
    expect(Math.abs(bench.posture.driveRoll)).toBeLessThanOrEqual(3);
  });

  it('starts afresh after a frame of more than 0.25 s', () => {
    const bench = rolling(2500);
    bench.posture.arc = 50;
    bench.run(0.3, undefined, 0.3);
    expect(bench.posture.arc).toBe(0);
    expect(bench.posture.speedRatio).toBeLessThan(0.1);
  });
});

describe('the whole mesh against the capsule (0x145580570)', () => {
  const PIVOT = vec(-86.5, 0, 616);

  it('leans by the shift about the pelvis, and by the acceleration', () => {
    const most = { pitch: 18, roll: 14 };
    const back = shiftTilt(vec(-40, 0, 0), PIVOT, most);
    expect(back.pitch).toBeLessThan(-3);
    expect(shiftTilt(ZERO, PIVOT, most).pitch).toBeCloseTo(0, 9);
    expect(shiftTilt(vec(-4000, 0, 0), PIVOT, most).pitch).toBe(-18);
    const t = accelerationTilt(vec(-48, 34, 0), SETTINGS.response, 15);
    expect(Math.hypot(t.pitch, t.roll)).toBeLessThanOrEqual(15.0001);
    expect(t.pitch).toBeLessThan(-8);
    expect(t.roll).toBeLessThan(-8);
  });

  const helios = (...hulls: HullCollider[]) =>
    driveSession({
      world: worldOf(...(hulls.length ? hulls : [FLOOR])),
      chassisId: HELIOS,
      spawn: vec(0, 0, restingZ(0)),
      spawnYaw: 0,
    });
  const ahead = { forward: 1 };

  it('leans ahead as it speeds up, and further in Throttle Burst', () => {
    const lowest = (input: Partial<InputState>) => {
      const session = helios();
      const wheels = wheelsOn(session);
      let pitch = 0;
      driveWheels(
        session,
        wheels,
        2.5,
        (t) => (t < 1 ? ahead : { ...ahead, ...input }),
        () => {
          pitch = Math.min(
            pitch,
            session.robot.meshPose!.readout().relative.pitch
          );
        }
      );
      return pitch;
    };
    const plain = lowest({});
    expect(plain).toBeLessThan(-8);
    expect(lowest({ dash: true })).toBeLessThan(plain - 12);
  });

  it('turns from a standstill too, unlike on legs', () => {
    const session = helios();
    const pose = session.robot.meshPose as WheelMeshPose;
    for (let i = 0; i < 30; i++) session.update(DT, { ...still0 });
    session.movement.setYaw(170);
    let last = quatRotator(pose.pose.rotation).yaw;
    let fastest = 0;
    for (let i = 0; i < 180; i++) {
      pose.afterMovement(DT);
      const { yaw } = quatRotator(pose.pose.rotation);
      fastest = Math.max(fastest, Math.abs(yaw - last) / DT);
      last = yaw;
    }
    expect(fastest).toBeGreaterThan(100);
    expect(fastest).toBeLessThanOrEqual(541);
    expect(last).toBeGreaterThan(165);
  });

  it('shifts behind the acceleration, within MaxOffset (0x1455ab8b0)', () => {
    const session = helios();
    const pose = session.robot.meshPose as WheelMeshPose;
    let most = 0;
    for (let i = 0; i < 90; i++) {
      session.update(DT, { ...still0, ...ahead });
      most = Math.min(most, pose.offset.x);
    }
    expect(most).toBeLessThan(-25);
    expect(most).toBeGreaterThanOrEqual(-48);
  });

  it('is not kicked by a jump, and moves nothing of the robot', () => {
    const path = (animated: boolean) => {
      const session = helios(
        FLOOR,
        ramp(4000, 9000, -3000, 3000, 0, 1500, -50)
      );
      const input = (t: number): Partial<InputState> => ({
        forward: 1,
        viewYaw: t > 4 ? 60 : 0,
        dash: t > 1 && t < 3,
        jump: t > 5 && t < 5.5,
      });
      const places: Vec3[] = [];
      if (animated)
        driveWheels(session, wheelsOn(session), 9, input, () =>
          places.push(session.movement.location)
        );
      else
        for (let i = 0; i < 540; i++) {
          session.update(DT, { ...still0, ...input(i * DT) });
          places.push(session.movement.location);
        }
      return places;
    };
    expect(path(true)).toEqual(path(false));
  });

  it('draws the tyres on the floor while it drives', () => {
    const session = helios();
    const wheels = wheelsOn(session);
    driveWheels(
      session,
      wheels,
      14,
      (t) => (t > 1 && t < 4 ? { forward: 1, viewYaw: t > 2.5 ? 90 : 0 } : {}),
      (frame) => {
        if (frame.t < 0.6) return;
        for (const name of ['Wheel_L', 'Wheel_R']) {
          const { z } = frame.bone(name);
          expect(z, `${name} at ${frame.t}`).toBeGreaterThan(RADIUS * 0.75);
          expect(z, `${name} at ${frame.t}`).toBeLessThan(RADIUS + 75);
        }
      }
    );
    expect(wheels.mode).toBe('held');
  });
});

const still0: InputState = {
  forward: 0,
  right: 0,
  viewYaw: 0,
  viewPitch: -15,
  jump: false,
  dash: false,
};
