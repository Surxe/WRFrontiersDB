import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { Euler, MathUtils, Vector3 } from 'three';
import type { RobotTables } from '../../src/scripts/robot/data';
import {
  placeModules,
  requiredModelIds,
  type ModulePlacement,
  type Side,
} from '../../src/scripts/robot/model/mount';
import {
  boneWorlds,
  positionOf,
  transformPoint,
} from '../../src/scripts/robot/model/math';
import { meshBounds } from '../../src/scripts/robot/model/mesh';
import { createObjectRef } from '../../src/utils/object_reference';
import type { CharacterPresetModule } from '../../src/types/character_preset';
import type {
  AdapterMountWay,
  ModelMesh,
  ModuleModel,
  Vec3,
} from '../../src/types/model';

// Weapon mounts against the real game data. Every case was checked in game on
// 2026-12-29 unless it says otherwise (docs/weapon_mount_findings.md).
const current = path.join(process.cwd(), 'WRFrontiersDB-Data', 'current');
const readJson = <T>(...parts: string[]): T =>
  JSON.parse(fs.readFileSync(path.join(current, ...parts), 'utf8')) as T;
const objects = <T>(name: string): Record<string, T> =>
  readJson<Record<string, T>>('Objects', `${name}.json`);

const tables: Pick<
  RobotTables,
  'modules' | 'moduleTypes' | 'characterModules'
> = {
  modules: objects('Module'),
  moduleTypes: objects('ModuleType'),
  characterModules: objects('CharacterModule'),
};

const models = new Map<string, ModuleModel>();
function loadModel(id: string): ModuleModel {
  const model = models.get(id) ?? readJson<ModuleModel>('Models', `${id}.json`);
  models.set(id, model);
  return model;
}

const SOCKET = { left: 'Shoulder_L', right: 'Shoulder_R' } as const;

interface Mounted {
  weapon: ModulePlacement;
  shoulder: ModulePlacement;
}

/** `weapon` in `socket` of `shoulder`, on one side of a Wyrm torso. */
function mount(
  shoulder: string,
  side: Side,
  socket: string,
  weapon: string
): Mounted {
  const entry = (
    moduleId: string,
    socket_name: string,
    parent_socket_index: number
  ): CharacterPresetModule => ({
    module_ref: createObjectRef('Module', moduleId),
    socket_name,
    parent_socket_index,
    level: 1,
  });
  const list = [
    entry('DA_Module_ChassisSiren.2', 'None', -1),
    entry('DA_Module_TorsoWyrm.1', 'Root', 0),
    entry(`DA_Module_${shoulder}.0`, SOCKET[side], 1),
    entry(`DA_Module_Weapon_${weapon}.0`, socket, 2),
  ];
  for (const id of requiredModelIds(list, tables)) loadModel(id);
  const placements = placeModules(list, tables, models);
  return { weapon: placements[3], shoulder: placements[2] };
}

/** World rotation as [roll, pitch, yaw] in degrees. */
function rotation({ world }: ModulePlacement): Vec3 {
  const { x, y, z } = new Euler().setFromRotationMatrix(world, 'ZYX');
  return [x, y, z].map(MathUtils.radToDeg) as Vec3;
}

/** Upright and pointing straight ahead, like a torso weapon. */
function expectUpright(placement: ModulePlacement): void {
  for (const angle of rotation(placement)) {
    expect(Math.abs(angle)).toBeLessThan(0.1);
  }
}

/** The weapon's origin relative to the hardpoint bone it mounts on. */
function offsetFromHardpoint({ weapon, shoulder }: Mounted): Vec3 {
  const { bones } = loadModel(shoulder.modelId ?? '');
  const bone = bones.findIndex(({ name }) => name === weapon.socketName);
  const hardpoint = transformPoint(
    shoulder.world,
    positionOf(boneWorlds(bones)[bone])
  );
  const origin = positionOf(weapon.world);
  return origin.map((x, i) => x - hardpoint[i]) as Vec3;
}

function expectClose(actual: Vec3, expected: Vec3, tolerance: number): void {
  actual.forEach((x, i) =>
    expect(Math.abs(x - expected[i]), `axis ${i}`).toBeLessThan(tolerance)
  );
}

function adapterOffset(modelId: string | null, way: AdapterMountWay): Vec3 {
  const offset = loadModel(modelId ?? '').adapters.find(
    ({ mount_way }) => mount_way === way
  )?.offset;
  if (!offset) throw new Error(`${modelId}: no ${way} adapter`);
  return offset;
}

describe('weapon mounts: the socket decides the place, never the rotation', () => {
  const cases = [
    // shoulder, weapon socket, weapon, on top or held out beside
    ['ShoulderHitcher', 'Shoulder_Weapon_0', 'RelicThunder', 'top'],
    ['ShoulderKernel', 'Shoulder_Weapon_0', 'RelicThunder', 'side'],
    ['ShoulderNipper', 'Shoulder_Weapon_1', 'Gimcoil', 'top'],
    ['ShoulderNipper', 'Shoulder_Weapon_0', 'Gimcoil', 'side'],
  ] as const;
  for (const [shoulder, socket, weapon, kind] of cases) {
    for (const side of ['left', 'right'] as const) {
      it(`${weapon} on ${shoulder} ${socket} (${kind} socket), ${side}`, () => {
        const mounted = mount(shoulder, side, socket, weapon);
        expectUpright(mounted.weapon);
        const sideWay = side === 'left' ? 'Left' : 'Right';
        const way = kind === 'top' ? 'Standard' : sideWay;
        const offset = offsetFromHardpoint(mounted);
        expectClose(offset, adapterOffset(mounted.weapon.modelId, way), 0.1);
        // Robot-left is -Y: a side socket holds the weapon outward.
        const outward = side === 'left' ? -offset[1] : offset[1];
        if (kind === 'top') expect(Math.abs(outward)).toBeLessThan(1);
        else expect(outward).toBeGreaterThan(50);
      });
    }
  }
});

describe('weapon mounts: the adapter part', () => {
  // The mesh is stubbed: the published data may predate it.
  const mesh = (asset: string): ModelMesh => ({
    asset,
    verts: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    indices: [0, 1, 2],
    num_tris: 1,
  });
  const place = (shoulder: string, side: Side, withMesh: boolean) => {
    const id = 'BP_Weapon_RelicThunder.0';
    const original = loadModel(id);
    models.set(id, {
      ...original,
      adapters: original.adapters.map(({ mount_way, offset }) => ({
        mount_way,
        offset,
        ...(withMesh && { mesh: mesh(mount_way) }),
      })),
    });
    try {
      return mount(shoulder, side, 'Shoulder_Weapon_0', 'RelicThunder');
    } finally {
      models.set(id, original);
    }
  };

  for (const [shoulder, side, way] of [
    ['ShoulderHitcher', 'right', 'Standard'],
    ['ShoulderKernel', 'right', 'Right'],
    ['ShoulderKernel', 'left', 'Left'],
  ] as const) {
    it(`sits on the hardpoint: ${shoulder} ${side} uses the ${way} one`, () => {
      const { weapon, shoulder: parent } = place(shoulder, side, true);
      expect(weapon.adapter?.mesh.asset).toBe(way);
      const at = positionOf(weapon.adapter?.world ?? weapon.world);
      const offset = adapterOffset(weapon.modelId, way);
      const origin = positionOf(weapon.world);
      expectClose(origin.map((x, i) => x - at[i]) as Vec3, offset, 0.01);
      expect(parent.adapter).toBeNull();
    });
  }

  it('is null when the data has no mesh, and the weapon stays put', () => {
    const without = place('ShoulderKernel', 'right', false).weapon;
    const having = place('ShoulderKernel', 'right', true).weapon;
    expect(without.adapter).toBeNull();
    expect(without.world.elements).toEqual(having.world.elements);
  });
});

describe('weapon mounts: hardpoints that once had a rotation override', () => {
  it('Garuda left holds both weapons upright', () => {
    for (const socket of ['Shoulder_Weapon_0', 'Shoulder_Weapon_1']) {
      expectUpright(mount('ShoulderGaruda', 'left', socket, 'Gimcoil').weapon);
    }
  });

  for (const [bot, weapon] of [
    ['Spire', 'Cascade'],
    ['Norna', 'Coriolis'],
  ]) {
    it(`${bot} right points straight ahead, mirroring the left`, () => {
      const socket = 'Shoulder_Weapon_0';
      const left = mount(`ShoulderL${bot}`, 'left', socket, weapon).weapon;
      const right = mount(`ShoulderR${bot}`, 'right', socket, weapon).weapon;
      expectUpright(left);
      expectUpright(right);
      const [x, y, z] = positionOf(left.world);
      expectClose(positionOf(right.world), [x, -y, z], 1);
    });
  }
});

// Scrubber was not checked in game: it mounts with Hive's own adapter
// Blueprints on the same shoulders, so the data gives it Hive's mount.
describe('weapon mounts: weapons with a model per side', () => {
  const onMatriarch = (side: Side, weapon: string) =>
    mount(
      side === 'left' ? 'ShoulderLMatriarch' : 'ShoulderRMatriarch',
      side,
      'Shoulder_Weapon_0',
      weapon
    );

  for (const weapon of ['Hive', 'Scrubber']) {
    it(`${weapon} renders the model labeled for its side, on its adapter`, () => {
      for (const [side, suffix, way] of [
        ['left', 'L', 'Left'],
        ['right', 'R', 'Right'],
      ] as const) {
        const mounted = onMatriarch(side, weapon);
        const { modelId } = mounted.weapon;
        expect(modelId).toBe(`BP_Weapon_${weapon}_${suffix}.0`);
        expectUpright(mounted.weapon);
        expectClose(
          offsetFromHardpoint(mounted),
          adapterOffset(modelId, way),
          0.1
        );
      }
    });

    it(`${weapon} mirrors across the center plane`, () => {
      const center = (side: Side): Vec3 => {
        const { world, modelId } = onMatriarch(side, weapon).weapon;
        const c = meshBounds(loadModel(modelId ?? '')).getCenter(new Vector3());
        return transformPoint(world, [c.x, c.y, c.z]);
      };
      const [x, y, z] = center('left');
      // Within 5 cm: Scrubber's two meshes pose the reload arm differently.
      expectClose(center('right'), [x, -y, z], 5);
    });
  }

  it("Hive's side tube is on the outer lower side", () => {
    for (const side of ['left', 'right'] as const) {
      const { world, modelId } = onMatriarch(side, 'Hive').weapon;
      const { bones } = loadModel(modelId ?? '');
      const at = (name: string): Vec3 =>
        transformPoint(
          world,
          positionOf(
            boneWorlds(bones)[bones.findIndex((bone) => bone.name === name)]
          )
        );
      const [, tubeY, tubeZ] = at('Tube');
      const [, barrelY, barrelZ] = at('Mid_Scale');
      expect(Math.abs(tubeY)).toBeGreaterThan(Math.abs(barrelY) + 50);
      expect(tubeZ).toBeLessThan(barrelZ - 50);
    }
  });
});
