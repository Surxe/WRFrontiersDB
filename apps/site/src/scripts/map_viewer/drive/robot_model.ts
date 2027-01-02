/**
 * The robot model drawn on the movement capsule: the chassis's untextured
 * meshes and, behind the `hitboxes` toggle, its hitbox primitives (the
 * game's damage surfaces on the `CharacterMesh` profile, not what stops the
 * robot: the capsule alone collides, findings/robot-rotation-collision.md).
 * Both are built once in the model's space and carried by one group whose
 * matrix is the mesh pose (robot_pose.ts), so the hitboxes are always where
 * the model is. With a leg rig (setBones) the meshes and the hitboxes follow
 * its bones: UE moves each physics body to its bone's component-space
 * transform (USkeletalMeshComponent::UpdateKinematicBonesToAnim).
 */
import * as THREE from 'three';
import { toUeSpace } from '../../viewer3d/stage';
import { addModel } from '../../model_viewer/render/scene';
import type { MeshTransform } from '../../movement/rules/mesh_pose/mesh_pose';
import type { Vec3 } from '../../movement/math/vec';
import type { ModuleModel } from '../../../types/model';
import type { Transform } from '../../movement/math/transform';
import { hitboxPrimitives } from '../../robot/model/hitbox';
import { isFxMesh } from '../../robot/model/mesh';
import { poseMatrix } from './robot_pose';
import { PosedSkeleton } from './skinned_meshes';

/** Scene colors (data colors drawn over the map, like CapsuleMesh's). */
const COLORS = {
  mesh: 0x9aa0a6,
  hitbox: 0xe15759,
} as const;

export class RobotModel {
  /** UE-space root (toUeSpace), added to the scene. */
  readonly group = new THREE.Group();
  private readonly posed = new THREE.Group();
  private readonly hitboxes = new THREE.Group();
  /** Per hitbox: from where its geometry was built to its own frame. */
  private readonly toHitbox: readonly THREE.Matrix4[];
  private skeleton: PosedSkeleton | null = null;

  constructor(
    private readonly model: ModuleModel,
    showHitboxes: boolean
  ) {
    toUeSpace(this.group);
    this.posed.matrixAutoUpdate = false;
    const rest = new THREE.Matrix4();
    this.toHitbox = hitboxPrimitives(model, rest).map(({ m }) => m.invert());
    addModel(this.posed, model, rest, () => COLORS.mesh, {
      mesh: true,
      hitbox: false,
      meshOpacity: 1,
    });
    addModel(this.hitboxes, model, rest, () => COLORS.hitbox, {
      mesh: false,
      hitbox: true,
      meshOpacity: 1,
    });
    for (const child of this.hitboxes.children) {
      child.renderOrder = 11;
      child.matrixAutoUpdate = false;
    }
    this.hitboxes.visible = showHitboxes;
    this.posed.add(this.hitboxes);
    this.group.add(this.posed);
  }

  get hitboxesShown(): boolean {
    return this.hitboxes.visible;
  }

  setHitboxes(show: boolean): void {
    this.hitboxes.visible = show;
    this.placeHitboxes();
  }

  /** Draw the meshes and hitboxes by their bones from now on; `reference` is
   * the bones' transforms in the model's reference pose, where the hitboxes
   * already stand. */
  useBones(reference: readonly Transform[]): void {
    const skeleton = new PosedSkeleton(reference);
    // addModel's meshes, one per model mesh in order, then the hitboxes.
    const drawn = this.posed.children.filter(
      (child) => child instanceof THREE.Mesh
    );
    this.model.meshes
      .filter((mesh) => !isFxMesh(mesh))
      .forEach(({ asset, skin }, i) => {
        if (!skin) throw new Error(`${asset}: no skin in the data`);
        this.posed.remove(drawn[i]);
        this.posed.add(skeleton.skin(drawn[i], skin));
      });
    this.skeleton = skeleton;
  }

  /** The bones' transforms in the model's space (after useBones). */
  setBones(transforms: readonly Transform[]): void {
    this.skeleton?.pose(transforms);
    this.placeHitboxes();
  }

  /** Move the hitboxes to the posed bones; while hidden they stay behind. */
  private placeHitboxes(): void {
    if (!this.skeleton || !this.hitboxes.visible) return;
    const { worlds } = this.skeleton;
    hitboxPrimitives(this.model, new THREE.Matrix4(), worlds).forEach(
      ({ m }, i) => {
        const drawn = this.hitboxes.children[i];
        drawn.matrix.multiplyMatrices(m, this.toHitbox[i]);
        drawn.matrixWorldNeedsUpdate = true;
      }
    );
  }

  /** Place the model; `shift` moves it with the drawn capsule (the fixed
   * step's interpolation). */
  update(pose: MeshTransform, shift?: Vec3): void {
    this.posed.matrix.copy(poseMatrix(pose, shift));
    this.posed.matrixWorldNeedsUpdate = true;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.skeleton?.dispose();
    this.group.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.geometry.dispose();
        const materials = Array.isArray(node.material)
          ? node.material
          : [node.material];
        for (const material of materials) material.dispose();
      }
    });
  }
}
