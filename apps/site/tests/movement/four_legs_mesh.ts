/**
 * The four-legged chassis's mesh pose (4L-4,
 * findings/4l-4-mesh-2026-12-28.md): the settings, the floor-aligned target
 * and the leading side in the spring-damper (`0x145580570`, chassis type 1),
 * Kernel on the two-legged target, and the Glide's jump reaction. The
 * expected values are the code's as read; nothing is fitted to a take (D35).
 */
import { describe, expect, it } from 'vitest';
import { emptyColliderSet } from '../../src/scripts/movement/collision/exact/colliders';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import {
  drivableChassis,
  fourLeggedChassis,
} from '../../src/scripts/movement/data/chassis_list';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import {
  quatRotateVector,
  quatRotator,
  quatUp,
} from '../../src/scripts/movement/math/quat';
import { UP, vec, ZERO, type Vec3 } from '../../src/scripts/movement/math/vec';
import {
  floorNormal,
  FourLegTarget,
  type FourLegInput,
} from '../../src/scripts/movement/rules/mesh_pose/four_leg_target';
import type { MovementSession } from '../../src/scripts/movement/session';
import { driveSession } from './support/drive_session';
import { chassisAnim, FLOOR, ramp, readTable } from './support/rules_fixture';

const DT = 1 / 60;
const KUMO = 'BP_Module_Kumo_Chassis.0';
const KERNEL = 'BP_Module_Kernel_Chassis.0';
const FOUR = fourLeggedChassis(readTable('CharacterModule'));
const SIX = [...FOUR, KERNEL];
const RAD = Math.PI / 180;

/** Standing on a floor that rises along +X by `slope` degrees, facing
 * `yaw`, for 6 s: the K 2 spring has settled. */
function standing(id: string, slope = 0, yaw = 0): MovementSession {
  const half = 60000;
  const rise = half * Math.tan(slope * RAD);
  const world = new ExactCollisionWorld({
    ...emptyColliderSet(),
    hulls: [
      slope === 0
        ? FLOOR
        : ramp(-half, half, -half, half, -rise, rise, -rise - 100),
    ],
  });
  const s = driveSession({
    world,
    chassisId: id,
    // The capsule's lower sphere (radius 600) rests on the slope.
    spawn: vec(0, 0, 100 + 600 / Math.cos(slope * RAD) + 5),
    spawnYaw: yaw,
    repulsorLevel: false,
  });
  drive(s, 360, { viewYaw: yaw });
  expect(s.movement.isMovingOnGround()).toBe(true);
  return s;
}

function drive(
  s: MovementSession,
  frames: number,
  input: Partial<typeof NO_INPUT>
): void {
  for (let f = 0; f < frames; f++) s.update(DT, { ...NO_INPUT, ...input });
}

const poseOf = (s: MovementSession) => {
  const pose = s.robot.meshPose;
  if (!pose) throw new Error('no mesh pose');
  return pose;
};
const meshOf = (s: MovementSession) => quatRotator(poseOf(s).pose.rotation);
/** Degrees between two headings. */
const apart = (a: number, b: number): number =>
  Math.abs(((((a - b) % 360) + 540) % 360) - 180);

describe('the settings', () => {
  it('covers the five four-legged chassis and Kernel', () => {
    expect(SIX).toContain('BP_Module_Kumo_Chassis.0');
    expect(SIX).toContain('BP_Module_Kernel_Chassis.0');
    // Every drivable chassis but the monowheel, drawn as the capsule.
    const drivable = drivableChassis(readTable('CharacterModule')).filter(
      (id) => !id.includes('Helios')
    );
    expect(drivable).toContain('BP_Module_Loki_Chassis.0');
    for (const id of drivable) expect(() => chassisAnim(id)).not.toThrow();
  });

  it.each(SIX)(
    "%s: the Blueprint's values, the constructor's flying mass and lean, no leg stepping",
    (id) => {
      const s = chassisAnim(id);
      expect(s.minMaxPelvisOffset).toBe(350);
      expect(s.walking.stiffness).toEqual([6, 6, 2]);
      expect(s.flying.stiffness).toEqual([10, 10, 2.25]);
      expect(s.flying.damping).toEqual([1.85, 1.85, 0.85]);
      expect(s.flying.mass).toEqual([0.6, 0.6, 0.1].map(Math.fround));
      expect(s.flying.lean).toEqual([1, 1, 1]);
      expect(s.groundJump.scale).toBe(650);
      expect(s.inAirJump.scale).toBe(650);
      // No four-legged Blueprint sets it: the constructor leaves 0.
      expect(s.legs.idleStepLength).toBe(0);
    }
  );

  it('takes the target from the movement type: Kernel has the two-legged one', () => {
    for (const id of FOUR) {
      const s = standing(id);
      expect(poseOf(s).fourLegs).not.toBeNull();
      expect(s.movement.properties.meshRotationStiffnessDamping.x).toBe(2);
    }
    const kernel = standing(KERNEL);
    expect(poseOf(kernel).fourLegs).toBeNull();
    expect(kernel.movement.properties.meshRotationStiffnessDamping.x).toBe(8);
  });
});

describe('at rest', () => {
  it.each(SIX)('%s: level on a flat floor, its feet at the floor', (id) => {
    const s = standing(id, 0, 30);
    const r = meshOf(s);
    expect(r.pitch).toBeCloseTo(0, 3);
    expect(r.roll).toBeCloseTo(0, 3);
    expect(r.yaw).toBeCloseTo(30, 3);
    const { location } = poseOf(s).pose;
    expect(location.z - s.movement.location.z).toBeCloseTo(-700, 1);
  });

  it.each([20, 35])('Kumo on %i degrees: the slope, facing any way', (deg) => {
    for (const [yaw, pitch, roll] of [
      [0, deg, 0], // Up it: nose up.
      [180, -deg, 0],
      [90, 0, deg], // Across it, uphill on the left: right side down.
      [-90, 0, -deg],
    ]) {
      const s = standing(KUMO, deg, yaw);
      const r = meshOf(s);
      expect(Math.abs(r.pitch - pitch)).toBeLessThan(0.2);
      expect(Math.abs(r.roll - roll)).toBeLessThan(0.2);
      expect(apart(r.yaw, yaw)).toBeLessThan(0.2);
      const up = quatUp(poseOf(s).pose.rotation);
      expect(up.x).toBeCloseTo(-Math.sin(deg * RAD), 2);
    }
  });

  it('Kernel stays level on 20 degrees, as two legs do', () => {
    const r = meshOf(standing(KERNEL, 20));
    expect(r.pitch).toBeCloseTo(0, 3);
    expect(r.roll).toBeCloseTo(0, 3);
  });
});

describe('Kumo moving on a slope', () => {
  it.each([20, 35])('%i degrees: the slope plus the sway tilt', (deg) => {
    for (const yaw of [0, 180, 90]) {
      const s = standing(KUMO, deg, yaw);
      drive(s, 240, { viewYaw: yaw, forward: 1 });
      expect(s.movement.isMovingOnGround()).toBe(true);
      const r = meshOf(s);
      const { tilt } = poseOf(s).readout();
      // The K 2 spring still trails the tilt a little after 4 s.
      const pitch = deg * Math.cos(yaw * RAD) + tilt.pitch;
      expect(Math.abs(r.pitch - pitch)).toBeLessThan(8);
      if (yaw === 90) expect(Math.abs(r.roll - deg)).toBeLessThan(3);
      else expect(Math.abs(r.roll)).toBeLessThan(0.5);
    }
  });
});

describe('the leading side (+0x1568)', () => {
  it.each([
    ['backwards', { forward: -1 }],
    ['right', { right: 1 }],
    ['left', { right: -1 }],
  ])('walks %s without turning', (_, keys) => {
    const s = standing(KUMO);
    for (let f = 0; f < 180; f++) {
      s.update(DT, { ...NO_INPUT, ...keys });
      expect(Math.abs(meshOf(s).yaw)).toBeLessThan(0.01);
    }
    expect(
      Math.hypot(s.movement.velocity.x, s.movement.velocity.y)
    ).toBeCloseTo(1694, -1);
  });

  it('turns to an input within 45 degrees, and only the rest beyond', () => {
    for (const [view, mesh] of [
      [40, 40],
      // The right side leads: 70 is 20 short of it.
      [70, -20],
      [-120, -30],
    ]) {
      const s = standing(KUMO);
      drive(s, 480, { forward: 1, viewYaw: view });
      expect(apart(meshOf(s).yaw, mesh)).toBeLessThan(0.5);
    }
  });

  it('Kernel turns to face the way it goes', () => {
    const s = standing(KERNEL);
    drive(s, 360, { forward: 1, viewYaw: 90 });
    expect(apart(meshOf(s).yaw, 90)).toBeLessThan(1);
  });

  it('keeps the yaw limit: standing still the mesh does not turn', () => {
    const target = new FourLegTarget();
    const input = still({ input: vec(1, 1, 0) });
    const base = { pitch: 0, yaw: 0, roll: 0 };
    expect(quatRotator(target.target(base, input)).yaw).toBeCloseTo(45, 3);
    target.turned(base, base);
    expect(target.direction).toEqual(vec(1, 0, 0));
    target.turned(base, { ...base, yaw: 10 });
    expect(target.direction!.y).toBeCloseTo(Math.sin(10 * RAD), 9);
  });
});

/** A robot at rest at the origin over a level floor. */
function still(over: Partial<FourLegInput> = {}): FourLegInput {
  return {
    input: ZERO,
    velocity: ZERO,
    location: ZERO,
    capsule: { radius: 600, halfHeight: 700 },
    floor: { location: ZERO, normal: UP },
    fallingHit: null,
    ...over,
  };
}

describe('the floor normal', () => {
  const slope = vec(-0.5, 0, Math.sqrt(0.75));

  it("fades to straight up two half-heights from the floor's hit", () => {
    const at = (z: number): Vec3 =>
      floorNormal(still({ floor: { location: vec(0, 0, z), normal: slope } }));
    expect(at(0)).toEqual(slope);
    // Squared: half way is a quarter.
    expect(at(-700).x).toBeCloseTo(-0.375, 6);
    expect(at(-1400)).toEqual(UP);
    expect(at(-9000)).toEqual(UP);
  });

  it('is the last falling hit where it was made, the floor a radius away', () => {
    const at = (x: number): Vec3 =>
      floorNormal(
        still({ fallingHit: { location: vec(x, 0, 0), normal: slope } })
      );
    expect(at(0)).toEqual(slope);
    expect(at(300).x).toBeCloseTo(-0.375, 6);
    expect(at(600).x).toBeCloseTo(0, 12);
  });

  it('is followed to 45 degrees', () => {
    const wall = { location: ZERO, normal: vec(-1, 0, 0) };
    const q = new FourLegTarget().target(
      { pitch: 0, yaw: 0, roll: 0 },
      still({ fallingHit: wall })
    );
    expect(quatRotator(q).pitch).toBeCloseTo(45, 3);
    expect(quatRotateVector(q, vec(1, 0, 0)).y).toBeCloseTo(0, 9);
  });

  it('a blocking hit in the air stays saved after the landing', () => {
    const s = standing(KUMO);
    drive(s, 1, { jump: true });
    drive(s, 300, {});
    expect(s.movement.isMovingOnGround()).toBe(true);
    expect(s.movement.lastFallingHit?.normal.z).toBeCloseTo(1, 6);
  });
});

describe("the Glide's jump reaction", () => {
  it('dips the pelvis by the ground settings, then the in-air ones', () => {
    const s = standing(KUMO);
    const pose = poseOf(s);
    drive(s, 1, { jump: true });
    drive(s, 1, {});
    expect(pose.readout().reactions).toBe(1);
    let lowest = 0;
    // 1.2 s: 72 updates, and one more for the float32 clock.
    for (let f = 0; f < 72; f++) {
      drive(s, 1, {});
      lowest = Math.min(lowest, pose.reaction.offset.translation.z);
    }
    expect(pose.readout().reactions).toBe(0);
    const depth = (c: ReturnType<typeof chassisAnim>['groundJump']): number =>
      Math.min(...c.zCurve.keys.map((k) => k.value)) * c.scale;
    const { groundJump, inAirJump } = chassisAnim(KUMO);
    // The curve's cubic passes below its lowest key.
    expect(lowest).toBeLessThanOrEqual(depth(groundJump));
    expect(lowest).toBeGreaterThan(1.3 * depth(groundJump));
    expect(s.movement.isFalling()).toBe(true);
    drive(s, 1, { jump: true });
    drive(s, 1, {});
    expect(s.robot.glide?.lastJumpWasInAir).toBe(true);
    expect(pose.readout().reactions).toBe(1);
    let second = 0;
    for (let f = 0; f < 71; f++) {
      drive(s, 1, {});
      second = Math.min(second, pose.reaction.offset.translation.z);
    }
    expect(second).toBeLessThanOrEqual(depth(inAirJump));
  });
});

it.each(SIX)('%s: the pose never changes the movement', (id) => {
  const run = (meshPose: boolean) => {
    const s = driveSession({
      world: new ExactCollisionWorld({
        ...emptyColliderSet(),
        hulls: [FLOOR, ramp(3000, 9000, -5000, 5000, 0, 3000, -10)],
      }),
      chassisId: id,
      spawn: vec(0, 0, 705),
      spawnYaw: 0,
      meshPose,
      repulsorLevel: false,
    });
    const path: Vec3[] = [];
    for (let f = 0; f < 420; f++) {
      s.update(DT, {
        ...NO_INPUT,
        forward: f < 300 ? 1 : 0,
        right: f > 200 ? 1 : 0,
        jump: f === 120,
        dash: f > 220 && f < 260,
        viewYaw: f / 10,
      });
      path.push(s.movement.location, s.movement.velocity);
    }
    return path;
  };
  expect(run(true)).toEqual(run(false));
});
