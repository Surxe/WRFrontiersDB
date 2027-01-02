/**
 * The chassis model drawn with its bones posed: one three.js SkinnedMesh
 * per model mesh, all on the same bones. The bones' transforms are given in
 * the model's space each frame (movement/rules/mesh_pose/rig/leg_rig.ts),
 * so the bones have no hierarchy of their own here.
 */
import * as THREE from 'three';
import type { Transform } from '../../movement/math/transform';
import type { MeshSkin } from '../../../types/model';

/** The most bones one vertex follows in three.js. */
const INFLUENCES = 4;
/** The most a vertex's other bones may weigh to be left out: 359 vertices
 * of Nipper's front left leg have a fifth, of 0.8 % at most. */
const TRACE = 0.01;

/** A skin as vertex attributes: four bones and weights per vertex. */
export function skinAttributes(
  skin: MeshSkin,
  vertexCount: number
): { indices: Uint16Array; weights: Float32Array } {
  const indices = new Uint16Array(vertexCount * INFLUENCES);
  const weights = new Float32Array(vertexCount * INFLUENCES);
  let vertex = 0;
  for (let i = 0; i < skin.runs.length; i += 2) {
    const end = vertex + skin.runs[i + 1];
    for (; vertex < end; vertex++) {
      indices[vertex * INFLUENCES] = skin.runs[i];
      weights[vertex * INFLUENCES] = 1;
    }
  }
  if (vertex !== vertexCount)
    throw new Error(`skin: ${vertex} of ${vertexCount} vertices have a bone`);
  for (const [at, ...pairs] of skin.blends) {
    // The heaviest come first.
    const kept = pairs.slice(0, INFLUENCES * 2);
    const sum = (list: number[]) =>
      list.reduce((total, v, i) => (i % 2 === 1 ? total + v : total), 0);
    if (sum(pairs.slice(INFLUENCES * 2)) > TRACE)
      throw new Error(`skin: vertex ${at} follows too many bones`);
    const share = pairs.length > kept.length ? sum(pairs) / sum(kept) : 1;
    for (let i = 0; i < kept.length; i += 2) {
      indices[at * INFLUENCES + i / 2] = kept[i];
      weights[at * INFLUENCES + i / 2] = kept[i + 1] * share;
    }
  }
  return { indices, weights };
}

export const transformMatrix = (t: Transform): THREE.Matrix4 =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(t.Translation.x, t.Translation.y, t.Translation.z),
    new THREE.Quaternion(...t.Rotation),
    new THREE.Vector3(t.Scale3D.x, t.Scale3D.y, t.Scale3D.z)
  );

export class PosedSkeleton {
  /** The posed bones' matrices in the model's space. */
  readonly worlds: readonly THREE.Matrix4[];
  private readonly bones: THREE.Bone[];
  private readonly inverses: THREE.Matrix4[];
  /** One for the meshes bound to the reference pose, and one for each that
   * is not. */
  private readonly skeletons: THREE.Skeleton[] = [];

  /** `reference`: the bones' transforms the meshes' vertices are given in,
   * but for the bones a skin has its own of. */
  constructor(reference: readonly Transform[]) {
    this.bones = reference.map(() => new THREE.Bone());
    this.worlds = this.bones.map((bone) => bone.matrixWorld);
    this.inverses = reference.map((t) => transformMatrix(t).invert());
    this.skeletons.push(new THREE.Skeleton(this.bones, this.inverses));
    this.pose(reference);
  }

  private skeletonFor({ bind }: MeshSkin): THREE.Skeleton {
    if (!bind) return this.skeletons[0];
    const inverses = [...this.inverses];
    for (const [bone, ...rows] of bind)
      inverses[bone] = new THREE.Matrix4()
        .fromArray([...rows, 0, 0, 0, 1])
        .transpose()
        .invert();
    const skeleton = new THREE.Skeleton(this.bones, inverses);
    this.skeletons.push(skeleton);
    return skeleton;
  }

  /** The bones' transforms in the model's space. */
  pose(transforms: readonly Transform[]): void {
    transforms.forEach((t, i) => {
      this.bones[i].matrixWorld.copy(transformMatrix(t));
    });
  }

  /** The mesh's skinned replacement, with its geometry and material. */
  skin(
    mesh: THREE.Mesh<THREE.BufferGeometry>,
    skin: MeshSkin
  ): THREE.SkinnedMesh {
    const { geometry, material } = mesh;
    const { indices, weights } = skinAttributes(
      skin,
      geometry.getAttribute('position').count
    );
    geometry.setAttribute(
      'skinIndex',
      new THREE.BufferAttribute(indices, INFLUENCES)
    );
    geometry.setAttribute(
      'skinWeight',
      new THREE.BufferAttribute(weights, INFLUENCES)
    );
    const skinned = new THREE.SkinnedMesh(geometry, material);
    // The bones are in the mesh's own space, not the world's.
    skinned.bindMode = THREE.DetachedBindMode;
    skinned.bind(this.skeletonFor(skin), new THREE.Matrix4());
    // Its bounds are the unposed mesh's.
    skinned.frustumCulled = false;
    return skinned;
  }

  dispose(): void {
    for (const skeleton of this.skeletons) skeleton.dispose();
  }
}
