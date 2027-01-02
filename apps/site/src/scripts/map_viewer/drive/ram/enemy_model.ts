/**
 * A dummy's body: a stock chassis with its torso and shoulders from the
 * Data, in one geometry, and the same triangles in chunks for when it breaks
 * apart. The chunks follow the model's own separate parts (armour plates,
 * joints), grouped by where they are, so the breaks look natural.
 */
import * as THREE from 'three';
import { fetchJson } from '../../../data/fetch';
import type { ModuleModel } from '../../../../types/model';
import { boneWorlds, multiply } from '../../../robot/model/math';
import { isFxMesh } from '../../../robot/model/mesh';

export interface Chunk {
  geometry: THREE.BufferGeometry;
  /** Its middle, in the model's space (UE cm, ground at z 0). */
  centre: THREE.Vector3;
}

export interface EnemyModel {
  whole: THREE.BufferGeometry;
  chunks: readonly Chunk[];
}

/** Cells a model is cut into, along X, Y and Z. */
const CELLS = [3, 3, 4] as const;

type Placed = { model: ModuleModel; world: THREE.Matrix4 };

/** `BP_Module_Loki_Chassis.0` -> the robot's module `part`. */
const sibling = (chassisId: string, part: string): string =>
  chassisId.replace('_Chassis', `_${part}`);

async function placeParts(
  dataRoot: string,
  chassisId: string
): Promise<Placed[]> {
  const load = (id: string) =>
    fetchJson<ModuleModel>(`${dataRoot}/Models/${id}.json`);
  const [chassis, torso, left, right] = await Promise.all([
    load(chassisId),
    load(sibling(chassisId, 'Torso')),
    load(sibling(chassisId, 'ShoulderL')),
    load(sibling(chassisId, 'ShoulderR')),
  ]);
  const boneOf = (model: ModuleModel, name: string): THREE.Matrix4 => {
    const index = model.bones.findIndex((b) => b.name === name);
    if (index < 0) throw new Error(`${model.id}: no ${name} bone`);
    return boneWorlds(model.bones)[index];
  };
  const torsoWorld = boneOf(chassis, 'Torso');
  const shoulder = (name: string) => multiply(torsoWorld, boneOf(torso, name));
  return [
    { model: chassis, world: new THREE.Matrix4() },
    { model: torso, world: torsoWorld },
    { model: left, world: shoulder('Shoulder_L') },
    { model: right, world: shoulder('Shoulder_R') },
  ];
}

/** The separate part each vertex belongs to (union-find over triangles). */
function parts(indices: readonly number[], count: number): Int32Array {
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let i = 0; i < indices.length; i += 3) {
    const a = root(indices[i]);
    parent[root(indices[i + 1])] = a;
    parent[root(indices[i + 2])] = a;
  }
  return parent.map((_, i) => root(i));
}

function build(placed: readonly Placed[]): EnemyModel {
  const meshes = placed.flatMap(({ model, world }) =>
    model.meshes
      .filter((mesh) => !isFxMesh(mesh))
      .map((mesh) => {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute(
          'position',
          new THREE.Float32BufferAttribute(mesh.verts, 3)
        );
        geometry.setIndex(mesh.indices);
        geometry.computeVertexNormals();
        geometry.applyMatrix4(world);
        return { geometry, part: parts(mesh.indices, mesh.verts.length / 3) };
      })
  );
  const total = meshes.reduce((n, m) => n + m.part.length, 0);
  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const part = new Int32Array(total);
  const index: number[] = [];
  let at = 0;
  for (const { geometry, part: own } of meshes) {
    position.set(geometry.getAttribute('position').array, at * 3);
    normal.set(geometry.getAttribute('normal').array, at * 3);
    own.forEach((p, i) => (part[at + i] = at + p));
    for (const i of geometry.index!.array) index.push(at + i);
    at += own.length;
    geometry.dispose();
  }
  const attributes = {
    position: new THREE.BufferAttribute(position, 3),
    normal: new THREE.BufferAttribute(normal, 3),
  };
  const geometryOf = (indices: number[]): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', attributes.position);
    g.setAttribute('normal', attributes.normal);
    g.setIndex(indices);
    return g;
  };
  const whole = geometryOf(index);
  whole.computeBoundingBox();
  return {
    whole,
    chunks: cut(whole.boundingBox!, position, part, index, geometryOf),
  };
}

function cut(
  bounds: THREE.Box3,
  position: Float32Array,
  part: Int32Array,
  index: readonly number[],
  geometryOf: (indices: number[]) => THREE.BufferGeometry
): Chunk[] {
  // Each part's middle decides the cell all of it goes to.
  const sums = new Map<number, [number, number, number, number]>();
  part.forEach((p, i) => {
    const s = sums.get(p) ?? [0, 0, 0, 0];
    for (let k = 0; k < 3; k++) s[k] += position[i * 3 + k];
    s[3]++;
    sums.set(p, s);
  });
  const size = bounds.getSize(new THREE.Vector3()).toArray();
  const low = bounds.min.toArray();
  const cellOf = new Map<number, number>();
  for (const [p, s] of sums) {
    const [x, y, z] = CELLS.map((n, k) =>
      Math.min(n - 1, Math.floor(((s[k] / s[3] - low[k]) / size[k]) * n))
    );
    cellOf.set(p, x + CELLS[0] * (y + CELLS[1] * z));
  }
  const cells = new Map<number, number[]>();
  for (let i = 0; i < index.length; i += 3) {
    const cell = cellOf.get(part[index[i]])!;
    const list = cells.get(cell) ?? [];
    list.push(index[i], index[i + 1], index[i + 2]);
    cells.set(cell, list);
  }
  return [...cells.values()].map((indices) => {
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    for (const i of indices) box.expandByPoint(p.fromArray(position, i * 3));
    return {
      geometry: geometryOf(indices),
      centre: box.getCenter(new THREE.Vector3()),
    };
  });
}

/** The models the dummies need, by chassis id. */
export async function loadEnemyModels(
  dataRoot: string,
  chassisIds: readonly string[]
): Promise<Map<string, EnemyModel>> {
  const ids = [...new Set(chassisIds)];
  const models = await Promise.all(
    ids.map(async (id) => build(await placeParts(dataRoot, id)))
  );
  return new Map(ids.map((id, i) => [id, models[i]]));
}
