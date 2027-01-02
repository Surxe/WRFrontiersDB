/** Two ribbons of light behind the robot while Ram is active: they draw its
 * path through the air. Made from where it was at each simulated frame. */
import * as THREE from 'three';

const SECONDS = 0.3;
const POINTS = 64;
const WIDTH = 11;

interface Sample {
  time: number;
  at: THREE.Vector3;
  strength: number;
}

const VERTEX = /* glsl */ `
attribute float fade;
varying float vFade;
void main() {
  vFade = fade;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const FRAGMENT = /* glsl */ `
varying float vFade;
void main() {
  vec3 color = mix(vec3(1.0, 0.16, 0.02), vec3(1.0, 0.62, 0.28), vFade);
  gl_FragColor = vec4(color * 0.9 * vFade * vFade * vFade, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Trail {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private samples: Sample[] = [];

  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(POINTS * 2 * 3), 3)
    );
    geometry.setAttribute(
      'fade',
      new THREE.BufferAttribute(new Float32Array(POINTS * 2), 1)
    );
    const index: number[] = [];
    for (let i = 0; i < POINTS - 1; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
  }

  add(time: number, at: THREE.Vector3, strength: number): void {
    this.samples.push({ time, at, strength });
    this.samples = this.samples.filter((s) => s.time > time - SECONDS - 0.2);
  }

  /** `head`: where it starts now. */
  draw(now: number, head: THREE.Vector3): void {
    const past = this.samples.filter(
      (s) => s.time <= now && s.time > now - SECONDS
    );
    const first = past.at(-1);
    const line = first
      ? [...past, { time: now, at: head, strength: first.strength }]
      : [];
    const position = this.mesh.geometry.getAttribute('position');
    const fade = this.mesh.geometry.getAttribute('fade');
    this.mesh.visible = line.length > 1;
    if (!this.mesh.visible) return;
    for (let i = 0; i < POINTS; i++) {
      const s = line[Math.min(line.length - 1, i)];
      const k = Math.max(0, 1 - (now - s.time) / SECONDS);
      const half = WIDTH * (0.3 + 0.7 * k);
      position.setXYZ(i * 2, s.at.x, s.at.y, s.at.z - half);
      position.setXYZ(i * 2 + 1, s.at.x, s.at.y, s.at.z + half);
      fade.setX(i * 2, k * s.strength);
      fade.setX(i * 2 + 1, k * s.strength);
    }
    position.needsUpdate = fade.needsUpdate = true;
  }

  clear(): void {
    this.samples = [];
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
