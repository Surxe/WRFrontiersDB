/** The thrust at the body's nozzles: flames that stretch with use. */
import * as THREE from 'three';
import type { Nozzle } from '../ram_visual';

const LENGTH = { back: 640, down: 460 } as const;

const VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormal2;
varying vec3 vView;
void main() {
  vUv = uv;
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  vNormal2 = normalize(normalMatrix * normal);
  vView = normalize(-view.xyz);
  gl_Position = projectionMatrix * view;
}`;
const FRAGMENT = /* glsl */ `
uniform float power, now;
varying vec2 vUv;
varying vec3 vNormal2;
varying vec3 vView;
void main() {
  float along = clamp(vUv.y, 0.0, 1.0);  // 0 at the nozzle
  float core = pow(abs(dot(normalize(vNormal2), normalize(vView))), 1.6);
  float rings = 0.78 + 0.22 * sin(along * 34.0 - now * 90.0);
  float body = pow(1.0 - along, 1.7) * core * rings * power;
  vec3 color = mix(vec3(1.0, 0.24, 0.03), vec3(1.0, 0.8, 0.55), pow(1.0 - along, 3.0) * core);
  gl_FragColor = vec4(color * body * 3.2, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export interface Thrust {
  back: number;
  down: number;
}

export class Jets {
  /** One group per nozzle, in its bone's space. */
  readonly parts: { bone: string; group: THREE.Group }[] = [];
  private readonly flames: {
    mesh: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>;
    use: Nozzle['use'];
    seed: number;
  }[] = [];
  private readonly power: Thrust = { back: 0, down: 0 };

  constructor(nozzles: readonly Nozzle[]) {
    nozzles.forEach(({ bone, position, direction, radius, use }, i) => {
      // From the opening along +Y, which then turns to the jet's way.
      const geometry = new THREE.CylinderGeometry(0.12, 1, 1, 20, 1, true);
      geometry.translate(0, 0.5, 0);
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.ShaderMaterial({
          vertexShader: VERTEX,
          fragmentShader: FRAGMENT,
          uniforms: { power: { value: 0 }, now: { value: 0 } },
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        })
      );
      mesh.position.set(position.x, position.y, position.z);
      mesh.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(direction.x, direction.y, direction.z).normalize()
      );
      mesh.scale.set(radius, 1, radius);
      mesh.frustumCulled = false;
      const group = new THREE.Group();
      group.add(mesh);
      this.parts.push({ bone, group });
      this.flames.push({ mesh, use, seed: i * 1.7 });
    });
  }

  draw(now: number, thrust: Thrust, seconds: number): void {
    for (const use of ['back', 'down'] as const) {
      const rising = thrust[use] > this.power[use];
      this.power[use] +=
        (thrust[use] - this.power[use]) *
        (1 - Math.exp(-seconds / (rising ? 0.03 : 0.12)));
    }
    for (const { mesh, use, seed } of this.flames) {
      const power = this.power[use];
      mesh.visible = power > 0.02;
      const flicker = 1 + 0.12 * Math.sin(now * 71 + seed * 9);
      mesh.scale.y = Math.max(1, LENGTH[use] * power * flicker);
      mesh.material.uniforms.power.value = power;
      mesh.material.uniforms.now.value = now + seed;
    }
  }

  dispose(): void {
    for (const { mesh } of this.flames) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    for (const { group } of this.parts) group.removeFromParent();
  }
}
