/**
 * The one material the ram bot's armour wears: a standard material whose
 * metalness and roughness come with each vertex, with grime and wear varied
 * across it by noise, and something for bare metal to reflect.
 */
import * as THREE from 'three';

const VERTEX_HEAD = /* glsl */ `
  attribute vec2 aSurface;
  varying vec2 vSurface;
  varying vec3 vPlace;
`;
const VERTEX_BODY = /* glsl */ `
  vSurface = aSurface;
  vPlace = position;
`;
const FRAGMENT_HEAD = /* glsl */ `
  varying vec2 vSurface;
  varying vec3 vPlace;
  float speck(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noiseAt(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(speck(i), speck(i + vec3(1, 0, 0)), f.x),
          mix(speck(i + vec3(0, 1, 0)), speck(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(speck(i + vec3(0, 0, 1)), speck(i + vec3(1, 0, 1)), f.x),
          mix(speck(i + vec3(0, 1, 1)), speck(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
`;
/** Broad stains darken the paint; fine scuffs roughen it. */
const GRIME = /* glsl */ `
  // Turned off the axes, so that flat plates show no grid.
  vec3 place = mat3(0.36, 0.48, -0.8, -0.8, 0.6, 0.0, 0.48, 0.64, 0.6) * vPlace;
  float stain = noiseAt(place * 0.021) * 0.55 + noiseAt(place * 0.067) * 0.3
    + noiseAt(place.yzx * 0.19) * 0.15;
  float scuff = noiseAt(place * vec3(0.3, 0.3, 0.06)) * 0.6
    + noiseAt(place.zxy * vec3(0.11, 0.5, 0.43)) * 0.4;
  diffuseColor.rgb *= 0.58 + 0.66 * stain + 0.2 * (scuff - 0.5);
`;

/** A dim studio for metal to reflect: a cool sky, a bright band low in it,
 * a dark ground. three.js filters it for roughness by itself. */
function surroundings(): THREE.DataTexture {
  const [width, height] = [256, 128];
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    // Row 0 is straight down.
    const up = (y / (height - 1)) * 2 - 1;
    for (let x = 0; x < width; x++) {
      const around = Math.cos((x / width) * Math.PI * 2 - 0.9);
      const band = Math.exp(-(((up - 0.12) / 0.16) ** 2));
      const sky = up > 0 ? 0.3 + 0.25 * up : 0.1;
      const warm = band * (0.45 + 0.4 * around);
      const lamp = Math.exp(-(((up - 0.72) / 0.1) ** 2)) * 0.4;
      const i = (y * width + x) * 4;
      data[i] = 255 * Math.min(1, sky * 0.8 + warm + lamp);
      data[i + 1] = 255 * Math.min(1, sky * 0.92 + warm * 0.85 + lamp);
      data[i + 2] = 255 * Math.min(1, sky * 1.1 + warm * 0.7 + lamp);
      data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, width, height);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export class SurfaceMaterial extends THREE.MeshStandardMaterial {
  private readonly around: THREE.DataTexture;

  constructor() {
    const around = surroundings();
    super({
      vertexColors: true,
      metalness: 1,
      roughness: 1,
      envMap: around,
      envMapIntensity: 0.9,
    });
    this.around = around;
  }

  override onBeforeCompile(shader: THREE.WebGLProgramParametersWithUniforms) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_HEAD}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\n${VERTEX_BODY}`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_HEAD}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>\n${GRIME}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor = clamp(vSurface.y + 0.22 * (0.5 - stain) + 0.14 * (scuff - 0.5), 0.2, 0.95);'
      )
      .replace(
        '#include <metalnessmap_fragment>',
        'float metalnessFactor = vSurface.x;'
      );
  }

  override customProgramCacheKey(): string {
    return 'ram-bot-surface';
  }

  override dispose(): void {
    this.around.dispose();
    super.dispose();
  }
}
