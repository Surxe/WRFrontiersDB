/**
 * Three ground rules every chassis shares, checked on the single update they
 * act in (D37): the velocity after a step-up, and the first and last update
 * of a forced turn. Whole takes hide them
 * (findings/hud-speed-and-port-corrections-2026-12-28.md).
 *
 * No recording (D31): no take has a speed readout at such an update. The
 * expected values are the game's code: `0x1455969e0`, `0x145587ec0`,
 * `0x1455883a0`.
 */
import { describe, expect, it } from 'vitest';
import type { HullCollider } from '../../src/scripts/movement/collision/exact/colliders';
import {
  addScaled,
  dot,
  safeNormal,
  scale,
  size,
  size2D,
  vec,
  ZERO,
  type Vec3,
} from '../../src/scripts/movement/math/vec';
import { STEP_UP_DELTA_Z } from '../../src/scripts/movement/rules/move_along_floor';
import { applyFriction } from '../../src/scripts/movement/rules/ground_velocity';
import {
  normalizeAxis,
  yawVector,
} from '../../src/scripts/movement/rules/rotator';
import type { TunedCharacterMovement } from '../../src/scripts/movement/rules/tuned_movement';
import { loadExactTake, replay } from './support/exact_replay';
import { hasCollisionExport } from './support/map_world';
import {
  box,
  chassisOn,
  FLOOR,
  LOKI,
  restingZ,
  settle,
  wall,
} from './support/rules_fixture';

const KUMO = 'BP_Module_Kumo_Chassis.0';
const KERNEL = 'BP_Module_Kernel_Chassis.0';
const HELIOS = 'BP_Module_Helios_Chassis.0';
const CHASSIS = [
  ['two legs (Loki)', LOKI],
  ['four legs (Kumo)', KUMO],
  ['Kernel', KERNEL],
  ['the monowheel (Helios)', HELIOS],
] as const;
const RATES = [30, 60];
const each = CHASSIS.flatMap(([label, id]) =>
  RATES.map((hz) => ({ label, id, hz }))
);

const on = (id: string, hulls: HullCollider[] = []): TunedCharacterMovement => {
  const c = chassisOn(id, [FLOOR, ...hulls], vec(0, 0, restingZ(0)));
  settle(c);
  return c;
};

/** Coast at `yaw` until a step-up succeeds: the velocity MoveAlongFloor was
 * given on that update, what it left, and how far the foot rose. */
function firstStepUp(c: TunedCharacterMovement, hz: number, yaw = 0) {
  let stepped = false;
  let seen: { before: Vec3; after: Vec3; rise: number } | null = null;
  const stepUp = c.stepUp.bind(c);
  c.stepUp = (...args) => {
    const up = stepUp(...args);
    stepped ||= up;
    return up;
  };
  const move = c.moveAlongFloor.bind(c);
  c.moveAlongFloor = (...args) => {
    const before = c.velocity;
    const z = c.location.z;
    move(...args);
    if (stepped && !seen)
      seen = { before, after: c.velocity, rise: c.location.z - z };
  };
  c.setYaw(yaw);
  c.velocity = scale(yawVector(yaw), 0.95 * c.properties.maxWalkingSpeed);
  // No input: the wall-hit slowdown, which writes the velocity too, needs one.
  for (let i = 0; i < 2 * hz && !seen; i++) c.performMovement(1 / hz, ZERO);
  expect(c.lastWallHit).toBeNull();
  expect(seen).not.toBeNull();
  return seen as unknown as { before: Vec3; after: Vec3; rise: number };
}

describe.each(each)('a step-up keeps the velocity: $label, $hz fps', (t) => {
  // The sweep forward is deflected here, so stock's displacement over time
  // would turn and shorten the velocity.
  it.each([30, 45, 60])(
    'coasting into a wall %i degrees from its normal',
    (angle) => {
      const c = on(t.id, [wall([1000, 0, 0], 40000, 400, 3000, 90)]);
      const { before, after } = firstStepUp(c, t.hz, angle);
      expect(size2D(before)).toBeGreaterThan(1000);
      expect(after).toEqual(before);
    }
  );

  // Nothing deflects the step here: stock gives the same velocity but for
  // rounding, which the exact comparison sees.
  it.each([0, 35])('onto a 4 m box, %i degrees from head-on', (angle) => {
    const c = on(t.id, [box([700, -20000, -10], [40000, 20000, 400])]);
    const { before, after, rise } = firstStepUp(c, t.hz, angle);
    expect(rise).toBeGreaterThan(STEP_UP_DELTA_Z);
    expect(after).toEqual(before);
  });
});

/**
 * One of the large ones on a real map: after its flight Siren coasts into the
 * far building at about 98 km/h, 7 degrees off its normal. The step-up keeps
 * the velocity, so the next update's slide turns nearly all of it along the
 * wall (ComputeSlideVector keeps the move's length); with stock's step-up
 * velocity it went on at 81. Past the take's last speed readout (959).
 */
describe.runIf(hasCollisionExport)(
  'TECH-repramp-Siren-13-1 at the far building',
  () => {
    it('slides on along the wall at 95.7 km/h, not 81', () => {
      const run = replay(loadExactTake('TECH-repramp-Siren-13-1'), {
        robot: {
          chassisId: 'BP_Module_Siren_Chassis.0',
          torsoId: 'BP_Module_Wyrm_Torso.0',
        },
        frames: 1550,
      });
      expect(run.kmh[1541]).toBeCloseTo(97.6, 0);
      expect(run.moved[1543]).toBeCloseTo(95.7, 0);
      // From there only the braking: under 4 km/h an update.
      for (let f = 1542; f < 1550; f++)
        expect(run.kmh[f - 1] - run.kmh[f]).toBeLessThan(4);
    });
  }
);

/** Moving backwards above the forced turn's speed, input 30 degrees off
 * straight back: neither the turn's direction (-177) nor the body's. */
const INPUT = yawVector(150);
const backwards = (id: string) => {
  const c = on(id);
  const from = c.properties.forcedTurnSpeedThreshold;
  c.velocity = vec(-1.02 * from, 0, 0);
  c.lastUpdateVelocity = c.velocity;
  return c;
};

describe.each(each)("a forced turn's first update: $label, $hz fps", (t) => {
  it("keeps the input's acceleration; the turn's direction applies from the next", () => {
    const c = backwards(t.id);
    const max = c.getMaxAcceleration();
    c.performMovement(1 / t.hz, INPUT);
    expect(c.forcedTurn).toBe(true);
    // The input's own size too: the component's MaxAcceleration, not the
    // curve's, may scale it.
    expect(dot(safeNormal(c.acceleration), INPUT)).toBeCloseTo(1, 9);
    expect(size(c.acceleration)).toBeCloseTo(max, 2);
    c.performMovement(1 / t.hz, INPUT);
    expect(dot(safeNormal(c.acceleration), c.forcedTurnDir)).toBeCloseTo(1, 9);
  });

  // Kumo's threshold is its top speed, where the braking runs as well.
  it.skipIf(t.id === KUMO)('adds that acceleration to the velocity', () => {
    const c = backwards(t.id);
    const a = scale(INPUT, c.getMaxAcceleration());
    const start = c.velocity;
    c.performMovement(1 / t.hz, INPUT);
    // The rest of the update, on a second robot already in the turn.
    const rest = backwards(t.id);
    rest.startForcedTurn(c.forcedTurnDir);
    rest.acceleration = a;
    rest.velocity = addScaled(start, a, Math.fround(1 / t.hz));
    applyFriction(rest, Math.fround(1 / t.hz));
    const flat = rest.properties.accelerationAtPitch(0) / t.hz;
    const expected = addScaled(rest.velocity, safeNormal(rest.velocity), flat);
    expect(c.velocity.x).toBeCloseTo(expected.x, 1);
    expect(c.velocity.y).toBeCloseTo(expected.y, 1);
  });
});

describe("a forced turn's last update", () => {
  /** Turn until the update before the last; `change` acts between the two. */
  const last = (
    id: string,
    hz: number,
    change?: (c: TunedCharacterMovement) => void
  ) => {
    const c = backwards(id);
    c.performMovement(1 / hz, INPUT);
    const facing = (): number =>
      Math.abs(
        normalizeAxis(
          c.yaw -
            Math.atan2(c.forcedTurnDir.y, c.forcedTurnDir.x) * (180 / Math.PI)
        )
      );
    for (let i = 0; i < 120 && facing() > 1e-3; i++)
      c.performMovement(1 / hz, INPUT);
    expect(c.forcedTurn).toBe(true);
    change?.(c);
    const yaw = c.yaw;
    c.performMovement(1 / hz, INPUT);
    expect(c.forcedTurn).toBe(false);
    return Math.abs(normalizeAxis(c.yaw - yaw));
  };

  // So the turn allowance has nothing to act on, scaled or not: on a ground
  // update in the turn the acceleration is always the turn's direction, and
  // past 110 degrees the new target flips to the side the body faces, even
  // with the velocity thrown the other way.
  it.each(each.filter(({ id }) => id !== HELIOS))(
    '$label, $hz fps: the body already faces its target',
    ({ id, hz }) => {
      expect(last(id, hz)).toBeLessThan(1e-3);
      expect(
        last(id, hz, (c) => {
          c.velocity = scale(c.forcedTurnDir, -1500);
        })
      ).toBeLessThan(1e-3);
    }
  );

  // The monowheel never flips (limit 180): thrown the other way it turns
  // back, by the forced turn's whole allowance. Scaled, the 540 deg/s cap
  // would hold it to 9 degrees at 60 fps.
  it.each(RATES)(
    'the monowheel, thrown back, %i fps: turns by the unscaled allowance',
    (hz) => {
      const rate = chassisOn(HELIOS, [FLOOR], vec(0, 0, restingZ(0))).properties
        .movingForcedTurnRate;
      expect(
        last(HELIOS, hz, (c) => {
          c.velocity = scale(c.forcedTurnDir, -1200);
        })
      ).toBeCloseTo(rate / hz, 2);
    }
  );
});
