/**
 * When the legs' jets run (rules/mesh_pose/legs/jets.ts): the abilities'
 * broadcasts, a jump's burst and the end of its entry, each against the
 * robot driven; and the step's spread, read before the step ends. Worked
 * from the code (findings/legs-jets-2027-01-01.md).
 */
import { describe, expect, it } from 'vitest';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import { emptyColliderSet } from '../../src/scripts/movement/collision/exact/colliders';
import type { CurveKey } from '../../src/scripts/movement/data/rich_curve';
import type { InputState } from '../../src/scripts/movement/input/input_state';
import { vec } from '../../src/scripts/movement/math/vec';
import { driveSession } from './support/drive_session';
import { DT, legsOn, still } from './support/leg_drive';
import { chassisAnim, FLOOR, LOKI, restingZ } from './support/rules_fixture';

const KUMO = 'BP_Module_Kumo_Chassis.0';

/** A robot that has stood for 2 s, and what steps it one frame. */
function standing(chassisId = LOKI) {
  const session = driveSession({
    world: new ExactCollisionWorld({ ...emptyColliderSet(), hulls: [FLOOR] }),
    chassisId,
    spawn: vec(0, 0, restingZ(0)),
    repulsorLevel: false,
  });
  const legs = legsOn(session, chassisId);
  const { robot } = session;
  const { body } = legs.stepping;
  const frame = (keys: Partial<InputState> = {}) => {
    session.update(DT, { ...still(), ...keys });
    legs.update(DT);
    return {
      jets: body.jets.on,
      spread: legs.properties!.Spread,
      sinceBurst: body.jets.sinceBurst,
      jetpack: robot.jetpack?.state,
      dashing: !!robot.dash?.isActive,
      vaulting: !!robot.vault?.isActive,
      gliding: !!robot.glide?.isActive,
    };
  };
  const run = (seconds: number, keys: (t: number) => Partial<InputState>) =>
    Array.from({ length: Math.round(seconds / DT) }, (_, i) =>
      frame(keys(i * DT))
    );
  run(2, () => ({}));
  return { legs, body, frame, run };
}

const { groundJump } = chassisAnim(LOKI);

describe("a jump's jets", () => {
  it('start with the update after the jump', () => {
    const { frame } = standing();
    const first = frame({ jump: true });
    expect(first.jetpack).toBe('jump');
    expect(first.spread).toBe(0);
    expect(frame({ jump: true }).spread).toBe(500);
  });

  it("go out with the Jump state's power, not with the entry", () => {
    const frames = standing().run(2, (t) => ({ jump: t < 0.1 }));
    const ended = frames.findIndex((f) => f.jetpack === 'inactive');
    expect(ended * DT).toBeLessThan(groundJump.turnOffTime - 0.5);
    expect(frames[ended - 1].jets).toBe(true);
    expect(frames.slice(ended).some((f) => f.jets)).toBe(false);
  });

  it('run on into the flight, until the entry ends', () => {
    const frames = standing().run(2.5, () => ({ jump: true }));
    const flying = frames.findIndex((f) => f.jetpack === 'fly');
    expect(flying).toBeGreaterThan(0);
    const out = frames.findIndex((f, i) => i > 1 && !f.jets);
    expect(out * DT).toBeGreaterThan(groundJump.turnOffTime - 2 * DT);
    expect(out * DT).toBeLessThan(groundJump.turnOffTime + 2 * DT);
    // The entry's end is seen from the next update.
    expect(frames[out].spread).toBe(500);
    expect(frames[out + 1].spread).toBe(0);
    expect(frames.at(-1)!.jetpack).toBe('fly');
    expect(frames.slice(out).some((f) => f.jets)).toBe(false);
  });

  it('burst at its progress, which lights them again', () => {
    const { legs, run } = standing();
    legs.stepping.jumpStarted();
    run(DT, () => ({}));
    legs.stepping.setJets(false);
    const frames = run(1, () => ({}));
    const burst = frames.findIndex((f) => f.sinceBurst === 0);
    const at = groundJump.burstRatio * groundJump.duration;
    expect(Math.abs((burst + 2) * DT - at)).toBeLessThan(1.5 * DT);
    expect(frames[burst - 1].jets).toBe(false);
    expect(frames[burst].jets).toBe(true);
    // Once a jump.
    expect(frames.filter((f) => f.sinceBurst === 0)).toHaveLength(1);
  });

  it('a new jump leaves the last burst running', () => {
    const { legs, body, run } = standing();
    legs.stepping.jumpStarted();
    run(1, () => ({}));
    const since = body.jets.sinceBurst;
    expect(since).toBeLessThan(1);
    legs.stepping.jumpStarted();
    expect(run(DT, () => ({}))[0].sinceBurst).toBeCloseTo(since + DT, 5);
  });

  it('a new robot has none', () => {
    const { legs, body, run } = standing();
    run(1, () => ({ jump: true }));
    legs.stepping.jumpStarted();
    legs.reset();
    expect(body.jets.on).toBe(false);
    expect(body.jets.sinceBurst).toBe(Infinity);
    body.jets.applyQueued();
    expect(body.jets.on).toBe(false);
  });
});

describe("an ability's jets", () => {
  it('the flight: on from a start in the air, off when it ends', () => {
    const { run } = standing();
    // Landed from nothing: a tap, then the flight in the fall.
    run(1.8, (t) => ({ jump: t < 0.1 }));
    const frames = run(0.8, (t) => ({ jump: t < 0.5 }));
    expect(frames.some((f) => f.jetpack === 'fly')).toBe(true);
    for (const f of frames) expect(f.jets).toBe(f.jetpack === 'fly');
  });

  it('the dash: on while it is active, its burst held at the start', () => {
    const { run } = standing();
    const frames = run(3, (t) => ({ dash: t < 0.1 }));
    const active = frames.filter((f) => f.dashing);
    expect(active.length).toBeGreaterThan(10);
    for (const f of frames) expect(f.jets).toBe(f.dashing);
    expect(active.slice(2).every((f) => f.sinceBurst === 0)).toBe(true);
    expect(frames.at(-1)!.sinceBurst).toBeGreaterThan(0.5);
  });

  it('the Vault: on while it is active', () => {
    const frames = standing(KUMO).run(2, (t) => ({ dash: t < 1 }));
    expect(frames.some((f) => f.vaulting)).toBe(true);
    for (const f of frames) expect(f.jets).toBe(f.vaulting);
  });

  it('the Glide: its end puts them out, its jump lights them again', () => {
    // The idle action ends the Glide in the update that starts it
    // (0x14530ea10 fires event 6 past its Duration, every update), so the
    // jump's entry is what they last for.
    const { legs, run } = standing(KUMO);
    legs.stepping.setJets(true);
    const frames = run(3, (t) => ({ jump: t < 0.1 }));
    expect(frames[0].spread).toBe(0);
    expect(frames[1].spread).toBe(500);
    const out = frames.findIndex((f) => !f.jets) * DT;
    const { turnOffTime } = chassisAnim(KUMO).groundJump;
    expect(Math.abs(out - turnOffTime)).toBeLessThan(2 * DT);
  });
});

it("a step's spread is read before the step ends", () => {
  const { legs, body, run } = standing();
  // The game's curves are worth the same at 0 and 1: one that is the phase.
  const key = (at: number): CurveKey => ({
    time: at,
    value: at,
    interpMode: 'RCIM_Linear',
    arriveTangent: 0,
    leaveTangent: 0,
  });
  Object.assign(body.settings.legs, {
    spreadOverStep: {
      ...body.settings.legs.spreadOverStep,
      keys: [key(0), key(1)],
    },
  });
  const ends: number[] = [];
  for (let i = 0, { right } = body.step; i < 240; i++) {
    run(DT, () => ({ forward: 1 }));
    const { WalkingSpread, Spread } = legs.properties!;
    // The footfall's own spread is in both.
    if (body.step.right !== right) ends.push((WalkingSpread - Spread) / 500);
    ({ right } = body.step);
  }
  expect(ends.length).toBeGreaterThan(2);
  for (const phase of ends) expect(phase).toBeGreaterThan(0.5);
});
