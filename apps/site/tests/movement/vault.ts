/**
 * Pneumatic Vault (4L-2): four legs' and Kernel's held Left Shift,
 * `USManeuverAbility`, ported from the static reads
 * (findings/static-4l-2026-12-15.md B, findings/4l-2-vault-2026-12-28.md)
 * and checked against the Q8 takes, Q7-ledgejumpdash and Decker's Q1.
 * Nothing here is tuned to the takes (D35).
 *
 * Fitted, and only what no take records: the pitch Q7-ledgejumpdash starts
 * at, on its reticle ranges alone (its mouse log gives every change after).
 *
 * Recordings (D31): file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-14-quad/Q8-Wshift-Kumo-13-1.mp4,
 * Q8-sideD-Kumo-13-1.mp4, Q8-shiftonly-Kumo-13-1.mp4,
 * Q7-ledgejumpdash-Kumo-13-1.mp4 and Q1-flat-Decker-1-1.mp4 in that folder.
 */
import { describe, expect, it } from 'vitest';
import {
  size2D,
  vec,
  ZERO,
  type Vec3,
} from '../../src/scripts/movement/math/vec';
import { parseVault } from '../../src/scripts/movement/data/vault_ability';
import {
  VAULT_HOLDER,
  type PneumaticVault,
} from '../../src/scripts/movement/rules/abilities/vault';
import type { RobotCharacter } from '../../src/scripts/movement/rules/robot_character';
import {
  DT,
  errors,
  HALF as H,
  KMH,
  READOUT_KMH,
  replay,
  TAKES,
  worst,
  type Replay,
} from './support/block_a';
import { firingRangeStart, hasCollisionExport } from './support/map_world';
import { readoutError } from './support/exact_replay';
import {
  box,
  chassisAbilities,
  FLOOR,
  restingZ,
  robotOf,
} from './support/rules_fixture';

const KUMO = 'BP_Module_Kumo_Chassis.0';
const W = vec(1, 0, 0);
const LEVEL_AIM = vec(1, 0, 0);

type VaultRobot = RobotCharacter & { readonly vault: PneumaticVault };

/** A chassis standing on the flat floor, or in the air at `z`. */
function robot(chassis = KUMO, z?: number, fuelMax?: number): VaultRobot {
  const r = robotOf(chassis, [FLOOR], vec(0, 0, z ?? restingZ(0)), { fuelMax });
  if (!r.vault) throw new Error(`${chassis}: no Pneumatic Vault`);
  if (z === undefined) run(r as VaultRobot, 30, { shift: false });
  return r as VaultRobot;
}

function run(
  r: VaultRobot,
  frames: number,
  {
    shift = true,
    input = ZERO,
    aim = LEVEL_AIM,
    jump = false,
  }: { shift?: boolean; input?: Vec3; aim?: Vec3; jump?: boolean } = {}
): void {
  for (let i = 0; i < frames; i++)
    r.update(DT, input, { jump, dash: shift, aim });
}

const vaultData = (name: string) => {
  const a = chassisAbilities(`BP_Module_${name}_Chassis.0`).find(
    (x) => x.kind === 'vault'
  );
  if (a?.kind !== 'vault') throw new Error(`${name}: no Vault`);
  return a.data;
};

describe('Pneumatic Vault data (Ability.json and the C++ defaults)', () => {
  it.each([
    // Chassis, push, exponent, top speed, drag X and Y.
    ['Kumo', 7500, 0.35, 3500, 100],
    ['Anansi', 10000, 0.5, 4000, 200],
    ['Nipper', 8800, 0.5, 3900, 200],
    ['Kernel', 9000, 0.5, 3800, 200],
    ['Norna', 9000, 0.5, 3400, 200],
    ['Spire', 9000, 0.5, 3400, 200],
  ])('%s', (name, push, power, top, drag) => {
    expect(vaultData(name)).toMatchObject({
      accelerationForce: push,
      compensationPower: power,
      maxVelocityHorizontal: top,
      dragCoefficientX: drag,
      dragCoefficientY: drag,
      levitationHeight: 200,
      dragDownForce: 6000,
      maxVelocityAbsolute: 10000,
      maxDurationInSeconds: 50,
      verticalAngleToFullImpulse: { min: 35, max: 45 },
      fuelUsagePerSecond: 3.5,
      minFuelRequired: 3,
    });
  });

  it('fails loudly on a field it cannot read', () => {
    expect(() => parseVault('x', { LevitationHeight: 'high' })).toThrow(
      /LevitationHeight: not a number/
    );
    expect(() =>
      parseVault('x', { MinMaxVerticalAngleToFullImpulse: {} })
    ).toThrow(/MinMaxVerticalAngleToFullImpulse/);
  });
});

describe('Pneumatic Vault against the code', () => {
  it('starts in Ready and runs from the press update: Falling, walking blocked, the 2D cap, fuel draining with regen on', () => {
    const r = robot();
    expect(r.vault.state).toBe('idle');
    const full = r.fuel.value;
    run(r, 1);
    expect(r.vault.isActive).toBe(true);
    expect(r.movement.isFalling()).toBe(true);
    expect(r.movement.walkingModeBlockers.list()).toEqual([VAULT_HOLDER]);
    expect(r.movement.maxSpeed2D).toBe(3500);
    expect(r.fuel.regenBlockers.active).toBe(false);
    run(r, 60);
    // The first update regenerates a full tank: nothing to add.
    expect(r.fuel.value).toBeCloseTo(full - 61 * DT * 3.5 + 60 * DT * 0.8, 3);
  });

  it('a release ends it: walking again at once on the floor, no cap', () => {
    const r = robot();
    run(r, 60, { input: W });
    run(r, 1, { shift: false, input: W });
    expect(r.vault.state).toBe('inactive');
    expect(r.movement.isMovingOnGround()).toBe(true);
    expect(r.movement.maxSpeed2D).toBeNull();
    expect(r.vault.direction).toEqual(ZERO);
  });

  it('is ready again 1.0 s after its end (measured on the HUD): a press before that waits for it', () => {
    const r = robot();
    run(r, 60, { input: W });
    run(r, 1, { shift: false, input: W });
    run(r, 58, { input: W });
    expect(r.vault.isActive).toBe(false);
    run(r, 4, { input: W });
    expect(r.vault.isActive).toBe(true);
  });

  it('starts below MinFuelRequired (only the HUD reads it), and at 0.1 fuel or less ends in the same update', () => {
    const r = robot();
    r.fuel.value = 1;
    run(r, 1);
    expect(r.vault.isActive).toBe(true);
    const empty = robot();
    empty.fuel.value = 0;
    run(empty, 1);
    expect(empty.vault.state).toBe('inactive');
  });

  it('an empty tank ends it, and the key held on does not start it again', () => {
    const r = robot(KUMO, undefined, 2);
    run(r, 60, { input: W });
    expect(r.vault.isActive).toBe(false);
    run(r, 120, { input: W });
    expect(r.vault.isActive).toBe(false);
    run(r, 1, { shift: false, input: W });
    run(r, 1, { input: W });
    expect(r.vault.isActive).toBe(true);
  });

  it('no move input: no direction, no movement', () => {
    const r = robot();
    run(r, 120);
    expect(r.vault.direction).toEqual(ZERO);
    expect(size2D(r.movement.velocity)).toBe(0);
  });

  it.each([
    ['Kumo', 3500],
    ['Anansi', 4000],
    ['Nipper', 3900],
    ['Kernel', 3800],
    ['Norna', 3400],
    ['Spire', 3400],
  ])('%s levels out just under its top speed', (name, top) => {
    const r = robot(`BP_Module_${name}_Chassis.0`, undefined, 100);
    run(r, 180, { input: W });
    const v = size2D(r.movement.velocity);
    expect(v).toBeLessThanOrEqual(top + 1e-6);
    expect(v).toBeGreaterThan(top * 0.995);
  });

  it('in a fall: aimed level or up it does not change the fall, aimed down it adds to it', () => {
    const fall = (shift: boolean, aim: Vec3): number => {
      const r = robot(KUMO, 40000);
      run(r, 60, { shift, aim, input: W });
      return r.movement.velocity.z;
    };
    const free = fall(false, LEVEL_AIM);
    // The lift is the start's hop alone, and only near a floor.
    expect(fall(true, LEVEL_AIM)).toBeCloseTo(free, 6);
    expect(fall(true, vec(1, 0, 1))).toBeCloseTo(free, 6);
    expect(fall(true, vec(1, 0, -1))).toBeLessThan(free - 3000);
  });

  it('caps the horizontal speed only', () => {
    const r = robot(KUMO, 90000);
    run(r, 150, { aim: vec(1, 0, -1), input: W });
    expect(size2D(r.movement.velocity)).toBeLessThanOrEqual(3500 + 1e-6);
    expect(r.movement.velocity.z).toBeLessThan(-9000);
  });

  it('pulls down while rising near a floor, but not within 1.5 s of a Glide jump', () => {
    const rise = (sinceJump: number): number => {
      const r = robot();
      r.glide!.sinceLastAction = sinceJump;
      run(r, 1);
      r.movement.velocity = vec(0, 0, 1000);
      run(r, 8);
      return r.movement.velocity.z;
    };
    expect(rise(10)).toBeLessThan(rise(0) - 50);
  });
});

/** Each fuel reading's distance (%) from the simulated rounded percentage
 * over f-5..f+2 (every 3rd frame is read; 2 more either side). */
const fuelErrors = (name: string, r: Replay, skip: number[] = []): number[] =>
  TAKES[name]
    .fuel!.filter(([f]) => f < r.fuel.length && !skip.includes(f))
    .map(([f, v]) => {
      const w = r.fuel.slice(Math.max(0, f - 5), f + 3).map(Math.round);
      return Math.min(...w.map((x) => Math.abs(x - v)));
    });

const FAR = vec(-90000, 0, 700.5);

describe('Kumo 13 on flat ground (Q8)', () => {
  it.each<[string, 'w' | 'a', number]>([
    ['Q8-Wshift-Kumo-13-1', 'w', 1.75],
    ['Q8-sideD-Kumo-13-1', 'a', 1.3],
  ])(
    '%s (%s): 61 to 126 in 0.5 s, held, and back to walking when the tank is empty, every readout within %s km/h',
    (name, key, found) => {
      const r = replay(name, [], FAR, { until: 1000 });
      const press = TAKES[name][key]![0][0];
      const e = errors(name, r, press);
      expect(e.length).toBeGreaterThan(180);
      expect(worst(e)).toBeLessThanOrEqual(found);
      expect(worst(e)).toBeLessThanOrEqual(READOUT_KMH);
      expect(Math.max(...r.kmh)).toBeCloseTo(125.7, 1);
      expect(worst(fuelErrors(name, r))).toBeLessThanOrEqual(1);
    }
  );

  it('Q8-shiftonly: no move input, no movement; 14.1 %/s', () => {
    const name = 'Q8-shiftonly-Kumo-13-1';
    const r = replay(name, [], FAR);
    expect(size2D(r.session.movement.velocity)).toBe(0);
    // Over the hold (the clip opens and ends with a W tap): the drop off
    // the floor hover (2 cm), then nothing.
    expect(Math.max(...r.kmh.slice(52, 700))).toBeLessThan(4);
    expect(worst(fuelErrors(name, r))).toBeLessThanOrEqual(1);
    expect((r.fuel[120] - r.fuel[420]) / 5).toBeCloseTo(14.2, 1);
  });
});

describe.skipIf(!hasCollisionExport)("Decker's Vault (Q1)", () => {
  it('on the Firing Range lane from its spawn: 137 km/h, and the slowdown after it, every readout within 0.45 km/h', () => {
    // The tank empties over a raised strip of the lane, so the robot falls
    // for 12 frames before it brakes; on a flat floor the slowdown comes
    // that much early (6.7 km/h off).
    const name = 'Q1-flat-Decker-1-1';
    const start = firingRangeStart();
    const r = replay(name, start, start.spawn, { until: 760 });
    // 366 to 375 read 135 and 138, a flicker the lane does not give.
    const e = errors(name, r, 376, 760);
    expect(e.length).toBeGreaterThan(20);
    expect(worst(e)).toBeLessThanOrEqual(0.45);
    expect(worst(errors(name, r, 302, 375))).toBeLessThanOrEqual(READOUT_KMH);
    expect(r.kmh[390]).toBeCloseTo(3800 * KMH, 0);
    // OCR misreads: 342 (89 between 85s), 573 (7 between 3 and 4).
    expect(worst(fuelErrors(name, r, [342, 573]))).toBeLessThanOrEqual(1);
  });
});

describe('Kumo 13 off the 110 m ledge with the Vault aimed down (Q7-ledgejumpdash)', () => {
  // G1's ledge (rules/firing_range.ts), 11065 cm, ending at x = 0.
  const LEDGE = 11065;
  const name = 'Q7-ledgejumpdash-Kumo-13-1';
  const ledgeRun = () =>
    replay(
      name,
      [box([-H, -H, 0], [0, H, LEDGE])],
      vec(-3000, 0, LEDGE + 700.5),
      { pitch0: -22, until: 350 }
    );

  it('the start pitch, -22 degrees: every reticle range over the open floor within 0.1 m', () => {
    const r = ledgeRun();
    const e = TAKES[name]
      .range!.filter(([f]) => f >= 240 && f <= 318)
      .map(([f, v]) => readoutError(r.range, f, v));
    expect(e.length).toBeGreaterThan(20);
    expect(worst(e)).toBeLessThanOrEqual(0.1);
  });

  it('the speed follows from it: 75 to 404 km/h', () => {
    const r = ledgeRun();
    const push = errors(name, r, 120, 291);
    expect(push.length).toBeGreaterThan(45);
    expect(worst(push)).toBeLessThanOrEqual(0.25);
    // From 10000 cm/s (MaxVelocityAbsolute, 360 km/h) there is no push: the
    // frame it stops on decides the last impulse (up to 6 km/h). Worst 2.6
    // in the HUD's quantity (2.2 against the stored velocity, which the HUD
    // does not show).
    const fall = errors(name, r, 294, 332);
    expect(fall.length).toBeGreaterThan(8);
    expect(worst(fall)).toBeLessThanOrEqual(2.6);
    expect(worst(fuelErrors(name, r))).toBeLessThanOrEqual(1);
  });

  it('on the floor the 2D cap leaves the horizontal speed: the take reads 120', () => {
    const r = ledgeRun();
    expect(r.kmh[345]).toBeGreaterThan(115);
    expect(r.kmh[345]).toBeLessThanOrEqual(126.1);
  });
});
