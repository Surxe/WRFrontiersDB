/**
 * Data layer, every drivable chassis (MVP session 6b, 4L-1): the 39
 * two-legged chassis with a Jump Jet and a dash, Kernel (two-legged tuning,
 * four-legged abilities), the four-legged chassis and the monowheel come from
 * CharacterModule.json, the
 * `chassis=` and `level=` values resolve or fail loudly, and each chassis
 * loads everything drive mode needs (movement type, per-level stats, Jump
 * Jet, dash, model with its Pelvis pivot and hitboxes, the chassis
 * animation values) and drives on flat ground with its mesh pose.
 */
import { Matrix4 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  drivableChassis,
  EXCLUDED_CHASSIS,
  FOUR_LEGGED_ABILITIES,
  fourLeggedChassis,
  monowheelChassis,
  resolveChassis,
  twoLeggedChassis,
} from '../../src/scripts/movement/data/chassis_list';
import {
  checkLevel,
  parseChassisLevel,
} from '../../src/scripts/movement/data/chassis_level';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import { emptyColliderSet } from '../../src/scripts/movement/collision/exact/colliders';
import { size2D, vec } from '../../src/scripts/movement/math/vec';
import { hitboxPrimitives } from '../../src/scripts/robot/model/hitbox';
import {
  chassisAnim,
  FLOOR,
  readTable,
  restingZ,
} from './support/rules_fixture';
import { driveSession, drivingInput, readModel } from './support/drive_session';

const characterModules = readTable('CharacterModule');
const modules = readTable('Module');
const chassis = twoLeggedChassis(characterModules);
const fourLegged = fourLeggedChassis(characterModules);
const KERNEL = 'BP_Module_Kernel_Chassis.0';
const HELIOS = 'BP_Module_Helios_Chassis.0';

describe('the drivable chassis list', () => {
  it('is the 39 two-legged chassis, Kernel, the 5 four-legged ones and Helios', () => {
    expect(chassis).toHaveLength(39);
    expect(chassis).toContain('BP_Module_Loki_Chassis.0');
    expect(chassis).toContain('BP_Module_RelicTyr_Chassis.0');
    expect(chassis).not.toContain(KERNEL);
    expect(Object.keys(FOUR_LEGGED_ABILITIES)).toEqual(['Kernel']);
    // stages/1.0.md counts FourLegs 7, FourLegsBig 1; the three Spider
    // prototypes are excluded (chassis_list.ts).
    expect(fourLegged).toEqual([
      'BP_Module_Anansi_Chassis.0',
      'BP_Module_Kumo_Chassis.0',
      'BP_Module_Nipper_Chassis.0',
      'BP_Module_Norna_Chassis.0',
      'BP_Module_Spire_Chassis.0',
    ]);
    expect(Object.keys(EXCLUDED_CHASSIS)).toEqual([
      'Spider',
      'SpiderBig',
      'Spider_V2',
    ]);
    expect(monowheelChassis(characterModules)).toEqual([HELIOS]);
    expect(drivableChassis(characterModules)).toEqual(
      [...chassis, KERNEL, ...fourLegged, HELIOS].sort()
    );
    // Every one has the two-legged movement type.
    for (const id of chassis)
      expect(
        (characterModules[id] as { movement_type_ref: string })
          .movement_type_ref
      ).toMatch(/::DA_MovementType_TwoLegs/);
  });

  it('resolves chassis= by short name or id, any case', () => {
    expect(resolveChassis(characterModules, 'Loki')).toBe(
      'BP_Module_Loki_Chassis.0'
    );
    expect(resolveChassis(characterModules, 'relicfenrir')).toBe(
      'BP_Module_RelicFenrir_Chassis.0'
    );
    expect(resolveChassis(characterModules, 'BP_Module_Wyrm_Chassis.0')).toBe(
      'BP_Module_Wyrm_Chassis.0'
    );
  });

  it('resolves the four-legged chassis, Kernel and Helios', () => {
    expect(resolveChassis(characterModules, 'kumo')).toBe(
      'BP_Module_Kumo_Chassis.0'
    );
    expect(resolveChassis(characterModules, 'Kernel')).toBe(KERNEL);
    expect(resolveChassis(characterModules, 'Helios')).toBe(HELIOS);
  });

  it('fails loudly on an unknown chassis', () => {
    expect(() => resolveChassis(characterModules, 'Nope')).toThrow(
      /no such drivable chassis \(46: Alpha, Anansi/
    );
    expect(() => resolveChassis(characterModules, 'spiderbig')).toThrow(
      /not drivable \(a prototype/
    );
    expect(() =>
      resolveChassis(characterModules, 'BP_Module_Spider_Chassis_V2.0')
    ).toThrow(/not drivable/);
  });

  it('checks level= against the module table', () => {
    expect(() =>
      checkLevel(modules, 'BP_Module_Loki_Chassis.0', 13)
    ).not.toThrow();
    expect(() => checkLevel(modules, 'BP_Module_Loki_Chassis.0', 14)).toThrow(
      /level=14: DA_Module_ChassisLoki\.\d+ has levels 1 to 13/
    );
    expect(() => checkLevel(modules, 'BP_Module_Loki_Chassis.0', 0)).toThrow(
      /has levels 1 to/
    );
  });
});

describe.each(chassis)('%s', (id) => {
  it('loads every level, its model, pivot and hitboxes', () => {
    const top = parseChassisLevel(modules, id, null);
    expect(top.maxLevel).toBeGreaterThan(0);
    for (let level = 1; level <= top.maxLevel; level++) {
      const at = parseChassisLevel(modules, id, level);
      expect(at.source).toBe('levels');
      expect(at.maxSpeed).toBeGreaterThan(0);
    }
    const model = readModel(id);
    expect(model.meshes.length).toBeGreaterThan(0);
    expect(hitboxPrimitives(model, new Matrix4()).length).toBeGreaterThan(0);
  });

  it('drives on flat ground at its highest and lowest level, model posed', () => {
    const world = new ExactCollisionWorld({
      ...emptyColliderSet(),
      hulls: [FLOOR],
    });
    for (const level of [null, 1]) {
      const session = driveSession({
        world,
        chassisId: id,
        level,
        spawn: vec(0, 0, restingZ(0) + 50),
        spawnYaw: 90,
      });
      expect(session.movement.yaw).toBe(90);
      expect(session.robot.meshPose).not.toBeNull();
      for (let i = 0; i < 120; i++) session.update(1 / 60, drivingInput(90));
      const m = session.movement;
      expect(m.movementMode).toBe('walking');
      // Driving along +Y (yaw 90).
      expect(m.location.y).toBeGreaterThan(500);
      expect(Math.abs(m.location.x)).toBeLessThan(1);
      expect(size2D(m.velocity)).toBeGreaterThan(0);
      expect(size2D(m.velocity)).toBeLessThanOrEqual(
        session.chassisLevel.maxSpeed * 1.001
      );
      const pose = session.robot.meshPose!.pose;
      expect(Number.isFinite(pose.location.z)).toBe(true);
    }
  });
});

/** What Space does: the Jump Jet's Jump, or a Glide ground action. */
const jumped = (session: ReturnType<typeof driveSession>): boolean => {
  const r = session.robot;
  return r.jetpack
    ? r.jetpack.state === 'jump'
    : r.glide?.groundAction.active === true;
};

describe.each([...fourLegged, KERNEL])('%s', (id) => {
  it('loads every level and its model', () => {
    const top = parseChassisLevel(modules, id, null);
    for (let level = 1; level <= top.maxLevel; level++)
      expect(parseChassisLevel(modules, id, level).maxSpeed).toBeGreaterThan(0);
    expect(readModel(id).meshes.length).toBeGreaterThan(0);
  });

  it('drives on flat ground and jumps on Space, with its own abilities', () => {
    const world = new ExactCollisionWorld({
      ...emptyColliderSet(),
      hulls: [FLOOR],
    });
    const session = driveSession({
      world,
      chassisId: id,
      spawn: vec(0, 0, restingZ(0) + 50),
      spawnYaw: 90,
    });
    const r = session.robot;
    const kinds = session.abilities.map((a) => a.kind);
    if (r.glide) {
      expect(kinds).toEqual(['vault', 'glide']);
      expect(r.unported).toEqual([]);
      expect(r.jetpack).toBeNull();
      expect(r.dash).toBeNull();
    } else expect(r.jetpack).not.toBeNull();
    for (let i = 0; i < 120; i++) session.update(1 / 60, drivingInput(90));
    const m = session.movement;
    expect(m.movementMode).toBe('walking');
    expect(m.location.y).toBeGreaterThan(500);
    expect(size2D(m.velocity)).toBeLessThanOrEqual(
      session.chassisLevel.maxSpeed * 1.001
    );
    let any = false;
    for (let i = 0; i < 10; i++) {
      session.update(1 / 60, { ...drivingInput(90), jump: i < 4 });
      any ||= jumped(session);
    }
    expect(any).toBe(true);
  });
});

describe('Helios, the monowheel', () => {
  it('drives at every level as the capsule, Throttle Burst listed as not ported', () => {
    const world = new ExactCollisionWorld({
      ...emptyColliderSet(),
      hulls: [FLOOR],
    });
    const { maxLevel } = parseChassisLevel(modules, HELIOS, null);
    for (let level = 1; level <= maxLevel; level++) {
      const session = driveSession({
        world,
        chassisId: HELIOS,
        level,
        spawn: vec(0, 0, restingZ(0) + 50),
        spawnYaw: 90,
        // No chassis_animation_ref: drive mode draws the capsule.
        meshPose: false,
      });
      expect(session.abilities.map((a) => a.kind)).toEqual([
        'unported',
        'jetpack',
      ]);
      expect(session.robot.unported.map((u) => u.name)).toEqual([
        'Throttle Burst',
      ]);
      expect(session.jetpack?.jumpTime).toBe(0.7);
      for (let i = 0; i < 180; i++) session.update(1 / 60, drivingInput(90));
      const m = session.movement;
      expect(m.movementMode).toBe('walking');
      // (Over by the friction's compensation, inside UE's 1 %.)
      expect(size2D(m.velocity) / session.chassisLevel.maxSpeed).toBeCloseTo(
        1,
        1
      );
      session.update(1 / 60, { ...drivingInput(90), dash: true });
      expect(size2D(m.velocity) / session.chassisLevel.maxSpeed).toBeCloseTo(
        1,
        1
      );
    }
  });

  it("the animation settings throw, which is drive mode's cue for the capsule", () => {
    expect(() => chassisAnim(HELIOS)).toThrow(/no chassis_animation_ref/);
  });
});

describe('a four-legged session in drive mode', () => {
  it("lists the Vault's and the Glide's rows, none of them a stand-in", () => {
    const world = new ExactCollisionWorld({
      ...emptyColliderSet(),
      hulls: [FLOOR],
    });
    const session = driveSession({
      world,
      chassisId: 'BP_Module_Kumo_Chassis.0',
      spawn: vec(0, 0, restingZ(0)),
      meshPose: false,
    });
    const vault = session.values().filter((v) => /Vault/.test(v.name));
    expect(vault.length).toBeGreaterThan(0);
    for (const row of vault) expect(['data', 'finding']).toContain(row.source);
    const names = session.values().map((v) => v.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'Pneumatic Vault',
        'Vault key',
        'Glide Thrusters',
        'Glide delays',
        'Glide air control',
        'Jump key',
        'Gravity scale now',
      ])
    );
    expect(names).not.toContain('Jump Jet');
    expect(names).not.toContain('Dash Thrusters');
    const gravity = session
      .values()
      .find((v) => v.name === 'Gravity scale now');
    expect(gravity?.value).toMatch(/^1\.2\d* \(BP_Character's, for life\)/);
  });
});
