/**
 * The robot model drawn on the movement capsule: the chassis's untextured
 * meshes and, behind the `hitboxes` toggle, its hitbox primitives (the
 * game's damage surfaces on the `CharacterMesh` profile, not what stops the
 * robot: the capsule alone collides, findings/robot-rotation-collision.md).
 * Both are built once in the model's space and carried by one group whose
 * matrix is the mesh pose (robot_pose.ts), so the hitboxes are always where
 * the model is. With a leg rig (setBones) the meshes follow its bones; the
 * hitboxes then still stand as in the reference pose.
 */
import * as THREE from 'three';
import { toUeSpace } from '../../viewer3d/stage';
import { addModel } from '../../model_viewer/render/scene';
import type { MeshTransform } from '../../movement/rules/mesh_pose/mesh_pose';
import type { Vec3 } from '../../movement/math/vec';
import type { ModuleModel } from '../../../types/model';
import type { Transform } from '../../movement/math/transform';
import { isFxMesh } from '../../robot/model/mesh';
import { boneWorlds } from '../../robot/model/math';
import { poseMatrix } from './robot_pose';
import { PosedSkeleton, transformMatrix } from './skinned_meshes';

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
  private skeleton: PosedSkeleton | null = null;
  /** What rides on a bone (attach). */
  private readonly attached: { bone: number; group: THREE.Group }[] = [];

  constructor(
    private readonly model: ModuleModel,
    showHitboxes: boolean
  ) {
    toUeSpace(this.group);
    this.posed.matrixAutoUpdate = false;
    const rest = new THREE.Matrix4();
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
    for (const child of this.hitboxes.children) child.renderOrder = 11;
    this.hitboxes.visible = showHitboxes;
    this.posed.add(this.hitboxes);
    this.group.add(this.posed);
  }

  get hitboxesShown(): boolean {
    return this.hitboxes.visible;
  }

  setHitboxes(show: boolean): void {
    this.hitboxes.visible = show;
  }

  /** Draw the meshes by their bones from now on; `reference` is the
   * bones' transforms in the model's reference pose. */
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
    for (const { bone, group } of this.attached)
      group.matrix.copy(transformMatrix(transforms[bone]));
  }

  /** Draw the meshes in another color. */
  tint(color: number): void {
    for (const child of this.posed.children)
      if (
        child instanceof THREE.Mesh &&
        child.material instanceof THREE.MeshStandardMaterial
      )
        child.material.color.setHex(color);
  }

  /** Carry `group` on a bone, in the bone's space. */
  attach(name: string, group: THREE.Group): void {
    const bone = this.model.bones.findIndex((b) => b.name === name);
    if (bone < 0) throw new Error(`${this.model.id}: no ${name} bone`);
    group.matrixAutoUpdate = false;
    group.matrix.copy(boneWorlds(this.model.bones)[bone]);
    this.posed.add(group);
    this.attached.push({ bone, group });
  }

  /** Place the model; `shift` moves it with the drawn capsule (the fixed
   * step's interpolation); `size` draws it larger about a point that stays
   * in place (the ground under a larger robot). */
  update(
    pose: MeshTransform,
    shift?: Vec3,
    size?: { scale: number; about: Vec3 }
  ): void {
    this.posed.matrix.copy(poseMatrix(pose, shift));
    if (size) {
      const { scale, about } = size;
      this.posed.matrix.premultiply(
        new THREE.Matrix4()
          .makeScale(scale, scale, scale)
          .setPosition(
            about.x * (1 - scale),
            about.y * (1 - scale),
            about.z * (1 - scale)
          )
      );
    }
    this.posed.matrixWorldNeedsUpdate = true;
  }

  dispose(): void {
    this.group.removeFromParent();
    // Whoever attached them disposes of them.
    for (const { group } of this.attached) group.removeFromParent();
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
