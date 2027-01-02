/**
 * The ram bot's model: a biped built from procedural armour, and the light
 * and sparks that show its ability. Invented; nothing here is the game's.
 */
import * as THREE from 'three';
import { vec } from '../../../../movement/math/vec';
import type { Vec3 } from '../../../../../types/model';
import type { ChassisPlate, Nozzle, RamVisual } from '../ram_visual';
import { buildArm, buildBlade, buildPauldron } from './arms';
import {
  lightGeometry,
  newBuild,
  solidGeometry,
  type Build,
  type Copy,
  type Side,
} from './build';
import { Glow } from './glow';
import { buildHorn, buildSkull } from './head';
import {
  buildAnkle,
  buildCannon,
  buildHeel,
  buildKneeRam,
  buildPastern,
  buildPelvis,
  buildShin,
  buildSkirt,
  buildThigh,
  buildToes,
  CALF_NOZZLE,
} from './legs';
import { boneName, toBone, type BoneName } from './skeleton';
import { Sparks } from './sparks';
import { SurfaceMaterial } from './surface_material';
import {
  BACK_NOZZLE,
  buildHull,
  buildSpine,
  buildStacks,
  buildThruster,
  buildWaist,
} from './torso';

type Builder = (build: Build) => void;

const built = (...builders: Builder[]): Build => {
  const build = newBuild();
  for (const add of builders) add(build);
  return build;
};

/** The middle as written, the right half on both sides. */
const symmetric = (middle: Build, half: Build): Copy[] => [
  { build: middle, side: 1 },
  { build: half, side: 1 },
  { build: half, side: -1 },
];

/** What rides on each leg bone. */
const LEG: readonly (readonly [BoneName, Builder])[] = [
  ['ThigIK_*', buildThigh],
  ['KneeTop_*_KneeShield', buildKneeRam],
  ['KneeTop_*', buildShin],
  ['KneeLow_*', buildCannon],
  ['FootY_*', buildAnkle],
  ['FootZ_*', buildPastern],
  ['FootFront_*', buildToes],
  ['FootBack_*', buildHeel],
];

const SIDES: readonly Side[] = [1, -1];

function nozzle(
  bone: BoneName,
  side: Side,
  use: Nozzle['use'],
  { mouth, axis, radius }: { mouth: Vec3; axis: Vec3; radius: number }
): Nozzle {
  const matrix = toBone(bone, side);
  const position = new THREE.Vector3(mouth[0], mouth[1] * side, mouth[2]);
  position.applyMatrix4(matrix);
  const direction = new THREE.Vector3(axis[0], axis[1] * side, axis[2]);
  direction.transformDirection(matrix);
  return {
    bone: boneName(bone, side),
    position: vec(position.x, position.y, position.z),
    direction: vec(direction.x, direction.y, direction.z),
    radius,
    use,
  };
}

export function createRamVisual(): RamVisual {
  const geometries: THREE.BufferGeometry[] = [];
  const paint = new SurfaceMaterial();
  const glow = new Glow();
  const sparks = new Sparks();

  /** `copies` as meshes in a bone's space: one per material they use. */
  const meshes = (copies: readonly Copy[], matrix: THREE.Matrix4) => {
    const group = new THREE.Group();
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
      geometries.push(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      const solid = material === paint;
      mesh.castShadow = solid;
      mesh.receiveShadow = solid;
      // Light adds to the hot steel, so it is drawn after it.
      if (!solid && material !== glow.heat) mesh.renderOrder = 1;
      group.add(mesh);
    };
    add(solidGeometry(copies, matrix), paint);
    for (const [pick, material] of [
      [(b: Build) => b.seams.core, glow.seamCore],
      [(b: Build) => b.seams.halo, glow.seamHalo],
      [(b: Build) => b.edges.core, glow.edgeCore],
      [(b: Build) => b.edges.halo, glow.edgeHalo],
      [(b: Build) => b.heat, glow.heat],
    ] as const) {
      const geometry = lightGeometry(
        copies.map(({ build, side }) => ({ lights: pick(build), side })),
        matrix,
        material === glow.heat
      );
      if (geometry) add(geometry, material);
    }
    return group;
  };

  const torso = meshes(
    symmetric(
      built(buildSpine, buildWaist, buildSkull),
      built(
        buildHull,
        buildThruster,
        buildStacks,
        buildHorn,
        buildPauldron,
        buildArm,
        buildBlade
      )
    ),
    toBone('Torso', 1)
  );
  const plates: ChassisPlate[] = [
    {
      bone: 'Pelvis',
      group: meshes(
        symmetric(built(buildSkirt), built(buildPelvis)),
        toBone('Pelvis', 1)
      ),
    },
    ...LEG.flatMap(([bone, builder]) => {
      const build = built(builder);
      return SIDES.map((side) => ({
        bone: boneName(bone, side),
        group: meshes([{ build, side }], toBone(bone, side)),
      }));
    }),
  ];

  return {
    torso,
    world: sparks.group,
    plates,
    nozzles: SIDES.flatMap((side) => [
      nozzle('Torso', side, 'back', BACK_NOZZLE),
      nozzle('KneeLow_*', side, 'down', CALF_NOZZLE),
    ]),
    hideChassis: true,
    update(state, seconds) {
      glow.update(state, seconds);
      sparks.update(state.hits, seconds);
    },
    dispose() {
      for (const geometry of geometries) geometry.dispose();
      paint.dispose();
      glow.dispose();
      sparks.dispose();
      for (const group of [torso, ...plates.map((plate) => plate.group)]) {
        group.removeFromParent();
        group.clear();
      }
      sparks.group.removeFromParent();
    },
  };
}
