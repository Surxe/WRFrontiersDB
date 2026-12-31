/**
 * Branches of the dash, the Repulsor, Glide Thrusters, the fuel and the spawn
 * lock that no other test reached: each case fails when its branch is taken
 * out (D37, findings/rule-revert-check-2026-12-31.md). Some no chassis's data
 * reaches today; those run on made-up values, and say so.
 *
 * No recording (D31): the expected values are the game's code, at the address
 * each case names (build 5886399475557598571).
 */
import { describe, expect, it } from 'vitest';
import {
  parseDash,
  type DashAction,
  type DashData,
} from '../../src/scripts/movement/data/dash_ability';
import {
  parseMultiJump,
  type MultiJumpActionData,
  type MultiJumpData,
} from '../../src/scripts/movement/data/multi_jump_ability';
import {
  evalCurve,
  type RichCurve,
} from '../../src/scripts/movement/data/rich_curve';
import { f32, vec, ZERO, type Vec3 } from '../../src/scripts/movement/math/vec';
import {
  DashAbility,
  type DashActionState,
} from '../../src/scripts/movement/rules/abilities/dash';
import { GlideThrusters } from '../../src/scripts/movement/rules/abilities/multi_jump';
import { GameplayResource } from '../../src/scripts/movement/rules/fuel';
import { lateralDrag } from '../../src/scripts/movement/rules/lateral_drag';
import { yawVector } from '../../src/scripts/movement/rules/rotator';
import {
  chassisOn,
  FLOOR,
  glideRobot,
  type GlideRobot,
  LOKI,
  lokiOn,
  readTable,
  restingZ,
  settle,
} from './support/rules_fixture';

const DT = 1 / 60;
const X = vec(1, 0, 0);

const LOKI_DASH = parseDash(
  readTable('Ability'),
  readTable('CharacterModule'),
  LOKI
);
/** An action that does nothing for ever, on the ground and in the air. */
const IDLE: DashAction = {
  ...LOKI_DASH.actions[7],
  hasDuration: false,
  blocksAirControl: false,
};

/** A dash alone on Loki's movement, with changed data. */
function dashOf(
  data: Partial<DashData>,
  actions: Partial<DashAction>[],
  { air = false, fuel = 100 } = {}
) {
  const c = lokiOn([FLOOR], vec(0, 0, air ? 50000 : restingZ(0)));
  if (!air) settle(c);
  const tank = new GameplayResource(fuel, 0);
  const dash = new DashAbility(c, tank, {
    ...LOKI_DASH,
    ...data,
    actions: actions.map((a, index) => ({ ...IDLE, ...a, index })),
  });
  c.onMovementUpdated = (dt) => dash.tick(dt);
  const step = (held: boolean, input: Vec3 = ZERO, aim: Vec3 = X) => {
    dash.setInput(held);
    dash.aim = aim;
    c.performMovement(DT, input);
  };
  return { c, dash, tank, step };
}

/** One tick of action `a`, with the robot's velocity set to `v`. */
const tickAt = (
  r: ReturnType<typeof dashOf>,
  a: DashActionState,
  v: Vec3
): void => {
  r.c.velocity = v;
  a.tick(DT);
};

describe('a dash action (0x1452c2200, 0x1452c16d0)', () => {
  it('ends only while the robot moves along D', () => {
    const r = dashOf({}, [{ hasDuration: true, duration: 0.05 }]);
    r.step(true);
    const [a] = r.dash.actions;
    r.dash.remaining = f32(r.dash.initialDuration - 0.5); // 0.5 s in
    tickAt(r, a, vec(-100, 0, 0));
    expect(a.finished).toBe(false);
    tickAt(r, a, vec(0, 100, 0)); // across D is not along it
    expect(a.finished).toBe(false);
    tickAt(r, a, vec(100, 0, 0));
    expect(a.finished).toBe(true);
  });

  it('that has not started when its threshold is passed never does', () => {
    const r = dashOf({}, [
      { startDelay: 0.3, hasVelocityThreshold: true, velocityThreshold: 2000 },
    ]);
    r.step(true);
    const [a] = r.dash.actions;
    tickAt(r, a, vec(2100, 0, 0));
    expect([a.started, a.finished]).toEqual([false, true]);
  });

  // Every stored start impulse is straight up, and a dash that has one is a
  // ground dash with a level D: made-up values.
  it("turns its start impulse into D's frame", () => {
    const r = dashOf({}, [{ startImpulse: { x: 500, y: 100, z: 0 } }]);
    const v = r.c.velocity;
    r.step(true, ZERO, vec(0, 1, 0));
    expect(r.c.velocity.x - v.x).toBeCloseTo(-100, 6);
    expect(r.c.velocity.y - v.y).toBeCloseTo(500, 6);
  });

  it('forgets the time it waited when it ends, either way', () => {
    // 1: by its own duration, in its tick. 2: by the dash's end.
    const r = dashOf({ initialDuration: 0.5, minimumDuration: 0.5 }, [
      { hasDuration: true, duration: 0.05, minSpeedToStartAction: 1000 },
      { minSpeedToStartAction: 1000 },
    ]);
    r.step(true);
    for (let i = 0; i < 5; i++) r.step(false);
    const [own, end] = r.dash.actions;
    expect(own.wait).toBeGreaterThan(0.05);
    expect(end.wait).toBeGreaterThan(0.05);
    r.c.velocity = vec(2000, 0, 0);
    for (let i = 0; i < 10 && !own.finished; i++) r.step(false);
    expect([own.finished, own.wait]).toEqual([true, 0]);
    expect(end.started && !end.finished).toBe(true);
    expect(end.wait).toBeGreaterThan(0.05);
    for (let i = 0; i < 40 && r.dash.isActive; i++) r.step(false);
    expect([end.finished, end.wait]).toEqual([true, 0]);
  });
});

describe('the dash interrupt (0x1452fee90)', () => {
  // MinInterruptionAngle is the constructor's 180 on every chassis, which no
  // input exceeds: 90 here.
  const active = (seconds: number, input: Vec3) => {
    const r = dashOf(
      { minInterruptionAngle: 90, minimumDuration: 0.2, initialDuration: 1 },
      [{}]
    );
    r.step(true, X);
    for (let t = DT; t < seconds; t += DT) r.step(false, X);
    expect(r.dash.isActive).toBe(true);
    r.step(false, input);
    return r.dash.isActive;
  };

  it('ends the dash when the input turns past the angle', () => {
    expect(active(0.4, yawVector(100))).toBe(false);
    expect(active(0.4, yawVector(80))).toBe(true);
  });
  it('not before MinimumDuration', () => {
    expect(active(0.1, yawVector(100))).toBe(true);
  });
  it('not without input', () => {
    const r = dashOf({ minInterruptionAngle: 60, minimumDuration: 0.1 }, [{}]);
    r.step(true, X);
    for (let i = 0; i < 30; i++) r.step(false, ZERO);
    expect(r.dash.isActive).toBe(true);
  });
  it('never at the 180 degrees the game has', () => {
    const r = dashOf({ minimumDuration: 0.1 }, [{}]);
    expect(r.dash.data.minInterruptionAngle).toBe(180);
    r.step(true, X);
    for (let i = 0; i < 30; i++) r.step(false, vec(-1, 0, 0));
    expect(r.dash.isActive).toBe(true);
  });
});

describe('the dash as a whole', () => {
  it('runs its actions again the second time (0x1452c05d0)', () => {
    const r = dashOf({ initialDuration: 0.2, minimumDuration: 0.2 }, [
      { startImpulse: { x: 0, y: 0, z: 700 } },
    ]);
    const hop = () => {
      r.step(false);
      const vz = r.c.velocity.z;
      r.step(true);
      expect(r.dash.isActive).toBe(true);
      return r.c.velocity.z - vz;
    };
    expect(hop()).toBeCloseTo(700, 6);
    for (let i = 0; i < 90; i++) r.step(false);
    expect(r.c.isMovingOnGround()).toBe(true);
    expect(hop()).toBeCloseTo(700, 6);
  });

  it('asks for the lateral force after the actions ran (0x1453027d0)', () => {
    // A made-up sideways start impulse, which the force then opposes.
    const r = dashOf({}, [{ startImpulse: { x: 0, y: 600, z: 0 } }]);
    r.step(true);
    expect(r.dash.lastLateralForce.y).toBeCloseTo(-100 * 600 * DT, 3);
  });

  it('counts its cooldown from the start, past its own end (0x145300730)', () => {
    const r = dashOf({ initialDuration: 0.2, minimumDuration: 0.2 }, [{}]);
    r.step(true);
    let frames = 0;
    for (; frames < 200; frames++) {
      r.step(frames % 2 === 1); // a new press every other frame
      if (frames > 20 && r.dash.isActive) break;
    }
    expect(Math.abs(frames - 72)).toBeLessThanOrEqual(3);
  });

  it('stays Inactive while the fuel is short, a press waiting (0x145302160)', () => {
    const r = dashOf({}, [{}], { fuel: 10 });
    r.tank.add(-5); // needs 6
    for (let i = 0; i < 3; i++) r.step(false);
    for (let i = 0; i < 5; i++) {
      r.step(true);
      expect(r.dash.state).toBe('inactive');
    }
    r.tank.add(2);
    for (let i = 0; i < 2; i++) r.step(true);
    expect(r.dash.isActive).toBe(true);
  });
});

describe('Glide Thrusters: can start (0x1453157f0)', () => {
  const KUMO = 'BP_Module_Kumo_Chassis.0';
  const jump = (r: GlideRobot, held: boolean) =>
    r.update(DT, ZERO, { jump: held, dash: false, aim: X });

  it('a new robot waits DelayBetweenActions too', () => {
    const r = glideRobot(KUMO, [FLOOR], vec(0, 0, restingZ(0)));
    let frames = 0;
    while (r.glide.groundAction.uses === 0 && frames < 100) {
      jump(r, true);
      frames++;
    }
    // 0.5 s, and "more than": the 31st update or the one after.
    expect(frames).toBeGreaterThanOrEqual(31);
    expect(frames).toBeLessThanOrEqual(33);
  });

  it('a key held with too little fuel jumps when there is enough', () => {
    const r = glideRobot(KUMO, [FLOOR], vec(0, 0, restingZ(0)));
    for (let i = 0; i < 120; i++) jump(r, false);
    r.fuel.value = 3.9; // 4 needed: 0.125 s at 0.8 a second
    let frames = 0;
    while (r.glide.groundAction.uses === 0 && frames < 60) {
      jump(r, true);
      frames++;
    }
    expect(frames).toBe(8);
  });
});

describe('Glide Thrusters: the actions', () => {
  const KUMO = 'BP_Module_Kumo_Chassis.0';
  const curve = (value: number): RichCurve => ({
    keys: [
      {
        time: 0,
        value,
        interpMode: 'RCIM_Linear',
        arriveTangent: 0,
        leaveTangent: 0,
      },
    ],
    preInfinity: 'constant',
    postInfinity: 'constant',
    defaultValue: null,
  });
  /** Kumo's Glide alone on its movement, both actions changed. */
  const glideOf = (
    action: Partial<MultiJumpActionData>,
    data: Partial<MultiJumpData> = {},
    air = false
  ) => {
    const c = chassisOn(KUMO, [FLOOR], vec(0, 0, air ? 50000 : restingZ(0)));
    if (!air) settle(c);
    const own = parseMultiJump(
      readTable('Ability'),
      readTable('CharacterModule'),
      KUMO
    )!;
    const tank = new GameplayResource(100, 0);
    const glide = new GlideThrusters(c, tank, {
      ...own,
      ...data,
      groundAction: { ...own.groundAction, ...action },
      inAirAction: { ...own.inAirAction, ...action },
    });
    c.onMovementUpdated = (dt) => glide.tick(dt);
    const step = (held: boolean) => {
      glide.setInput(held);
      c.performMovement(DT, ZERO);
    };
    for (let i = 0; i < 40; i++) step(false);
    return { c, tank, glide, step };
  };

  // No chassis stores a charge limit, a start impulse or a drain while the
  // force lasts: made-up values.
  it('no more starts than NumCharges (0x1453157f0); a landing gives them back', () => {
    const r = glideOf({ numCharges: 2, fuelUsageOnStart: 1 }, {}, true);
    const press = () => {
      r.step(true);
      for (let i = 0; i < 60; i++) r.step(false);
      return r.glide.inAirAction.uses;
    };
    expect([press(), press(), press()]).toEqual([1, 2, 2]);
    r.c.walkingModeBlockers.clear();
    r.c.setMovementMode('walking');
    expect(r.glide.inAirAction.uses).toBe(0);
  });

  it('the start impulse, by the previous vertical speed (0x14530f380)', () => {
    const r = glideOf({
      startImpulse: curve(50000),
      continuousForce: curve(0),
    });
    r.step(true);
    expect(r.c.pendingImpulseToApply.z).toBe(500);
  });

  it('the fuel while an action runs (0x14530ea10)', () => {
    const r = glideOf({ fuelUsageOnStart: 0, fuelUsagePerSecond: 6 });
    r.step(true);
    for (let i = 0; i < 60; i++) r.step(false);
    // 24 updates of the ground action's 0.4 s.
    expect(100 - r.tank.value).toBeCloseTo(24 * 6 * DT, 3);
  });

  it("the force reads the previous update's vertical speed (0x14530ea10)", () => {
    const r = glideOf({}, {}, true);
    r.c.velocity = vec(0, 0, 0);
    const { continuousForce } = r.glide.inAirAction.data;
    r.step(true);
    for (let i = 0; i < 5; i++) {
      const before = r.c.velocity.z; // the end of the update before
      r.step(false);
      expect(r.c.velocity.z - before).toBeGreaterThan(20);
      expect(r.glide.lastForce).toBe(
        f32(evalCurve(continuousForce, f32(before))) / 100
      );
    }
  });

  it('is Inactive for DelayBetweenActions after a jump, then Ready (0x145337990)', () => {
    const r = glideOf({});
    r.step(true);
    r.step(false);
    let frames = 0;
    while (r.glide.state !== 'idle' && frames < 100) {
      r.step(false);
      frames++;
    }
    expect(Math.abs(frames - 30)).toBeLessThanOrEqual(2);
  });

  // Walking is blocked for 1.5 s and the longest action lasts 0.7, so no
  // landing finds one running today.
  it('a landing stops a running action and leaves Active (0x145322250)', () => {
    const r = glideOf({});
    r.glide.inAirAction.clear(); // as a landing just before the jump does
    r.step(true);
    expect(r.glide.state).toBe('active');
    expect(r.glide.groundAction.active).toBe(true);
    r.c.walkingModeBlockers.clear();
    r.c.setMovementMode('walking');
    expect(r.glide.state).toBe('inactive');
    expect(r.glide.groundAction.active).toBe(false);
    expect(r.glide.groundAction.elapsed).toBe(0);
  });
});

describe('the lateral drag (0x145580290)', () => {
  it('takes at most the whole sideways speed, however long the step', () => {
    const v = vec(1000, 200, 0);
    // Below 1 a share, above it all: Pneumatic Vault's weight is above.
    expect(lateralDrag(0.5, X, { x: 0, y: 1 }, v).y).toBeCloseTo(100, 6);
    expect(lateralDrag(0.5, X, { x: 0, y: 2 }, v).y).toBeCloseTo(200, 6);
    expect(lateralDrag(0.5, X, { x: 0, y: 9 }, v).y).toBeCloseTo(200, 6);
  });
});
