/** The ram bot prototype's rules (movement/ram/): invented, not the game's. */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TUNING,
  loadCapacity,
  ramDamage,
} from '../../../src/scripts/movement/ram/ram_tuning';
import { refundWall } from '../../../src/scripts/movement/ram/momentum';
import {
  firstContact,
  overlapDepth,
} from '../../../src/scripts/movement/ram/contact';
import {
  Enemy,
  litShare,
  patrolAt,
} from '../../../src/scripts/movement/ram/enemy';
import { size, size2D, sub, vec } from '../../../src/scripts/movement/math/vec';
import { box, readTable, restingZ } from '../support/rules_fixture';
import {
  cast,
  dummyAt,
  floorWorld,
  FPS,
  input,
  launch,
  ramSession,
  run,
} from '../support/ram_drive';

const kmh = (v: number): number => v / 0.036;

describe('damage', () => {
  it.each([
    [49, 102, 26],
    [49, 245, 105],
    [49, 421, 250],
    [60, 102, 31.6],
    [60, 245, 128.4],
    [60, 421, 305.8],
  ])('weight %d at %d km/h: about %d', (weight, speed, damage) => {
    expect(ramDamage({ ...DEFAULT_TUNING, weight }, kmh(speed))).toBeCloseTo(
      damage,
      -0.3
    );
  });

  it("reads a chassis's LoadCapacity as its weight", () => {
    const modules = readTable('Module');
    expect(loadCapacity(modules, 'DA_Module_ChassisHelios.2')).toBe(49);
  });
});

describe('contact', () => {
  const shape = { radius: 810, halfHeight: 945 };
  const enemy = { radius: 600, halfHeight: 700 };
  const still = (x: number, y = 0, z = 0) => ({
    from: vec(x, y, z),
    to: vec(x, y, z),
  });

  it('finds the first touch on the path, wherever the frame ends', () => {
    const path = { from: vec(0, 0, 0), to: vec(10000, 0, 0) };
    expect(firstContact(path, shape, still(5000), enemy)).toBeCloseTo(0.359);
    expect(firstContact(path, shape, still(5000, 1500), enemy)).toBeNull();
    expect(firstContact(path, shape, still(5000, 0, 2000), enemy)).toBeNull();
  });

  it('a 400 km/h robot does not skip a dummy at 30 fps', () => {
    for (let gap = 2000; gap < 2400; gap += 50) {
      const ram = ramSession({ dummies: [dummyAt(gap)], tuning: {} });
      cast(ram);
      launch(ram, vec(kmh(400), 0, 100));
      expect(run(ram, 0.5, {}, 1 / 30)).toHaveLength(1);
    }
  });
});

describe('hits', () => {
  it('none while Ram is inactive, and the dummy does not block', () => {
    const ram = ramSession({ dummies: [dummyAt(4000)] });
    const free = ramSession();
    expect(run(ram, 5, { forward: 1 })).toEqual([]);
    run(free, 5, { forward: 1 });
    expect(ram.enemies[0].hp).toBe(100);
    expect(ram.session.movement.location).toEqual(
      free.session.movement.location
    );
  });

  it('one per pass, a second after the bodies separated', () => {
    const ram = ramSession({
      dummies: [dummyAt(5000)],
      tuning: { dummyHp: 1000 },
    });
    cast(ram);
    launch(ram, vec(kmh(150), 0, 100));
    const first = run(ram, 3);
    expect(first).toHaveLength(1);
    expect(first[0].killed).toBe(false);
    const [enemy] = ram.enemies;
    expect(enemy.spent).toBe(false);
    // Back at it from where it was thrown to.
    const apart = sub(enemy.location, ram.session.movement.location);
    const back = vec(apart.x, apart.y, 0);
    const k = kmh(150) / size(back);
    launch(ram, vec(back.x * k, back.y * k, 100));
    expect(run(ram, 1.5)).toHaveLength(1);
  });

  it('a kill keeps 95 % of the speed, a survivor 80 %', () => {
    for (const [dummyHp, kept] of [
      [10, 0.95],
      [1000, 0.8],
    ]) {
      const make = (dummies: ReturnType<typeof dummyAt>[]) => {
        const ram = ramSession({ dummies, tuning: { dummyHp } });
        cast(ram);
        launch(ram, vec(kmh(200), 0, 100));
        return ram;
      };
      const ram = make([dummyAt(3000)]);
      const free = make([]);
      while (ram.update(FPS, input()).hits.length === 0)
        free.update(FPS, input());
      free.update(FPS, input());
      expect(ram.session.movement.velocity.x).toBeCloseTo(
        free.session.movement.velocity.x * kept,
        6
      );
    }
  });

  it('a standing robot hit by a strafing dummy deals nothing', () => {
    const spec = {
      ...dummyAt(0, 3000),
      patrol: { reach: vec(0, 3000, 0), speed: 2000 },
    };
    const ram = ramSession({ dummies: [spec] });
    cast(ram);
    expect(run(ram, 4)).toEqual([]);
  });

  it('a Repulsor push raises the damage', () => {
    const strength = (repulsor: boolean) => {
      const ram = ramSession({
        dummies: [dummyAt(12000)],
        tuning: { dummyHp: 1000 },
      });
      cast(ram);
      run(ram, 2, { forward: 1 });
      // Looking back pushes forwards.
      const back = { forward: -1, viewYaw: 180 };
      run(ram, 0.1, back);
      run(ram, 0.05, { ...back, repulsor });
      return run(ram, 4, { forward: 1 })[0].strength;
    };
    expect(strength(true)).toBeGreaterThan(3 * strength(false));
  });
});

describe('momentum hold', () => {
  it('counts the best speed of the last half second, and only that', () => {
    const ram = ramSession();
    cast(ram);
    launch(ram, vec(8000, 0, 0));
    ram.update(FPS, input());
    const best = ram.heldSpeed;
    expect(best).toBeGreaterThan(7900);
    ram.session.movement.velocity = vec(0, 0, 0);
    run(ram, 0.45);
    expect(ram.heldSpeed).toBe(best);
    run(ram, 0.1);
    expect(ram.heldSpeed).toBeLessThan(1000);
  });

  it('counts nothing from before Ram was active', () => {
    const ram = ramSession();
    launch(ram, vec(8000, 0, 0));
    run(ram, 0.1);
    expect(ram.heldSpeed).toBe(0);
    ram.session.movement.velocity = vec(0, 0, 0);
    cast(ram);
    expect(ram.heldSpeed).toBeLessThan(1000);
  });

  it('a glancing wall gives back half of what it took', () => {
    const before = vec(5000, 2000, 0);
    const after = refundWall(before, vec(5000, 0, 0), 0.5);
    expect(after.y).toBe(0);
    expect(after.x).toBeCloseTo((5000 + size2D(before)) / 2, 6);
    // Never more than it came with, and a head-on stop gets nothing.
    expect(size2D(refundWall(before, vec(5000, 0, 0), 9))).toBeCloseTo(
      size2D(before),
      6
    );
    expect(refundWall(vec(5000, 0, 0), vec(0, 0, 0), 0.5).x).toBe(0);
    expect(refundWall(vec(5000, 50, 0), vec(0, 50, 0), 0.5).y).toBe(50);
  });

  it('along a real wall, only while active', () => {
    const wall = box([-50000, 1200, 0], [90000, 1400, 3000]);
    const speedAfter = (active: boolean, wallRefund: number) => {
      const ram = ramSession({
        world: floorWorld(wall),
        tuning: { wallRefund },
      });
      if (active) cast(ram);
      launch(ram, vec(6000, 4000, 300));
      run(ram, 0.3);
      return size2D(ram.session.movement.velocity);
    };
    const none = speedAfter(true, 0);
    expect(speedAfter(false, 0.5)).toBeCloseTo(none, 6);
    expect(speedAfter(true, 0.5)).toBeGreaterThan(none + 500);
  });
});

describe('the ability', () => {
  const drive = { forward: 1 };

  it('raises the speed cap, then takes it back and cools down', () => {
    const ram = ramSession();
    const { movement } = ram.session;
    run(ram, 0.2);
    const cap = movement.getMaxSpeed();
    cast(ram);
    run(ram, 5, drive);
    expect(movement.getMaxSpeed()).toBeCloseTo(cap * 1.35, 1);
    expect(size(movement.velocity)).toBeGreaterThan(cap * 1.2);
    run(ram, 3.1, drive);
    expect(ram.ability.isActive).toBe(false);
    expect(movement.maxSpeedChannel.size).toBe(0);
    // Pressed during the cooldown, and again once it is over.
    run(ram, 1, { ram: true });
    run(ram, 14);
    expect(ram.ability.isActive).toBe(false);
    run(ram, 1);
    cast(ram);
  });

  it('a respawn ends it, without a cooldown', () => {
    const ram = ramSession();
    cast(ram);
    ram.respawnAt(vec(0, 0, restingZ(0)), 0);
    expect(ram.ability.isActive).toBe(false);
    expect(ram.ability.cooldownRemaining).toBe(0);
    expect(ram.session.movement.maxSpeedChannel.size).toBe(0);
    expect(ram.session.movement.overSpeedBraking).toBe(1);
    cast(ram);
  });

  it('the spawn lock blocks it', () => {
    const ram = ramSession({ spawnDuration: 3 });
    run(ram, 2.5, { ram: true });
    expect(ram.ability.isActive).toBe(false);
  });

  it('works on a chassis of another type', () => {
    const ram = ramSession({
      chassisId: 'BP_Module_Pursuer_Chassis.0',
      bodyScale: 1,
      dummies: [dummyAt(5000)],
    });
    cast(ram);
    expect(run(ram, 4, { forward: 1 })).toHaveLength(1);
  });

  it('weaker braking above the cap holds a push for longer', () => {
    const after = (overSpeedBraking: number) => {
      const ram = ramSession({ tuning: { overSpeedBraking } });
      cast(ram);
      launch(ram, vec(9000, 0, 0));
      run(ram, 1.5, { forward: 1 });
      return size(ram.session.movement.velocity);
    };
    expect(after(0.25)).toBeGreaterThan(after(1) + 500);
  });

  it('the Repulsor has its charges only when asked', () => {
    const fired = (repulsorCharges: boolean) => {
      const ram = ramSession({
        tuning: { repulsorCharges, repulsorRecharge: 5 },
      });
      for (let i = 0; i < 5; i++) {
        run(ram, 0.1, { repulsor: true });
        run(ram, 0.1);
      }
      return ram.session.robot.repulsor!.fired;
    };
    expect(fired(false)).toBe(5);
    expect(fired(true)).toBe(3);
  });
});

describe('the dummies', () => {
  it('are never pushed through a wall, and get out of the way', () => {
    const wall = box([-50000, -200, 0], [50000, 0, 3000]);
    const world = floorWorld(wall);
    const enemy = new Enemy(dummyAt(0, 601), world, 100);
    for (let i = 0; i < 120; i++) {
      enemy.push(vec(0, -80, 0), vec(100, 1900, restingZ(0)));
      expect(enemy.location.y).toBeGreaterThan(599);
    }
    expect(Math.abs(enemy.location.x)).toBeGreaterThan(1000);
  });

  it('thrown at a wall at any speed, stay on their side', () => {
    const wall = box([-50000, 3000, 0], [50000, 3050, 5000]);
    for (const speed of [3000, 9000, 30000]) {
      const enemy = new Enemy(dummyAt(0), floorWorld(wall), 1000);
      enemy.takeHit(
        1,
        { time: 0, point: vec(0, 0, 0), velocity: vec(0, 0, 0) },
        vec(0, speed, 700)
      );
      for (let t = FPS; t < 4; t += FPS) enemy.step(FPS, t);
      expect(enemy.location.y).toBeLessThan(2401);
      expect(enemy.location.z).toBeCloseTo(restingZ(0), -1);
    }
  });

  it('strafe by simulated time alone, and come back 3 s after dying', () => {
    const spec = {
      ...dummyAt(6000),
      patrol: { reach: vec(0, 2000, 0), speed: 2000 },
    };
    expect(patrolAt(spec, 1).location.y).toBeCloseTo(2000);
    expect(patrolAt(spec, 3).location.y).toBeCloseTo(-2000);
    const ram = ramSession({ dummies: [spec], tuning: { dummyHp: 10 } });
    cast(ram);
    ram.session.movement.location = vec(4800, ram.enemies[0].location.y, 800);
    launch(ram, vec(6000, 0, 200));
    expect(run(ram, 0.2)[0].killed).toBe(true);
    run(ram, 2.7);
    expect(ram.enemies[0].alive).toBe(false);
    run(ram, 0.3);
    expect(ram.enemies[0].alive).toBe(true);
    expect(ram.enemies[0].hp).toBe(10);
  });

  it('keep the lost part of the bar lit, then drain it', () => {
    const enemy = new Enemy(dummyAt(0), floorWorld(), 100);
    const at = { point: vec(0, 0, 0), velocity: vec(0, 0, 0) };
    enemy.takeHit(40, { time: 1, ...at }, vec(0, 0, 0));
    expect(enemy.hp).toBe(60);
    expect(litShare(enemy, 1.5)).toBe(1);
    expect(litShare(enemy, 3)).toBe(0.6);
  });
});

it('overlapDepth is the gap when negative', () => {
  const shape = { radius: 600, halfHeight: 700 };
  expect(overlapDepth(vec(0, 0, 0), shape, vec(1500, 0, 0), shape)).toBe(-300);
});
