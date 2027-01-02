/** The ram bot's model. A stand-in box until the modelled torso lands. */
import * as THREE from 'three';
import type { RamVisual } from '../ram_visual';

export function createRamVisual(): RamVisual {
  const torso = new THREE.Group();
  const world = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color: 0x884422 });
  const geometry = new THREE.BoxGeometry(900, 560, 480);
  const box = new THREE.Mesh(geometry, material);
  box.position.set(60, 0, 300);
  torso.add(box);
  return {
    torso,
    world,
    plates: [],
    update(state) {
      material.emissive.setHex(state.active ? 0xff5500 : 0x000000);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
