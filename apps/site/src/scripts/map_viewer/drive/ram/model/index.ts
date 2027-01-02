/**
 * The ram bot's model: a body built from procedural plates, armour on the
 * chassis, and the light and sparks that show the ability. Invented; nothing
 * here is the game's.
 */
import * as THREE from 'three';
import type { ChassisPlate, RamVisual } from '../ram_visual';
import { newBuild, type Build } from './build';
import { Glow } from './glow';
import { buildHull } from './hull';
import { buildChassisParts } from './plates';
import { buildProw } from './prow';
import { buildShoulders } from './shoulders';
import { Sparks } from './sparks';

/** What the torso's plates face away from. */
const TORSO_CORE: readonly [number, number, number] = [0, 0, 250];

export function createRamVisual(): RamVisual {
  const geometries: THREE.BufferGeometry[] = [];
  const paint = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.62,
    metalness: 0.25,
  });
  const glow = new Glow();
  const sparks = new Sparks();

  /** `build` as meshes: one per material it uses. */
  const meshes = (build: Build): THREE.Group => {
    const group = new THREE.Group();
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
      geometries.push(geometry);
      const mesh = new THREE.Mesh(geometry, material);
      // Light adds to the hot steel, so it is drawn after it.
      if (material !== glow.heat) mesh.renderOrder = 1;
      group.add(mesh);
    };
    add(build.solids.merge(), paint);
    for (const [lights, material] of [
      [build.seams.core, glow.seamCore],
      [build.seams.halo, glow.seamHalo],
      [build.edges.core, glow.edgeCore],
      [build.edges.halo, glow.edgeHalo],
      [build.heat, glow.heat],
    ] as const) {
      if (!lights.empty) add(lights.geometry(material === glow.heat), material);
    }
    return group;
  };

  const body = newBuild([...TORSO_CORE]);
  buildHull(body);
  buildShoulders(body);
  buildProw(body);
  const torso = meshes(body);

  const plates = buildChassisParts().map(
    ({ bone, origin: [x, y, z], build }): ChassisPlate => {
      const group = new THREE.Group();
      const part = meshes(build);
      part.position.set(-x, -y, -z);
      group.add(part);
      return { bone, group };
    }
  );

  return {
    torso,
    world: sparks.group,
    plates,
    update(state, seconds) {
      glow.update(state, seconds);
      sparks.update(state.hits, seconds);
    },
    dispose() {
      for (const geometry of geometries) geometry.dispose();
      paint.dispose();
      glow.dispose();
      sparks.dispose();
      for (const { group } of [{ group: torso }, ...plates]) {
        group.removeFromParent();
        group.clear();
      }
      sparks.group.removeFromParent();
    },
  };
}
