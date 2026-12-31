/**
 * The four-legged leg stepping (rules/mesh_pose/legs/four_leg_body.ts, 4L-5,
 * findings/4l-5-legs-2026-12-31.md): what `USFourLeggedChassisAnimInstance`
 * does otherwise than two legs, as read, and the drawn feet of a driven
 * robot. Nothing is fitted to a take (D35).
 */
import { describe, expect, it } from 'vitest';
import {
  emptyColliderSet,
  type HullCollider,
} from '../../src/scripts/movement/collision/exact/colliders';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import type { InputState } from '../../src/scripts/movement/input/input_state';
import {
  IDENTITY_TRANSFORM,
  transform,
  transformPosition,
} from '../../src/scripts/movement/math/transform';
import { rotatorQuat } from '../../src/scripts/movement/math/quat';
import { vec, ZERO, type Vec3 } from '../../src/scripts/movement/math/vec';
import { LegRatios } from '../../src/scripts/movement/rules/mesh_pose/leg_ratios';
import type { LegInput } from '../../src/scripts/movement/rules/mesh_pose/legs/body';
import {
  newFoot,
  newPair,
} from '../../src/scripts/movement/rules/mesh_pose/legs/foot';
import { FourLegBody } from '../../src/scripts/movement/rules/mesh_pose/legs/four_leg_body';
import { LegJumps } from '../../src/scripts/movement/rules/mesh_pose/legs/jumps';
import { driveSession } from './support/drive_session';
import { drive, DT, legsOn, still, type Frame } from './support/leg_drive';
import { chassisAnim, FLOOR, ramp, restingZ } from './support/rules_fixture';

const idOf = (name: string) => `BP_Module_${name}_Chassis.0`;
const KUMO = idOf('Kumo');
const NIPPER = idOf('Nipper');
const KERNEL = idOf('Kernel');
const SIX = ['Anansi', 'Kernel', 'Kumo', 'Nipper', 'Norna', 'Spire'].map(idOf);

const FORWARD = vec(1, 0, 0);
const LEFT = vec(0, -1, 0);

const INPUT: LegInput = {
  dt: 0.1,
  mesh: IDENTITY_TRANSFORM,
  location: ZERO,
  right: vec(0, 1, 0),
  velocity: ZERO,
  moveInput: ZERO,
  walking: true,
  thrusting: false,
  floorNormal: vec(0, 0, 1),
  floorImpactNormal: vec(0, 0, 1),
  walkableFloorZ: 0.7,
  maxSpeed: 2000,
  dashProgress: 0,
  forcedTurn: false,
  forcedTurnRatio: 0,
  teleported: false,
  leading: { direction: FORWARD, announced: null },
};

const REST: [string, Vec3][] = [
  ['front left', vec(500, -700, 100)],
  ['front right', vec(500, 700, 100)],
  ['back left', vec(-500, -700, 100)],
  ['back right', vec(-500, 700, 100)],
];

/** A body with its feet at rest, as after the first update. */
function body(id = KUMO): FourLegBody {
  const settings = chassisAnim(id);
  const [fl, fr, bl, br] = REST.map(([name, at]) =>
    newFoot(name, transform([0, 0, 0, 1], at))
  );
  const b = new FourLegBody(
    settings,
    [newPair(fl, fr), newPair(bl, br)],
    vec(10, 0, 500),
    new LegRatios(settings),
    new LegJumps(),
    new ExactCollisionWorld({ ...emptyColliderSet(), hulls: [FLOOR] }),
    () => 0.5
  );
  b.input = INPUT;
  b.begin(INPUT, true);
  return b;
}

describe('what four legs do otherwise (as read)', () => {
  it('146: the front pair starts with the side the back one does not', () => {
    const b = body();
    b.startOnGround();
    expect(b.pairs.map((p) => p.step.right)).toEqual([true, false]);
    b.pairs[1].step.right = true;
    b.startOnGround();
    expect(b.pairs[0].step.right).toBe(false);
  });

  it('147: the hip is over the whole reference place, wider in the air', () => {
    const b = body();
    const foot = b.pairs[0].right;
    expect(b.hip(foot)).toEqual(vec(510, 700, 600));
    b.mode = 'air';
    expect(b.hip(foot)).toEqual(vec(10 + 625, 875, 600));
    // Not when it moves where the input points.
    b.realDirection = FORWARD;
    b.moveInput = FORWARD;
    expect(b.hip(foot)).toEqual(vec(510, 700, 600));
  });

  it('148: how sideways it moves starts from none each update', () => {
    const b = body();
    b.velocityDirection = LEFT;
    for (let i = 0; i < 5; i++) b.updateSideways();
    expect(b.sideways).toBeCloseTo(0.4, 6);
  });

  it('150: the front right foot aims by how the pairs are out of step', () => {
    const b = body();
    const [front, back] = b.pairs;
    front.step.right = true;
    expect(b.strideAhead(front.right)).toBe(0.5);
    front.step.phase = 0.9;
    back.step.phase = 0.3; // 0.6 apart is 0.4 the other way round
    expect(b.strideAhead(front.right)).toBeCloseTo(0.3, 6);
    back.step.right = true;
    expect(b.strideAhead(front.right)).toBeCloseTo(0.03, 6);
    expect(b.strideAhead(front.left)).toBe(0.5);
    expect(b.strideAhead(back.right)).toBe(0.5);
  });

  it('150, 101: front and right are the leading side', () => {
    const b = body();
    const [front, back] = b.pairs;
    const all = b.feet;
    for (const pair of b.pairs) pair.step.right = true;
    const short = () => all.filter((f) => b.strideAhead(f) < 0.5);
    expect(short()).toEqual([front.right]);
    // Walking to its left, the front left foot is the front right one.
    b.begin({ ...INPUT, leading: { direction: LEFT, announced: null } }, false);
    expect(short()).toEqual([front.left]);
    b.begin(
      { ...INPUT, leading: { direction: vec(-1, 0, 0), announced: null } },
      false
    );
    expect(short()).toEqual([back.left]);
  });

  it('152: only Nipper changes its stride', () => {
    const kumo = body(KUMO);
    const nipper = body(NIPPER);
    for (const b of [kumo, nipper]) b.sideways = 1;
    expect(kumo.strideScale).toBe(1);
    expect(nipper.strideScale).not.toBe(1);
    expect(chassisAnim(NIPPER).legs.canRun).toBe(true);
    expect(SIX.filter((id) => chassisAnim(id).legs.canRun)).toEqual([NIPPER]);
  });

  it('153: the phase is not held back', () => {
    expect(body().limitAdvance(0.7)).toBe(0.7);
  });

  it('154: the pelvis leans between the standing side front and back', () => {
    const b = body();
    b.pairs[0].step.right = true;
    b.pairs[0].step.phase = 0.25;
    // The left side stands: from the back foot toward the front one.
    expect(b.leanPoint()).toEqual(vec(-250, -700, 100));
    b.pairs[0].step.right = false;
    expect(b.leanPoint()).toEqual(vec(-250, 700, 100));
  });

  it('154: a new leading side counts at once, one that turned next time', () => {
    const b = body();
    b.pairs[0].step.phase = 1;
    b.pairs[0].step.right = false; // the right side stands
    const lead = (direction: Vec3, announced: Vec3 | null) =>
      b.begin({ ...INPUT, leading: { direction, announced } }, false);
    lead(LEFT, null);
    expect(b.leanPoint()).toEqual(vec(500, 700, 100));
    lead(LEFT, null);
    expect(b.leanPoint()).toEqual(vec(500, -700, 100));
    lead(FORWARD, FORWARD);
    expect(b.leanPoint()).toEqual(vec(500, 700, 100));
  });

  it('157, 158, 160: no limit on height or side, only on reach', () => {
    const b = body();
    expect(b.limitHeight(9000)).toBe(9000);
    expect(b.limitSide(-300)).toBe(-300);
    const step = b.stepLength;
    expect(b.limitPlace(vec(5000, 0, 9000), ZERO, 0.5, false)).toEqual(
      vec(step / 2, 0, 9000)
    );
  });

  it('161: it walks forward whichever way it goes', () => {
    const b = body();
    b.realVelocity = vec(0, -900, 0);
    b.realDirection = LEFT;
    expect(b.forwardness).toBe(1);
  });

  it('163: a foot points outward, and running the way it goes', () => {
    const b = body();
    const foot = b.pairs[0].right;
    const outward = (Math.atan2(700, 500) * 180) / Math.PI;
    b.realDirection = FORWARD;
    expect(b.stepYaw(foot)).toBeCloseTo(outward, 4);
    b.ratios.running = 1;
    expect(b.stepYaw(foot)).toBeCloseTo(0, 4);
  });

  it('168, 169: runs in any direction, and hangs a whole leg down', () => {
    const b = body();
    b.input = { ...INPUT, velocity: vec(0, 3000, 0) };
    expect(b.runShare()).toBe(1);
    expect(b.hangReach()).toBe(1);
  });

  it('starts with the way the mesh faces on a two-legged movement type', () => {
    const b = body(KERNEL);
    const mesh = transform(rotatorQuat({ pitch: 0, yaw: 90, roll: 0 }), ZERO);
    const input = { ...INPUT, mesh, leading: null };
    b.mesh = mesh;
    b.begin(input, true);
    b.pairs.forEach((p) => (p.step.right = true));
    const short = () => b.feet.filter((f) => b.strideAhead(f) < 0.5);
    expect(short()).toEqual([b.pairs[0].right]);
    // It never changes after (`+0x1568` is BeginPlay's): turned round, the
    // back left foot is in front.
    b.mesh = transform(rotatorQuat({ pitch: 0, yaw: -90, roll: 0 }), ZERO);
    b.begin({ ...input, mesh: b.mesh }, false);
    expect(short()).toEqual([b.pairs[1].left]);
  });
});

const TAN20 = Math.tan((20 * Math.PI) / 180);

function robot(chassisId: string, hulls: HullCollider[] = [FLOOR]) {
  const session = driveSession({
    world: new ExactCollisionWorld({ ...emptyColliderSet(), hulls }),
    chassisId,
    spawn: vec(0, 0, restingZ(0)),
    repulsorLevel: false,
  });
  return { session, legs: legsOn(session, chassisId) };
}

/** Speeds of the drawn standing feet while walking, cm/s, sorted. */
function plantedSpeeds(frames: Frame[]): number[] {
  const speeds: number[] = [];
  frames.forEach((f, i) => {
    const last = frames[i - 1];
    if (f.mode !== 'walk' || last?.mode !== 'walk') return;
    f.steps.forEach((step, pair) => {
      if (step.right !== last.steps[pair].right) return;
      const k = pair * 2 + (step.right ? 0 : 1);
      const [a, b] = [last.feet[k], f.feet[k]];
      speeds.push(Math.hypot(a.x - b.x, a.y - b.y) / DT);
    });
  });
  return speeds.sort((a, b) => a - b);
}

const median = (sorted: number[]) => sorted[sorted.length >> 1];
const worst = (xs: number[]) => Math.max(...xs.map(Math.abs));

/** Until the feet stand: they hang after a landing, the spawn's drop too,
 * until the mesh is quite still (as two legs do: open,
 * findings/leg-live-checks-2026-12-14.md section 5). Measured 2026-12-31:
 * 7 s at most. */
const SETTLE = 8;

const DIRECTIONS: [string, Partial<InputState>][] = [
  ['forward', { forward: 1 }],
  ['backward', { forward: -1 }],
  ['sideways', { right: 1 }],
];

// Up to 18 s of driving each: 1 to 2 s alone, more on a busy machine.
describe('the drawn feet of a driven robot', { timeout: 30_000 }, () => {
  it.each(SIX)('%s stands, walks and stands again', (id) => {
    const { session, legs } = robot(id);
    const rest = drive(session, legs, SETTLE, () => still()).at(-1)!;
    expect(rest.mode).toBe('stand');
    const frames = drive(session, legs, 2 + SETTLE, (t) =>
      t < 2 ? { ...still(), forward: 1 } : still()
    );
    const swaps = frames.filter(
      (f, i) => i > 0 && f.steps[0].right !== frames[i - 1].steps[0].right
    );
    expect(swaps.length).toBeGreaterThanOrEqual(2);
    const last = frames.at(-1)!;
    expect(last.mode).toBe('stand');
    // The feet are back at the height they stood at. (Anansi's and Nipper's
    // rigs hold them 27 cm over and some 30 under it.)
    expect(worst(last.lift.map((l, k) => l - rest.lift[k]))).toBeLessThan(8);
    expect(worst(last.lift)).toBeLessThan(40);
  });

  it.each(DIRECTIONS)('Kumo walks %s: planted, corners in turn', (_, held) => {
    const { session, legs } = robot(KUMO);
    const frames = drive(session, legs, 4, (t) =>
      t > 1 ? { ...still(), ...held } : still()
    );
    const walking = frames.filter((f) => f.mode === 'walk' && f.t > 1.5);
    const speed = median(walking.map((f) => f.speed).sort((a, b) => a - b));
    expect(speed).toBeGreaterThan(1000);
    // Measured 2026-12-31: 20 to 75 cm/s; the pull when a leg gets too long
    // and the drawn foot's own speed limit make the rest.
    expect(median(plantedSpeeds(frames))).toBeLessThan(speed / 10);
    const opposite = walking.filter(
      (f) => f.steps[0].right !== f.steps[1].right
    );
    expect(opposite.length / walking.length).toBeGreaterThan(0.7);
  });

  it.each([KUMO, KERNEL])('%s up a 20-degree slope and stop on it', (id) => {
    const { session, legs } = robot(id, [
      FLOOR,
      ramp(1500, 21000, -9000, 9000, 0, 19500 * TAN20, -100),
    ]);
    const floorZ = (p: Vec3) => Math.max(p.x - 1500, 0) * TAN20;
    const rest = drive(session, legs, SETTLE, () => still()).at(-1)!;
    const frames = drive(
      session,
      legs,
      4 + SETTLE,
      (t) => (t < 4 ? { ...still(), forward: 1 } : still()),
      floorZ
    );
    const last = frames.at(-1)!;
    expect(last.feet.every((p) => p.x > 1500)).toBe(true);
    expect(last.mode).toBe('stand');
    expect(worst(last.lift.map((l, k) => l - rest.lift[k]))).toBeLessThan(40);
    expect(median(plantedSpeeds(frames))).toBeLessThan(400);
  });

  it("Kernel's toes reach for the ground its rig traces", () => {
    /** The toes' mean height, with or without anything to hit. */
    const toes = (traced: boolean): number => {
      const { session, legs } = robot(KERNEL);
      if (!traced) legs.rig.setTrace(() => null);
      drive(session, legs, SETTLE, () => still());
      const pose = session.robot.meshPose!.pose;
      const mesh = transform([...pose.rotation], pose.location);
      return (
        ['1_R', '1_L', '2_R', '2_L']
          .map((toe) => legs.rig.posedBone(`Toe_Front${toe}`)!.Translation)
          .reduce((sum, p) => sum + transformPosition(mesh, p).z, 0) / 4
      );
    };
    // The rig wants them 100 cm over the hit; measured 2026-12-31: 112 cm,
    // as far as their two bones reach, and 125 without the trace.
    expect(toes(true)).toBeGreaterThan(100);
    expect(toes(true)).toBeLessThan(toes(false) - 8);
  });

  it('Pneumatic Vault: the jets run and the legs splay while it is held', () => {
    const { session, legs } = robot(KUMO);
    drive(session, legs, SETTLE, () => still());
    /** The drawn feet's mean distance from the middle, and the spread. */
    const now = () => ({
      out:
        legs.stepping.body.feet
          .map((f) => legs.rig.posedBone(f.bone)!.Translation)
          .reduce((sum, p) => sum + Math.hypot(p.x, p.y), 0) / 4,
      spread: legs.properties!.Spread,
    });
    const rest = now();
    const held = drive(session, legs, 1.5, () => ({ ...still(), dash: true }));
    expect(held.at(-1)!.mode).toBe('air');
    expect(now().spread).toBe(500);
    // Measured 2026-12-31.
    expect(now().out - rest.out).toBeGreaterThan(100);
    drive(session, legs, SETTLE, () => still());
    expect(now().spread).toBe(0);
    expect(Math.abs(now().out - rest.out)).toBeLessThan(20);
  });

  it('Glide Thrusters: the feet hold until it lifts off, then hang', () => {
    const { session, legs } = robot(KUMO);
    drive(session, legs, SETTLE, () => still());
    const frames = drive(session, legs, 5, (t) => ({
      ...still(),
      jump: t < 0.1,
    }));
    const { groundJump } = chassisAnim(KUMO);
    const air = frames.find((f) => f.mode === 'air')!;
    const holds =
      groundJump.liftOffRatio * groundJump.liftOffRatio * groundJump.duration;
    expect(air.t).toBeGreaterThan(holds - 2 * DT);
    const held = frames.filter((f) => f.t < air.t - DT);
    held.forEach((f) =>
      f.feet.forEach((p, k) => {
        const from = frames[0].feet[k];
        expect(Math.hypot(p.x - from.x, p.y - from.y)).toBeLessThan(30);
      })
    );
    expect(frames.at(-1)!.mode).toBe('stand');
  });
});

describe('the movement never reads the legs', () => {
  it.each([KUMO, KERNEL])('%s moves the same with and without them', (id) => {
    const run = (withLegs: boolean) => {
      const { session, legs } = robot(id);
      const out: number[] = [];
      for (let i = 0; i < 240; i++) {
        const t = i * DT;
        session.update(DT, {
          ...still(t * 20),
          forward: t < 2 ? 1 : 0,
          right: t > 1 ? 1 : 0,
          jump: t > 1 && t < 1.1,
          dash: t > 2.5 && t < 2.6,
        });
        if (withLegs) legs.update(DT);
        const { x, y, z } = session.movement.location;
        const { pose } = session.robot.meshPose!;
        out.push(x, y, z, ...pose.rotation, pose.location.z);
      }
      return out;
    };
    expect(run(true)).toEqual(run(false));
  });
});
