import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { Matrix4, Vector3 } from 'three';
import { hitboxPrimitives } from '../../src/scripts/robot/model/hitbox';
import { measureView } from '../../src/scripts/robot/hitbox_area/measure';
import type { Bone, ModuleModel } from '../../src/types/model';

// The robot pages' hitboxes against the real game data: the root bone counts,
// as in the engine (UpdateKinematicBonesToAnim).
const modelsDir = path.join(
  process.cwd(),
  'WRFrontiersDB-Data',
  'current',
  'Models'
);
const readModel = (file: string): ModuleModel =>
  JSON.parse(
    fs.readFileSync(path.join(modelsDir, file), 'utf8')
  ) as ModuleModel;

const rootOf = ({ bones }: ModuleModel): Bone =>
  bones.find(({ parent }) => parent < 0)!;

/** The model with its root bone at the origin, unscaled. */
const withoutRoot = (model: ModuleModel): ModuleModel => ({
  ...model,
  bones: model.bones.map((bone) =>
    bone.parent < 0
      ? { ...bone, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1] }
      : bone
  ),
});

const centres = (model: ModuleModel): Vector3[] =>
  hitboxPrimitives(model, new Matrix4()).map(({ m }) =>
    new Vector3().setFromMatrixPosition(m)
  );

const sideArea = (model: ModuleModel): number =>
  measureView(
    [
      {
        primitives: hitboxPrimitives(model, new Matrix4()),
        moduleIndex: 0,
        zone: null,
        pool: 0,
        weapon: false,
      },
    ],
    1,
    'left',
    2
  ).pools[0].alone;

describe('hitboxes on the reference pose', () => {
  it.each(['BP_Module_Artemis_Chassis.0', 'BP_Module_Nipper_ShoulderL.0'])(
    "%s: moved by the root bone's offset",
    (id) => {
      const model = readModel(`${id}.json`);
      const offset = new Vector3(...rootOf(model).pos);
      expect(offset.length()).toBeGreaterThan(5);
      const bare = centres(withoutRoot(model));
      centres(model).forEach((centre, i) => {
        expect(centre.distanceTo(bare[i].add(offset))).toBeLessThan(0.01);
      });
    }
  );

  it.each([
    'BP_Weapon_Pulsar.0',
    'BP_Weapon_Toccata.0',
    'BP_Weapon_Vortex.0',
    'BP_Module_Anansi_Chassis.0',
  ])("%s: sized, and measured, by the root bone's scale", (id) => {
    const model = readModel(`${id}.json`);
    const [scale] = rootOf(model).scale ?? [1];
    expect(Math.abs(scale - 1)).toBeGreaterThan(0.05);
    const ratio = sideArea(model) / sideArea(withoutRoot(model));
    expect(Math.abs(ratio / scale ** 2 - 1)).toBeLessThan(0.01);
  });
});

describe('root bones', () => {
  // Mounts and hitboxes use the root bone. A skeleton with the module's mount
  // height baked into it would count that height twice; the Parser once
  // exported some so. Real offsets are 10 cm at most.
  it('carry no mount height', () => {
    const baked = fs
      .readdirSync(modelsDir)
      .filter((file) => /_(Chassis|Torso|Shoulder)/.test(file))
      .map((file) => ({ file, model: readModel(file) }))
      .filter(({ model }) => model.bones.length > 0)
      .filter(({ model }) => Math.hypot(...rootOf(model).pos) > 20)
      .map(({ file }) => file);
    expect(baked).toEqual([]);
  }, 30_000); // reads some 150 models
});
