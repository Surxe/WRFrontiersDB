/**
 * The pilot talents that move the robot or reach a gear, each on the
 * chassis types it applies to (two legs: Dash Thrusters; four legs:
 * Pneumatic Vault; the monowheel: Throttle Burst). Against the static read
 * of build 5886399475557598571 (findings/movement-talents-2027-01-02.md);
 * none of these has a recording of its own. Frontliner, It Takes Two and
 * the channels' operators are in pilot_talents.ts.
 */
import { describe, expect, it } from 'vitest';
import { f32, vec, type Vec3 } from '../../src/scripts/movement/math/vec';
import {
  FAST_REFLEXES,
  FREE_ACCELERATION,
  FRONTLINER,
  FUEL_THIEF,
  GAS_GUZZLER,
  GEARHEAD,
  IT_TAKES_TWO,
  parseTalent,
  SUPEREFFICIENCY,
  SYNERGIST,
  TALENT_CONTROL,
  talentProblems,
  VANGUARD,
  type RunningTalentData,
} from '../../src/scripts/movement/data/pilot_talent';
import {
  FREE_DASH_DURATION,
  selectorMatches,
  type FreeAcceleration,
} from '../../src/scripts/movement/rules/pilot_talents';
import type { BaseAbility } from '../../src/scripts/movement/rules/abilities/base_ability';
import type { RobotCharacter } from '../../src/scripts/movement/rules/robot_character';
import type { AbilityMount } from '../../src/scripts/movement/data/ability_mount';
import { readTable, restingZ, FLOOR, robotOf } from './support/rules_fixture';
import { driveSession } from './support/drive_session';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import { emptyColliderSet } from '../../src/scripts/movement/collision/exact/colliders';

const DT = 1 / 60;
const TYR = 'BP_Module_Tyr_Chassis.0';
const KUMO = 'BP_Module_Kumo_Chassis.0';
const HELIOS = 'BP_Module_Helios_Chassis.0';
/** One chassis per type, with its dash-key ability. */
const TYPES = [
  ['two legs', TYR],
  ['four legs', KUMO],
  ['monowheel', HELIOS],
] as const;

const table = () => readTable('PilotTalent');
const running = (id: string) => parseTalent(table(), id) as RunningTalentData;

interface Keys {
  walk?: boolean;
  jump?: boolean;
  dash?: boolean;
  repulsor?: boolean;
}

function step(r: RobotCharacter, keys: Keys = {}): void {
  r.update(DT, vec(keys.walk ? 1 : 0, 0, 0), {
    jump: keys.jump ?? false,
    dash: keys.dash ?? false,
    repulsor: keys.repulsor ?? false,
    aim: vec(1, 0, 0),
  });
}

const steps = (r: RobotCharacter, n: number, keys: Keys = {}) => {
  for (let i = 0; i < n; i++) step(r, keys);
};

/** A robot at rest on a floor, with the Repulsor. */
function robot(chassis: string, talents: string[] = []): RobotCharacter {
  const r = robotOf(chassis, [FLOOR], vec(0, 0, restingZ(0)), {
    repulsor: null,
    talents,
  });
  steps(r, 40);
  return r;
}

const setFuel = (r: RobotCharacter, value: number) =>
  r.fuel.add(value - r.fuel.value);

/** The fuel one update adds to an idle robot. */
function refill(r: RobotCharacter): number {
  setFuel(r, 1);
  const before = r.fuel.value;
  step(r);
  return r.fuel.value - before;
}

describe('the classification of PilotTalent.json', () => {
  it('covers every talent, and no inert one writes a movement channel', () => {
    expect(talentProblems(table())).toEqual([]);
  });

  it('reports a talent it does not know, in place of a guess', () => {
    const patched = {
      ...table(),
      'DA_Talent_New1.0': { name: { en: 'Brand New' } },
    };
    expect(talentProblems(patched)).toEqual([
      'DA_Talent_New1.0 (Brand New): not classified',
    ]);
    expect(() => parseTalent(patched, 'DA_Talent_New1.0')).toThrow(
      /Brand New.*not classified/
    );
  });

  it('reports an inert talent whose buff starts to write one', () => {
    const id = 'DA_Talent_Brave1.0';
    const patched = {
      ...table(),
      [id]: {
        ...(table()[id] as object),
        buffs: [{ Modifiers: [{ what: 'MaxSpeed', operator: 'Grow' }] }],
      },
    };
    expect(talentProblems(patched)).toEqual([
      `${id} (Fearless): now writes MaxSpeed`,
    ]);
  });

  it('sorts them: 8 move the robot, 5 reach a gear, 48 do nothing', () => {
    const ids = Object.keys(table());
    const of = (kind: string) =>
      ids.filter((id) => parseTalent(table(), id).kind === kind).sort();
    expect(of('robot')).toEqual(
      [
        FRONTLINER,
        IT_TAKES_TWO,
        FREE_ACCELERATION,
        SUPEREFFICIENCY,
        GAS_GUZZLER,
        FUEL_THIEF,
        GEARHEAD,
        SYNERGIST,
      ].sort()
    );
    expect(of('gear')).toEqual(
      [
        FAST_REFLEXES,
        VANGUARD,
        'DA_Talent_Brawler3.0',
        'DA_Talent_Tank3.0',
        'DA_Talent_RSupport3.0',
      ].sort()
    );
    expect(of('none')).toHaveLength(48);
  });
});

describe('Superefficiency: +2 maximum fuel', () => {
  it.each(TYPES)('%s: on top of the chassis, and full', (_, chassis) => {
    const plain = robot(chassis).fuel.maxValue;
    const r = robot(chassis, [SUPEREFFICIENCY]);
    expect(r.fuel.maxValue).toBe(plain + 2);
    expect(r.fuel.value).toBe(plain + 2);
    // A new robot starts from the chassis's own again.
    r.respawn(vec(0, 0, restingZ(0)));
    expect([r.fuel.maxValue, r.fuel.value]).toEqual([plain + 2, plain + 2]);
  });

  it('comes when the spawn lock ends, not before', () => {
    const s = driveSession({
      world: new ExactCollisionWorld({ ...emptyColliderSet(), hulls: [FLOOR] }),
      chassisId: TYR,
      spawn: vec(0, 0, restingZ(0)),
      spawnDuration: 3,
      talents: [SUPEREFFICIENCY],
      meshPose: false,
    });
    const r = s.robot;
    const plain = s.chassisLevel.fuelCapacity;
    while (r.spawnLocked) {
      expect(r.fuel.maxValue).toBe(plain);
      step(r);
    }
    expect(r.fuel.maxValue).toBe(plain);
    step(r);
    expect([r.fuel.maxValue, r.fuel.value]).toEqual([plain + 2, plain + 2]);
  });
});

describe('Gas Guzzler: Grow 0.2 on the fuel regeneration', () => {
  it.each(TYPES)('%s: x1.2 while no enemy is near', (_, chassis) => {
    const plain = refill(robot(chassis));
    const r = robot(chassis, [GAS_GUZZLER]);
    // No enemies in the sim: on by itself.
    expect(refill(r) / plain).toBeCloseTo(1.2, 4);
    r.talents.hold(GAS_GUZZLER, false);
    step(r); // the area is checked after the update
    expect(refill(r)).toBe(plain);
    r.talents.hold(GAS_GUZZLER, true);
    expect(refill(r)).toBe(plain); // this update's regeneration came first
    expect(refill(r) / plain).toBeCloseTo(1.2, 4);
  });

  it('runs as the Grow its Blueprint writes, not the Multiply 1.2 of the data', () => {
    expect(running(GAS_GUZZLER).modifiers).toEqual([
      { channel: 'FuelRegenPerSecond', type: 'Grow', value: 0.2 },
    ]);
  });
});

describe('Fuel Thief: +7 fuel on a hit', () => {
  it.each(TYPES)('%s: at once, never over the maximum', (_, chassis) => {
    const r = robot(chassis, [FUEL_THIEF]);
    setFuel(r, 3);
    r.talents.trigger(FUEL_THIEF);
    expect(r.fuel.value).toBe(10);
    const full = robot(chassis, [FUEL_THIEF]);
    const max = full.fuel.maxValue;
    setFuel(full, max - 1);
    full.talents.trigger(FUEL_THIEF);
    expect([full.fuel.value, full.fuel.maxValue]).toEqual([max, max]);
  });

  it('not again for 10 s', () => {
    const r = robot(TYR, [FUEL_THIEF]);
    const hit = () => {
      setFuel(r, 1);
      r.talents.trigger(FUEL_THIEF);
      return r.fuel.value;
    };
    expect(hit()).toBe(8);
    steps(r, 599);
    expect(hit()).toBe(1);
    steps(r, 2);
    expect(hit()).toBe(8);
    expect(r.talents.get(FUEL_THIEF)!.activations).toBe(2);
  });
});

/** Updates from the end of a burst until the next can start. */
function burstCooldown(talents: string[]): number {
  const r = robot(HELIOS, talents);
  steps(r, 20, { dash: true });
  step(r);
  expect(r.burst!.isActive).toBe(false);
  let n = 0;
  while (r.burst!.state === 'inactive' && n < 200) {
    step(r);
    n++;
  }
  return n;
}

describe('Gearhead: cooldowns x0.93', () => {
  it('monowheel: the burst is ready after 0.93 s in place of 1 s', () => {
    // 60 float steps of 1/60 s leave a sliver of the 1 s.
    expect(burstCooldown([])).toBe(61);
    expect(burstCooldown([GEARHEAD])).toBe(56);
  });

  it('leaves the measured cooldowns: the dash 1.2 s (72 frames with and without it, CD takes), the Vault 1 s', () => {
    for (const talents of [[], [GEARHEAD]]) {
      const dash = robot(TYR, talents);
      step(dash, { dash: true });
      expect(dash.dash!.cooldownRemaining).toBe(f32(1.2));
      const vault = robot(KUMO, talents);
      steps(vault, 20, { dash: true });
      step(vault);
      expect(vault.vault!.cooldownRemaining).toBe(1);
    }
  });
});

describe('Synergist: an assist takes a quarter of a cooldown off', () => {
  const ABILITY = {
    [TYR]: (r: RobotCharacter) => r.dash!,
    [KUMO]: (r: RobotCharacter) => r.vault!,
    [HELIOS]: (r: RobotCharacter) => r.burst!,
  };

  it.each(TYPES)('%s: of the whole cooldown', (_, chassis) => {
    const r = robot(chassis, [SYNERGIST]);
    const a = ABILITY[chassis](r);
    r.talents.trigger(SYNERGIST);
    expect(a.cooldownRemaining).toBe(0);
    steps(r, 20, { dash: true });
    steps(r, 10);
    // The dash may still run; its cooldown has started either way.
    const before = a.cooldownRemaining;
    expect(before).toBeGreaterThan(0.5);
    r.talents.trigger(SYNERGIST);
    expect(before - a.cooldownRemaining).toBeCloseTo(a.cooldownDuration / 4, 5);
    // Every assist counts.
    expect(r.talents.get(SYNERGIST)!.activations).toBe(2);
    expect(r.talents.get(SYNERGIST)!.active).toBe(false);
  });

  it('nothing for an ability that is ready again', () => {
    const r = robot(TYR, [SYNERGIST]);
    step(r, { dash: true });
    steps(r, 120);
    const left = r.dash!.cooldownRemaining;
    expect(left).toBeLessThanOrEqual(0);
    r.talents.trigger(SYNERGIST);
    expect(r.dash!.cooldownRemaining).toBe(left);
  });

  it('ready at once when less than that is left', () => {
    const r = robot(HELIOS, [SYNERGIST]);
    steps(r, 20, { dash: true });
    steps(r, 48); // 0.2 s left
    expect(r.burst!.state).toBe('inactive');
    r.talents.trigger(SYNERGIST);
    expect(r.burst!.state).toBe('idle');
  });
});

describe('Free acceleration', () => {
  const talent = (r: RobotCharacter) =>
    r.talents.get(FREE_ACCELERATION) as FreeAcceleration;

  it('two legs: a dash at almost no fuel starts and uses none; the next needs fuel', () => {
    const plain = robot(TYR);
    setFuel(plain, 0);
    steps(plain, 2);
    step(plain, { dash: true });
    expect(plain.dash!.isActive).toBe(false);

    const r = robot(TYR, [FREE_ACCELERATION]);
    setFuel(r, 0);
    steps(r, 2);
    const before = r.fuel.value;
    step(r, { dash: true });
    expect(r.dash!.isActive).toBe(true);
    const started = r.fuel.value; // this update regenerated first
    while (r.dash!.isActive) {
      step(r);
      if (r.dash!.isActive) expect(r.fuel.value).toBe(started);
    }
    expect(started).toBeGreaterThan(before);

    steps(r, 180); // the 2 s are over
    setFuel(r, 0);
    step(r);
    step(r, { dash: true });
    expect(r.dash!.isActive).toBe(false);
  });

  it('two legs: the dash moves as a paid one does, to the bit', () => {
    const at = (talents: string[]) => {
      const r = robot(TYR, talents);
      steps(r, 30, { walk: true, dash: true });
      return { ...r.movement.location };
    };
    expect(at([FREE_ACCELERATION])).toEqual(at([]));
  });

  it('four legs: the Vault uses no fuel for 2 s, then its own rate', () => {
    const r = robot(KUMO, [FREE_ACCELERATION]);
    setFuel(r, 5);
    const used = () => {
      const before = r.fuel.value;
      step(r, { walk: true, dash: true });
      return before - r.fuel.value;
    };
    // The Vault's drain goes with the regeneration running.
    let free = 0;
    while (used() < 0 && free < 600) free++;
    // The activation's update and the buff's 2 s (a float clock of 1/60 s).
    expect(free).toBeGreaterThanOrEqual(120);
    expect(free).toBeLessThanOrEqual(121);
    expect(talent(r).free).toBe(false);
  });

  it('monowheel: the burst is free for 2 s but still needs MinFuelRequired', () => {
    const r = robot(HELIOS, [FREE_ACCELERATION]);
    setFuel(r, 1);
    step(r, { dash: true });
    expect(r.burst!.isActive).toBe(false);
    expect(talent(r).active).toBe(true); // not used up
    step(r);
    setFuel(r, 3);
    step(r);
    step(r, { dash: true });
    expect(r.burst!.isActive).toBe(true);
    const started = r.fuel.value;
    steps(r, 100, { dash: true });
    expect(r.fuel.value).toBe(started);
    steps(r, 30, { dash: true });
    expect(r.fuel.value).toBeLessThan(started);
  });

  it('ready again 15 s after the dash that used it, for the next one', () => {
    const r = robot(TYR, [FREE_ACCELERATION]);
    expect(r.dashCostChannel.describe()).toBe('Multiply 0');
    step(r, { dash: true });
    expect(talent(r).active).toBe(false);
    expect(talent(r).free).toBe(true);
    expect(talent(r).recharge).toBeCloseTo(15 - DT, 4);
    let n = 1;
    while (!talent(r).active && n < 1000) {
      step(r);
      n++;
    }
    expect(Math.abs(n - 900)).toBeLessThanOrEqual(1);
    expect(r.dashCostChannel.describe()).toBe('Multiply 0');
  });

  it('a jump and the Repulsor do not use it up', () => {
    const r = robot(TYR, [FREE_ACCELERATION]);
    steps(r, 20, { jump: true, repulsor: true });
    expect(r.repulsor!.fired).toBe(1);
    expect(talent(r).active).toBe(true);
  });

  it('coming ready in a running Vault, it makes the rest of it free', () => {
    const r = robot(KUMO, [FREE_ACCELERATION]);
    step(r, { walk: true, dash: true });
    while (talent(r).recharge > 2 * DT) {
      setFuel(r, 5);
      step(r, { walk: true, dash: true });
    }
    expect(r.vault!.isActive).toBe(true);
    expect(talent(r).free).toBe(false);
    steps(r, 3, { walk: true, dash: true });
    expect(talent(r).free).toBe(true);
    expect(talent(r).activations).toBe(2);
    expect(talent(r).recharge).toBeGreaterThan(14.9);
  });

  it('a new robot has it ready, and no buff', () => {
    const r = robot(TYR, [FREE_ACCELERATION]);
    step(r, { dash: true });
    r.respawn(vec(0, 0, restingZ(0)));
    expect([talent(r).active, talent(r).free, talent(r).recharge]).toEqual([
      true,
      false,
      0,
    ]);
    expect(r.dashCostChannel.size).toBe(1);
  });

  it('the free time is the class default, which the data repeats', () => {
    const e = table()[FREE_ACCELERATION] as {
      buff_class: { Lifetime: number };
    };
    expect(e.buff_class.Lifetime).toBe(FREE_DASH_DURATION);
  });
});

/** A drive with every key, and where it ends. */
function drive(chassis: string, talents: string[]) {
  const r = robot(chassis, talents);
  const path: Vec3[] = [];
  for (let i = 0; i < 400; i++) {
    const p = i % 200;
    step(r, {
      walk: p < 150,
      dash: p > 20 && p < 60,
      jump: p > 80 && p < 110,
      repulsor: p === 130,
    });
    path.push({ ...r.movement.location });
  }
  return { path, fuel: r.fuel.value, fired: r.repulsor!.fired };
}

describe('boosts of gear parameters', () => {
  it("Fast Reflexes: the Repulsor's parameter x1.08, its push on the robot unchanged", () => {
    const plain = robot(TYR);
    const r = robot(TYR, [FAST_REFLEXES]);
    const base = plain.repulsor!.primaryParameter;
    expect(base).toBe(650000);
    expect(r.repulsor!.primaryParameter / base).toBeCloseTo(1.08, 6);
    expect(r.repulsor!.channels.secondaryParameter.describe()).toBe(
      'Grow 0.08'
    );
    for (const x of [plain, r]) step(x, { repulsor: true });
    expect(r.repulsor!.lastImpulse).toEqual(plain.repulsor!.lastImpulse);
  });

  it.each(TYPES)(
    "%s: Fast Reflexes does not touch the chassis's abilities",
    (_, chassis) => {
      const r = robot(chassis, [FAST_REFLEXES]);
      for (const a of r.talentAbilities)
        if (a !== r.repulsor)
          expect([
            a.channels.primaryParameter.size,
            a.channels.secondaryParameter.size,
          ]).toEqual([0, 0]);
      expect(drive(chassis, [FAST_REFLEXES])).toEqual(drive(chassis, []));
    }
  );

  it('Vanguard: x1.1 for 20 s from the allies coming near, not again while they stay', () => {
    const r = robot(TYR, [VANGUARD]);
    const base = r.repulsor!.data.primaryParameter;
    expect(r.repulsor!.primaryParameter).toBe(base);
    r.talents.hold(VANGUARD, true);
    step(r);
    expect(r.repulsor!.primaryParameter / base).toBeCloseTo(1.1, 6);
    let on = 1;
    while (r.repulsor!.primaryParameter !== base && on < 2000) {
      step(r);
      on++;
    }
    expect(Math.abs(on - 1200)).toBeLessThanOrEqual(1);
    steps(r, 60);
    expect(r.repulsor!.primaryParameter).toBe(base);
    r.talents.hold(VANGUARD, false);
    step(r);
    r.talents.hold(VANGUARD, true);
    step(r);
    expect(r.repulsor!.primaryParameter / base).toBeCloseTo(1.1, 6);
  });

  it('a gear trigger wants a gear placement and one of its tags', () => {
    const r = robot(TYR, [FRONTLINER]);
    const activated = (mount: AbilityMount) => {
      r.talents.abilityActivated({ mount } as BaseAbility);
      return r.talents.get(FRONTLINER)!.active;
    };
    const moduleTags = ['DA_Tag_AbilityType_Support.0'];
    expect(activated({ placement: 'General', moduleTags })).toBe(false);
    expect(activated({ placement: 'Consumable', moduleTags: [] })).toBe(false);
    expect(activated({ placement: 'Chargeable', moduleTags })).toBe(true);
  });

  it('a boost of another type of gear does not reach the Repulsor', () => {
    const r = robot(TYR, [
      'DA_Talent_Brawler3.0',
      'DA_Talent_Tank3.0',
      'DA_Talent_RSupport3.0',
    ]);
    expect(r.repulsor!.channels.primaryParameter.size).toBe(0);
  });

  it('selects by placement and tag, whatever the gear', () => {
    const [selector] = running(FAST_REFLEXES).modifiers[0].selectors!;
    const at = (mount: AbilityMount) => selectorMatches(selector, { mount });
    const MOVEMENT = 'DA_Tag_AbilityType_Movement.0';
    for (const placement of ['Signature', 'Consumable', 'Chargeable'] as const)
      expect(at({ placement, moduleTags: [MOVEMENT] })).toBe(true);
    expect(at({ placement: 'General', moduleTags: [MOVEMENT] })).toBe(false);
    expect(
      at({
        placement: 'Consumable',
        moduleTags: ['DA_Tag_AbilityType_Support.0'],
      })
    ).toBe(false);
    const any = { placements: ['Signature'], moduleTags: [] } as const;
    const signature = (moduleTags: string[]) =>
      selectorMatches(any, { mount: { placement: 'Signature', moduleTags } });
    expect(signature([MOVEMENT])).toBe(true);
    expect(signature([])).toBe(false); // no tags, no match (0x1453ea750)
  });
});

describe('everything else', () => {
  it.each(TYPES)(
    '%s: the talents classified as inert or gear-only change no bit of a drive',
    (_, chassis) => {
      const ids = Object.keys(table()).filter(
        (id) => parseTalent(table(), id).kind !== 'robot'
      );
      expect(ids).toHaveLength(53);
      const plain = drive(chassis, []);
      expect(plain.fired).toBe(2);
      expect(drive(chassis, ids)).toEqual(plain);
    }
  );

  it('a caller can press or hold only what its trigger takes', () => {
    const r = robot(TYR, [GEARHEAD, FUEL_THIEF, GAS_GUZZLER]);
    expect(TALENT_CONTROL[running(FUEL_THIEF).trigger]).toBe('press');
    expect(TALENT_CONTROL[running(GAS_GUZZLER).trigger]).toBe('hold');
    expect(() => r.talents.trigger(GEARHEAD)).toThrow(/no press/);
    expect(() => r.talents.hold(FUEL_THIEF, true)).toThrow(/no hold/);
    expect(() => r.talents.trigger(SYNERGIST)).toThrow(/not among/);
  });
});
