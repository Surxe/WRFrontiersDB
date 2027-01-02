/**
 * Soft round particles whose whole flight is worked out on the graphics
 * card from when and how each was born: the drawn time alone places them,
 * so they slow down with the cinematic and stand still while it is paused.
 * A ring buffer: the newest replace the oldest.
 */
import * as THREE from 'three';
import type { Vec3 } from '../../../../movement/math/vec';

export interface Particle {
  /** Simulated time of birth, and how long it lives, s. */
  born: number;
  life: number;
  /** UE cm, cm/s. */
  at: Vec3;
  velocity: Vec3;
  /** Share of the speed lost per second, and the pull down, cm/s2. */
  drag: number;
  gravity: number;
  /** Radius at birth and at the end, cm. */
  from: number;
  to: number;
  color: THREE.Color;
  opacity: number;
}

const VERTEX = /* glsl */ `
attribute vec4 birth;    // place, time
attribute vec4 launch;   // velocity, life
attribute vec4 shape;    // from, to, drag, gravity
attribute vec4 tint;     // color, opacity
uniform float now;
varying vec2 vUv;
varying vec4 vTint;
varying float vAge;
varying float vSeed;
varying float vDepth;
void main() {
  float t = now - birth.w;
  float k = t / launch.w;
  if (t < 0.0 || k >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float drag = max(shape.z, 1e-3);
  vec3 p = birth.xyz + launch.xyz * (1.0 - exp(-drag * t)) / drag;
  p.z -= 0.5 * shape.w * t * t;
  float size = mix(shape.x, shape.y, 1.0 - pow(1.0 - k, 2.5));
  vSeed = fract(birth.w * 91.7 + birth.x * 0.013 + birth.y * 0.017);
  float turn = vSeed * 6.28 + (vSeed - 0.5) * 1.6 * t;
  vec2 corner = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * position.xy;
  vec4 view = modelViewMatrix * vec4(p, 1.0);
  view.xy += corner * size;
  gl_Position = projectionMatrix * view;
  vUv = position.xy;
  vTint = tint;
  vAge = k;
  vDepth = -view.z;
}`;

const FRAGMENT = /* glsl */ `
uniform float glow;
uniform vec3 haze;
varying vec2 vUv;
varying vec4 vTint;
varying float vAge;
varying float vSeed;
varying float vDepth;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  float r = length(vUv);
  if (r >= 1.0) discard;
  float body;
  if (glow > 0.5) {
    body = pow(1.0 - r, 2.0);
  } else {
    float puff = noise(vUv * 2.2 + vSeed * 40.0) * 0.65 + noise(vUv * 5.0 + vSeed * 90.0) * 0.35;
    body = smoothstep(1.0, 0.15, r + (puff - 0.5) * 0.9) * (0.55 + 0.45 * puff);
  }
  float fade = glow > 0.5 ? pow(max(1.0 - vAge, 0.0), 1.5) : smoothstep(0.0, 0.08, vAge) * pow(max(1.0 - vAge, 0.0), 1.4);
  // Not a wall in front of the lens.
  fade *= smoothstep(150.0, 900.0, vDepth);
  float alpha = vTint.a * body * fade;
  vec3 color = vTint.rgb * (glow > 0.5 ? 1.0 : 0.75 + 0.5 * (vUv.y * 0.5 + 0.5));
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Particles {
  readonly mesh: THREE.Mesh<
    THREE.InstancedBufferGeometry,
    THREE.ShaderMaterial
  >;
  private readonly attributes: THREE.InstancedBufferAttribute[];
  private next = 0;

  constructor(
    private readonly count: number,
    /** Light of its own (added), or dust (covering). */
    glow: boolean
  ) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
        3
      )
    );
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    geometry.instanceCount = count;
    this.attributes = ['birth', 'launch', 'shape', 'tint'].map((name) => {
      const attribute = new THREE.InstancedBufferAttribute(
        new Float32Array(count * 4),
        4
      );
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
      return attribute;
    });
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          now: { value: 0 },
          glow: { value: glow ? 1 : 0 },
          haze: { value: new THREE.Color(0) },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = glow ? 6 : 5;
    this.clear();
  }

  add(p: Particle): void {
    const i = this.next;
    this.next = (i + 1) % this.count;
    const [birth, launch, shape, tint] = this.attributes;
    birth.setXYZW(i, p.at.x, p.at.y, p.at.z, p.born);
    launch.setXYZW(i, p.velocity.x, p.velocity.y, p.velocity.z, p.life);
    shape.setXYZW(i, p.from, p.to, p.drag, p.gravity);
    tint.setXYZW(i, p.color.r, p.color.g, p.color.b, p.opacity);
    for (const attribute of this.attributes) attribute.needsUpdate = true;
  }

  draw(now: number): void {
    this.mesh.material.uniforms.now.value = now;
  }

  clear(): void {
    const [birth, launch] = this.attributes;
    for (let i = 0; i < this.count; i++) {
      birth.setW(i, -1e6);
      launch.setW(i, 1);
    }
    birth.needsUpdate = launch.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
