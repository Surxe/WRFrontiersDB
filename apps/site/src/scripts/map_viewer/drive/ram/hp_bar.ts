/**
 * The HP bar over a dummy: a hit drops it at once and leaves the lost part
 * lit for a moment before it drains, so the size of the loss reads without a
 * number.
 */
import * as THREE from 'three';

/** Data colors, drawn over the map. */
const COLORS = { back: 0x14161a, lost: 0xfff0b0, left: 0xe5484d } as const;
/** World size at close range, cm; further away it keeps its size on screen. */
const WIDTH = 950;
const HEIGHT = 85;
const FULL_SIZE_DISTANCE = 7000;
const FRAME = 16;

const quad = new THREE.PlaneGeometry(1, 1);

export class HpBar {
  /** In scene space (not under a UE-space group): it faces the camera. */
  readonly group = new THREE.Group();
  private readonly lost: THREE.Mesh;
  private readonly left: THREE.Mesh;

  constructor() {
    const add = (color: number, order: number, opacity: number) => {
      const mesh = new THREE.Mesh(
        quad,
        new THREE.MeshBasicMaterial({
          color,
          opacity,
          transparent: true,
          depthTest: false,
          depthWrite: false,
        })
      );
      mesh.renderOrder = order;
      this.group.add(mesh);
      return mesh;
    };
    add(COLORS.back, 20, 0.8).scale.set(
      WIDTH + 2 * FRAME,
      HEIGHT + 2 * FRAME,
      1
    );
    this.lost = add(COLORS.lost, 21, 1);
    this.left = add(COLORS.left, 22, 1);
  }

  /** `left` and `lit` are shares of full HP; `lit` covers the lost part. */
  update(
    at: THREE.Vector3,
    camera: THREE.Camera,
    left: number,
    lit: number
  ): void {
    this.group.position.copy(at);
    this.group.quaternion.copy(camera.quaternion);
    const distance = camera.position.distanceTo(at);
    this.group.scale.setScalar(Math.max(1, distance / FULL_SIZE_DISTANCE));
    this.span(this.left, 0, left);
    this.span(this.lost, left, lit);
  }

  private span(mesh: THREE.Mesh, from: number, to: number): void {
    mesh.visible = to - from > 1e-3;
    if (!mesh.visible) return;
    mesh.scale.set((to - from) * WIDTH, HEIGHT, 1);
    mesh.position.x = ((from + to) / 2 - 0.5) * WIDTH;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const child of this.group.children)
      ((child as THREE.Mesh).material as THREE.Material).dispose();
  }
}
