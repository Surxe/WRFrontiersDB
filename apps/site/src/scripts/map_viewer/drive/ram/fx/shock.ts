/** The Repulsor's blast and a kill's: a shell of light that runs outwards,
 * and a ring along the ground. Placed by the time since. */
import * as THREE from 'three';

const SECONDS = 0.5;

const VERTEX = /* glsl */ `
varying vec3 vNormal2;
varying vec3 vView;
void main() {
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  vNormal2 = normalize(normalMatrix * normal);
  vView = normalize(-view.xyz);
  gl_Position = projectionMatrix * view;
}`;
const FRAGMENT = /* glsl */ `
uniform float k;
uniform vec3 color;
varying vec3 vNormal2;
varying vec3 vView;
void main() {
  float rim = pow(clamp(1.0 - abs(dot(normalize(vNormal2), normalize(vView))), 0.0, 1.0), 3.5);
  gl_FragColor = vec4(color * rim * 1.1 * pow(1.0 - k, 2.0), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

interface Blast {
  time: number;
  at: THREE.Vector3;
  reach: number;
  /** A pulse that travels, cm/s, and how long it lasts, s. */
  velocity?: THREE.Vector3;
  seconds?: number;
}

export class Shocks {
  readonly group = new THREE.Group();
  private blasts: Blast[] = [];
  private readonly shells: THREE.Mesh<
    THREE.SphereGeometry,
    THREE.ShaderMaterial
  >[];

  constructor() {
    const geometry = new THREE.SphereGeometry(1, 48, 32);
    this.shells = Array.from({ length: 10 }, () => {
      const shell = new THREE.Mesh(
        geometry,
        new THREE.ShaderMaterial({
          vertexShader: VERTEX,
          fragmentShader: FRAGMENT,
          uniforms: {
            k: { value: 0 },
            color: { value: new THREE.Color(1, 0.5, 0.2) },
          },
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        })
      );
      shell.visible = false;
      shell.frustumCulled = false;
      this.group.add(shell);
      return shell;
    });
  }

  add(blast: Blast): void {
    this.blasts.push(blast);
    this.blasts = this.blasts.slice(-this.shells.length);
  }

  draw(now: number): void {
    this.shells.forEach((shell, i) => {
      const blast = this.blasts[i];
      const since = blast ? now - blast.time : -1;
      const k = since / (blast?.seconds ?? SECONDS);
      shell.visible = k > 0 && k < 1;
      if (!shell.visible) return;
      shell.position.copy(blast.at);
      if (blast.velocity) shell.position.addScaledVector(blast.velocity, since);
      shell.scale.setScalar(blast.reach * (1 - (1 - k) ** 3) + 1);
      shell.material.uniforms.k.value = k;
    });
  }

  clear(): void {
    this.blasts = [];
  }

  dispose(): void {
    this.group.removeFromParent();
    this.shells[0].geometry.dispose();
    for (const shell of this.shells) shell.material.dispose();
  }
}
