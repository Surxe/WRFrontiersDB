/** The cinematic's sky: a dusk gradient with a low sun and streaks of cloud,
 * on a dome that follows the camera. Invented, not the map's. */
import * as THREE from 'three';

/** Scene space, towards the sun: low, ahead of the Terminus run's impact. */
export const SUN = new THREE.Vector3(-0.72, 0.3, -0.62).normalize();
export const SUN_COLOR = new THREE.Color(1, 0.62, 0.34);
/** The haze, and the sky at the horizon. */
export const HAZE = new THREE.Color(0.36, 0.235, 0.215);
const RADIUS = 400_000;

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 sun;
uniform vec3 sunColor;
uniform vec3 haze;
varying vec3 vDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
  return v;
}
void main() {
  vec3 d = normalize(vDir);
  float up = max(d.y, 0.0);
  float towards = max(dot(d, sun), 0.0);
  vec3 zenith = vec3(0.022, 0.045, 0.105);
  vec3 middle = vec3(0.12, 0.13, 0.21);
  vec3 sky = mix(haze, middle, smoothstep(0.0, 0.28, up));
  sky = mix(sky, zenith, smoothstep(0.2, 0.85, up));
  sky += sunColor * (0.42 * pow(towards, 5.0) * (1.0 - up) + 0.9 * pow(towards, 60.0));
  sky += sunColor * 14.0 * smoothstep(0.9991, 0.9996, towards);
  // Streaks on a flat layer, lit from the sun's side.
  vec2 p = d.xz / (up + 0.12);
  float cloud = smoothstep(0.48, 0.85, fbm(p * vec2(0.9, 2.6) + 3.0));
  cloud *= smoothstep(0.02, 0.2, up);
  vec3 lit = mix(vec3(0.11, 0.09, 0.13), sunColor * 1.25, pow(towards, 2.0) * 0.8 + 0.12);
  sky = mix(sky, lit, cloud * 0.6);
  gl_FragColor = vec4(sky, 1.0);
}`;

export class Sky {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;

  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(RADIUS, 48, 24),
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          sun: { value: SUN },
          sunColor: { value: SUN_COLOR },
          haze: { value: HAZE },
        },
        side: THREE.BackSide,
        depthWrite: false,
      })
    );
    this.mesh.renderOrder = -10;
    this.mesh.frustumCulled = false;
    this.mesh.userData.noAo = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
