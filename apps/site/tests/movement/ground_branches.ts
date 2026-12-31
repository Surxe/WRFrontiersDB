/**
 * Branches of the ground, wall and air rules that no other test reached: each
 * case fails when its branch is taken out (D37,
 * findings/rule-revert-check-2026-12-31.md). Most act for one update, so they
 * are asked of the function or of that update, not of a take.
 *
 * No recording (D31): the expected values are the game's code, at the address
 * each case names (build 5886399475557598571).
 */
import { describe, expect, it } from 'vitest';
import { HitResult } from '../../src/scripts/movement/engine/hit';
import {
  f32,
  scale,
  size2D,
  vec,
  ZERO,
  type Vec3,
} from '../../src/scripts/movement/math/vec';
import {
  applyFriction,
  desiredYaw,
  slopeAngle,
} from '../../src/scripts/movement/rules/ground_velocity';
import { wheelFriction } from '../../src/scripts/movement/rules/monowheel';
import {
  blendForMobility,
  MovementProperties,
} from '../../src/scripts/movement/rules/movement_properties';
import { orientToMovement } from '../../src/scripts/movement/rules/rotation';
import {
  normalizeAxis,
  yawOf,
  yawVector,
} from '../../src/scripts/movement/rules/rotator';
import type { TunedCharacterMovement } from '../../src/scripts/movement/rules/tuned_movement';
import {
  box,
  chassisOn,
  FLOOR,
  LOKI,
  lokiOn,
  lokiProperties,
  ramp,
  restingZ,
  settle,
  wall,
} from './support/rules_fixture';

const DT = 1 / 60;
const KUMO = 'BP_Module_Kumo_Chassis.0';
const HELIOS = 'BP_Module_Helios_Chassis.0';
const X = vec(1, 0, 0);
const BACK = vec(-1, 0, 0);

const on = (
  id: string,
  hulls: Parameters<typeof lokiOn>[0] = []
): TunedCharacterMovement => {
  const c = chassisOn(id, [FLOOR, ...hulls], vec(0, 0, restingZ(0)));
  settle(c);
  return c;
};
const move = (c: TunedCharacterMovement, v: Vec3): TunedCharacterMovement => {
  c.velocity = v;
  c.lastUpdateVelocity = v;
  return c;
};
const blocked = (startPenetrating = false): HitResult => {
  const hit = new HitResult(0.5);
  hit.blockingHit = true;
  hit.startPenetrating = startPenetrating;
  hit.normal = hit.impactNormal = vec(0, 0, 1);
  return hit;
};

describe('forwards or backwards (0x145590cb0)', () => {
  it('the 500 cm/s are the 3D speed', () => {
    const c = move(on(LOKI), vec(-400, 0, -400));
    // 566 cm/s, backwards; the input is 80 degrees off that.
    const d = desiredYaw(c, yawVector(100));
    expect(d.sign).toBe(-1);
    expect(d.angle).toBeCloseTo(-80, 9);
  });

  it('a velocity exactly across the body is neither (FMath::Sign)', () => {
    const c = move(on(LOKI), vec(0, 900, 0));
    const d = desiredYaw(c, X);
    expect(Math.abs(d.sign)).toBe(0);
    expect(size2D(d.facing)).toBe(0);
    // With no facing to steer from, the update has no acceleration.
    c.performMovement(DT, X);
    expect(size2D(c.acceleration)).toBe(0);
    expect(c.yaw).toBe(0);
  });
});

describe('the body and a velocity across it (0x1455883a0)', () => {
  // `0 < sign` faces the acceleration; a sign of 0 or -1 faces away.
  it.each([
    [1, 0],
    [0, 180],
  ])('a forward speed of %i cm/s: target %i', (x, target) => {
    const c = move(on(LOKI), vec(x, 900, 0));
    c.acceleration = vec(1000, 0, 0);
    const to = orientToMovement(c, 0, 3, DT).target;
    expect(Math.abs(normalizeAxis(to))).toBeCloseTo(target, 9);
  });
});

describe('the slope angle (0x1455934c0)', () => {
  const rise = Math.tan((20 * Math.PI) / 180) * 20000;
  const RAMP = ramp(-20000, 0, -5000, 5000, rise, 0, -1000);
  it.each([
    ["two legs: the last update's velocity", LOKI, 20],
    ["four legs: the last update's velocity", KUMO, 20],
    ['the monowheel: the current one', HELIOS, -20],
  ])('%s', (_, id, angle) => {
    const c = chassisOn(
      id,
      [FLOOR, RAMP],
      vec(-12000, 0, restingZ(rise * 0.6) + 300)
    );
    settle(c, 1);
    expect(c.isMovingOnGround()).toBe(true);
    c.velocity = vec(1500, 0, 0); // down
    c.lastUpdateVelocity = vec(-1500, 0, 0); // up
    expect(slopeAngle(c)).toBeCloseTo(angle, 3);
  });
});

describe("the desired-yaw factor and the last move's saved hit (0x145588317)", () => {
  /** The factor of one update at 900 cm/s, the input 90 degrees off, on a
   * curve of 0.8: it is 1 at every angle on each drivable two- and
   * four-legged chassis, so there the skip changes nothing today. */
  const curve = f32(0.8);
  const factor = (id: string, saved: HitResult | null) => {
    const c = move(on(id), vec(900, 0, 0));
    c.lastMoveHit = saved;
    c.properties.speedFactorForDesiredYaw = (a) =>
      Math.abs(a) > 89 ? curve : 1;
    c.performMovement(DT, vec(0, 1, 0));
    return c.speedFactor;
  };

  it.each([LOKI, KUMO])('%s: a blocking hit skips it', (id) => {
    expect(factor(id, blocked())).toBe(1);
  });
  it.each([LOKI, KUMO])(
    '%s: none, or one that began inside, does not',
    (id) => {
      for (const saved of [null, new HitResult(1), blocked(true)])
        expect(factor(id, saved)).toBe(curve);
    }
  );
  it('the monowheel never skips it', () => {
    expect(factor(HELIOS, blocked())).toBe(curve);
  });
});

describe('a falling move and the saved hit (0x145598800)', () => {
  const falling = (): TunedCharacterMovement => {
    const c = lokiOn([FLOOR], vec(0, 0, 50000));
    expect(c.isFalling()).toBe(true);
    return c;
  };

  it('a blocking hit is saved twice; a clear move resets the first copy only', () => {
    const c = lokiOn([FLOOR], vec(0, 0, 1500));
    c.moveUpdatedComponent(vec(0, 0, -5000), true, new HitResult(1));
    expect(c.lastMoveHit!.blockingHit).toBe(true);
    expect(c.lastFallingHit!.blockingHit).toBe(true);
    c.moveUpdatedComponent(vec(0, 0, 1000), true, new HitResult(1));
    expect(c.lastMoveHit!.blockingHit).toBe(false);
    expect(c.lastFallingHit!.blockingHit).toBe(true);
  });

  it('a move without a hit result resets it too', () => {
    const c = falling();
    c.lastMoveHit = blocked();
    c.moveUpdatedComponent(vec(0, 0, 10), true);
    expect(c.lastMoveHit.blockingHit).toBe(false);
  });

  it("the body's turn is such a move; without a turn the hit stays", () => {
    const c = falling();
    // The update's own move is clear, so save a hit after it.
    c.onPhysicsRotation = null;
    const turn = (yaw: number, v: Vec3) => {
      c.setYaw(yaw);
      c.velocity = v;
      const physFalling = c.physFalling.bind(c);
      c.physFalling = (...args) => {
        physFalling(...args);
        c.lastMoveHit = blocked();
      };
      c.performMovement(DT, ZERO);
      c.physFalling = physFalling;
      return c.lastMoveHit!.blockingHit;
    };
    expect(turn(0, vec(1000, 0, 0))).toBe(true);
    expect(turn(90, vec(1000, 0, 0))).toBe(false);
  });

  it('on the ground the turn leaves it alone', () => {
    const c = on(LOKI);
    c.lastMoveHit = blocked();
    c.turnBody(30);
    expect(c.lastMoveHit.blockingHit).toBe(true);
  });
});

describe('the forced turn', () => {
  const mid = (input: Vec3 = BACK) => {
    const c = move(on(LOKI), vec(-2000, 0, 0));
    c.performMovement(DT, input);
    return c;
  };

  it('does not start when the input turns forwards (0x145586d20)', () => {
    expect(mid().forcedTurn).toBe(true);
    // Straight ahead is 180 degrees off the way it rolls: past 110, so the
    // sign flips to forwards.
    expect(mid(X).forcedTurn).toBe(false);
  });

  it('goes on without input (0x145587ec0)', () => {
    const c = mid();
    let ticks = 1;
    while (c.forcedTurn && ticks < 60) {
      c.performMovement(DT, ZERO);
      if (c.forcedTurn) {
        expect(size2D(c.acceleration)).toBeGreaterThan(100);
        expect(normalizeAxis(yawOf(c.acceleration) + 177)).toBeCloseTo(0, 6);
      }
      ticks++;
    }
    // As with the key held: 177 degrees at 6 an update, and the one after.
    expect(ticks).toBe(31);
  });

  it('ends when the movement mode changes (0x14559acb0)', () => {
    const c = mid();
    c.performMovement(DT, BACK);
    expect(c.forcedTurnRotationRatio).toBeGreaterThan(0);
    c.setMovementMode('walking'); // no change
    expect(c.forcedTurn).toBe(true);
    c.setMovementMode('falling');
    expect(c.forcedTurn).toBe(false);
    expect(c.forcedTurnRotationRatio).toBe(0);
  });
});

describe('the velocity on the ground (0x145582780)', () => {
  it('the emergency deceleration stops at zero (0x14557b6c0)', () => {
    const c = move(on(LOKI), vec(10, 0, 0));
    const accel = c.getMaxAcceleration();
    // 3000 cm/s2 would take 50 from the 10.
    expect(c.properties.emergencyDecelerationAtAngle(180) * DT).toBe(50);
    c.performMovement(DT, BACK);
    expect(c.velocity.x).toBeCloseTo(-accel * DT, 3);
  });

  it('a long update takes no more than the sideways speed (0x145580290)', () => {
    const c = move(on(LOKI), vec(1000, 200, 0));
    c.acceleration = ZERO;
    applyFriction(c, 1); // 1.8 per second for a second: clamped to 1
    expect(c.velocity.x).toBeCloseTo(1000, 9);
    expect(c.velocity.y).toBeCloseTo(0, 9);
  });

  it("on legs the friction leaves what goes the body's way alone", () => {
    // V - |V| x forward is what it weighs. No legged tier has friction along
    // the body (X), where that would show: a made-up one.
    const c = move(on(LOKI), vec(1000, 0, 0));
    Object.defineProperty(c.properties, 'frictionVector', {
      value: { x: 0.5, y: 0 },
    });
    c.acceleration = ZERO;
    applyFriction(c, 1);
    expect(c.velocity.x).toBeCloseTo(1000, 9);
  });

  it('half a stick holds half the top speed (item 5)', () => {
    const c = on(LOKI);
    for (let i = 0; i < 600; i++) c.performMovement(DT, vec(0.5, 0, 0));
    expect(size2D(c.velocity)).toBeCloseTo(
      0.5 * c.properties.maxWalkingSpeed,
      1
    );
  });

  it('the air limit keeps the last ground factor (0x145591c12)', () => {
    const c = lokiOn([FLOOR], vec(0, 0, 50000));
    c.speedFactor = 0.5;
    expect(c.getMaxSpeed()).toBe(f32(f32(c.properties.maxFallingSpeed) * 0.5));
    // Only the ground's CalcVelocity writes the factor.
    c.performMovement(DT, X);
    expect(c.speedFactor).toBe(0.5);
  });
});

describe('the wall-hit slowdown (0x1455969e0)', () => {
  const TOP = 3222.2222;
  /** Loki at top speed along +X until it is slowed (or 200 updates). */
  const run = (
    hulls: Parameters<typeof lokiOn>[0],
    stepHeight?: number,
    input = X
  ) => {
    const c = move(on(LOKI, hulls), vec(TOP, 0, 0));
    if (stepHeight !== undefined) c.params.maxStepHeight = stepHeight;
    for (let i = 0; i < 200 && !c.lastWallHit; i++)
      c.performMovement(DT, input);
    return c;
  };

  // StepUp refuses with no step height, so the robot slides: the slide's own
  // hit blocks nothing, and StepUp has not set bJustTeleported.
  it("a slide: the first sweep's hit counts, and the slowed velocity stays", () => {
    const c = run([wall([4000, 0, 0], 40000, 400, 3000, 45)], 0);
    const hit = c.lastWallHit!;
    expect(hit).not.toBeNull();
    expect(hit.angle).toBeCloseTo(45, 4);
    expect(size2D(c.velocity)).toBeCloseTo(hit.speedAfter, 9);
  });

  it('a step onto a 3 m box, the key held, slows nothing', () => {
    const c = run([box([4000, -20000, -10], [90000, 20000, 300])]);
    expect(c.location.x).toBeGreaterThan(5000);
    expect(c.location.z).toBeGreaterThan(restingZ(290));
    expect(c.lastWallHit).toBeNull();
    expect(size2D(c.velocity)).toBeGreaterThan(TOP - 5);
  });

  it("on a box's corner the angle is Hit.Normal's, not the face's", () => {
    // The capsule (radius 600) meets the corner 300 to its side: 30 degrees.
    const c = run([box([4000, 300, -10], [9000, 9000, 5000])], 0);
    expect(c.lastWallHit!.angle).toBeCloseTo(30, 1);
  });

  it('does not turn a robot in a forced turn', () => {
    const c = on(LOKI, [wall([-4000, 0, 0], 40000, 400, 3000, 45)]);
    move(c, vec(-2500, 0, 0));
    c.params.maxStepHeight = 0;
    c.location = vec(-2750, 0, c.location.z);
    let turned = 0;
    let turning = false;
    for (let i = 0; i < 25 && !c.lastWallHit; i++) {
      turning = c.forcedTurn;
      const yaw = c.yaw;
      c.performMovement(DT, BACK);
      turned = Math.abs(normalizeAxis(c.yaw - yaw));
    }
    expect(c.lastWallHit).not.toBeNull();
    expect(turning).toBe(true);
    // Only the forced turn's own 360 deg/s.
    expect(turned).toBeCloseTo(6, 3);
  });

  it('uses the curve keyed nearest the top speed, above it too', () => {
    // 3400: 3500 is 100 away, 3000 is 400.
    expect(lokiProperties(null, 3400).wallHitCurveKey()).toBe(3500);
  });

  it('a slide that ends inside something counts as a teleport', () => {
    const c = move(on(LOKI), vec(1000, 0, 0));
    c.justTeleported = false;
    c.safeMoveUpdatedComponent = (_, hit) => {
      hit.copyFrom(blocked(true));
      return false;
    };
    c.slideAlongSurface = () => 0;
    c.moveAlongFloor(c.velocity, DT, null);
    expect(c.justTeleported).toBe(true);
  });
});

describe("the monowheel's MoveAlongFloor (static-mw1 B)", () => {
  it('a step-up clears the saved hit, and leaves no ground move', () => {
    const c = move(
      on(HELIOS, [wall([1000, 0, 0], 40000, 400, 3000, 90)]),
      scale(yawVector(45), 2000)
    );
    let stepped = false;
    const stepUp = c.stepUp.bind(c);
    c.stepUp = (...args) => (stepped = stepUp(...args));
    for (let i = 0; i < 60 && !stepped; i++) c.performMovement(DT, ZERO);
    expect(stepped).toBe(true);
    expect(c.lastMoveHit!.blockingHit).toBe(false);
    expect(size2D(c.groundMoveVelocity)).toBe(0);
  });

  it('does not move in an update of 0.1 ms or less', () => {
    for (const [id, moves] of [
      [HELIOS, false],
      [LOKI, true],
    ] as const) {
      const c = move(on(id), vec(1000, 0, 0));
      const x = c.location.x;
      c.moveAlongFloor(c.velocity, f32(1e-4), null);
      expect(c.location.x > x).toBe(moves);
    }
  });
});

describe('tuning and state', () => {
  it("Mobility past the type's maximum counts as the maximum (0x145521f40)", () => {
    const { type } = lokiProperties();
    const top = type.maxMobility!;
    expect(blendForMobility(type, top + 40)).toEqual(
      blendForMobility(type, top)
    );
    expect(blendForMobility(type, -5)).toEqual(blendForMobility(type, 0));
  });

  it("a tier without the field takes the constructor's value (0x14550aef0)", () => {
    const own = lokiProperties();
    const tiers = own.type.tiers.map((t) => ({
      ...t,
      maxAngleToMoveForwards: null,
      maxAngleToMoveForwardsFalling: null,
      fallingAcceleration: null,
    }));
    const p = new MovementProperties(
      { ...own.type, tiers },
      own.blend,
      own.maxWalkingSpeed
    );
    expect(p.maxAngleToMoveForwards).toBe(120);
    expect(p.maxAngleToMoveForwardsFalling).toBe(100);
    expect(p.fallingAcceleration).toBe(1000);
  });

  // Helios's own tiers (2 and 3) have none; the lowest has 0.25.
  it("the wheel's friction along its own axis (0x145583250)", () => {
    const loss = wheelFriction(1, X, { x: 0.25, y: 2 }, vec(1000, 0, 0));
    expect(loss.x).toBeCloseTo(1000 * (1 - Math.exp(-0.25)), 3);
    expect(loss.y).toBeCloseTo(0, 9);
  });

  it('blocked input is still used in the air (0x145589150)', () => {
    const c = lokiOn([FLOOR], vec(0, 0, 50000));
    c.movementInputBlockers.add('test');
    c.performMovement(DT, X);
    expect(c.acceleration.x).toBeGreaterThan(1000);
  });

  it('a teleport forgets the last velocity', () => {
    const c = move(on(LOKI), vec(1000, 0, 0));
    c.performMovement(DT, X);
    c.teleport(vec(0, 0, restingZ(0)));
    expect(c.lastUpdateVelocity).toEqual(ZERO);
    expect(c.delegateLastUpdateVelocity).toEqual(ZERO);
  });

  it('SetMovementMode refuses Walking while it is blocked (0x1455a2d00)', () => {
    const c = lokiOn([FLOOR], vec(0, 0, 50000));
    c.walkingModeBlockers.add('test');
    c.setMovementMode('walking');
    expect(c.isFalling()).toBe(true);
    c.walkingModeBlockers.remove('test');
    c.setMovementMode('walking');
    expect(c.isMovingOnGround()).toBe(true);
  });
});

describe('the body in the air (0x1455883a0)', () => {
  it('past MaxAngleToMoveForwardsFalling it faces away from the velocity', () => {
    const c = chassisOn(HELIOS, [FLOOR], vec(0, 0, 50000));
    const limit = c.properties.maxAngleToMoveForwardsFalling;
    expect(limit).toBeGreaterThan(90);
    expect(limit).toBeLessThan(170);
    const turn = (off: number) => {
      c.setYaw(0);
      c.velocity = scale(yawVector(off), 1000);
      c.performMovement(DT, ZERO);
      return c.yaw;
    };
    expect(turn(limit - 5)).toBeGreaterThan(0);
    expect(turn(limit + 5)).toBeLessThan(0);
  });
});
