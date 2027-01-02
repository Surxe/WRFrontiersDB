/**
 * Worked concrete for the map while the cinematic plays: the export has no
 * textures, and a plain grey plane shows neither scale nor speed. Panels
 * with seams, stains, streaks down the walls and a few lit strips, all from
 * the world position in the map's own materials. Invented detail on real
 * geometry.
 */
import * as THREE from 'three';

const DECLARE = /* glsl */ `
varying vec3 vSurfacePos;
float sHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float sNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(sHash(i), sHash(i + vec2(1, 0)), f.x),
             mix(sHash(i + vec2(0, 1)), sHash(i + vec2(1, 1)), f.x), f.y);
}
float sFbm(vec2 p) {
  return 0.5 * sNoise(p) + 0.3 * sNoise(p * 2.1 + 7.0) + 0.2 * sNoise(p * 4.7 + 3.0);
}
float sSeam(vec2 uv, vec2 size, float width) {
  vec2 d = (0.5 - abs(fract(uv / size) - 0.5)) * size;
  vec2 w = fwidth(uv) + 1e-3;
  vec2 line = 1.0 - smoothstep(vec2(width) - w, vec2(width) + w, d);
  // Seams thinner than a pixel fade instead of shimmering.
  line *= clamp(width / w, 0.0, 1.0);
  return max(line.x, line.y);
}
float surfaceRough = 0.85;
vec3 surfaceGlow = vec3(0.0);
void main() {`;

const COLOR = /* glsl */ `#include <color_fragment>
{
  vec3 n = abs(normalize(cross(dFdx(vSurfacePos), dFdy(vSurfacePos))));
  bool level = n.y > 0.6;
  vec2 uv = level ? vSurfacePos.xz : (n.x >= n.z ? vSurfacePos.zy : vSurfacePos.xy);
  vec2 size = level ? vec2(1200.0, 1200.0) : vec2(1600.0, 800.0);
  vec2 row = vec2(level ? 0.0 : mod(floor(uv.y / size.y), 2.0) * 0.5 * size.x, 0.0);
  vec2 panel = floor((uv + row) / size);
  float tone = sHash(panel);
  float stain = sFbm(uv / 900.0);
  float fine = sFbm(uv / 70.0);
  float seam = sSeam(uv + row, size, 7.0);
  float small = sSeam(uv + row, size / vec2(4.0, 2.0), 2.5) * step(0.55, tone);
  float shade = 0.3 + 0.1 * (tone - 0.5) + 0.16 * (stain - 0.5) + 0.07 * (fine - 0.5);
  if (!level) {
    float streak = sNoise(vec2(uv.x / 45.0, uv.y / 1400.0));
    shade *= 0.82 + 0.3 * streak;
    // A lit strip along the top of a few panels.
    vec2 in_panel = fract((uv + row) / size);
    float strip = step(0.94, sHash(panel + 9.0))
      * step(0.12, in_panel.x) * step(in_panel.x, 0.88)
      * step(0.80, in_panel.y) * step(in_panel.y, 0.84);
    surfaceGlow = vec3(1.0, 0.56, 0.22) * strip * 1.8;
  }
  shade *= 1.0 - 0.62 * seam - 0.28 * small;
  diffuseColor.rgb = vec3(0.98, 0.99, 1.06) * shade;
  surfaceRough = clamp(0.58 + 0.5 * (stain - 0.35) + 0.2 * tone, 0.32, 0.95);
}`;

type Hook = THREE.Material['onBeforeCompile'];

export class MapSurface {
  private readonly changed = new Map<
    THREE.MeshStandardMaterial,
    {
      hook: Hook;
      key: THREE.Material['customProgramCacheKey'];
      flatShading: boolean;
    }
  >();

  apply(materials: Iterable<THREE.MeshStandardMaterial>): void {
    for (const material of materials) {
      const hook = material.onBeforeCompile;
      const key = material.customProgramCacheKey;
      const { flatShading } = material;
      this.changed.set(material, { hook, key, flatShading });
      // Some of the export's normals point into the wall.
      material.flatShading = true;
      material.onBeforeCompile = (shader, renderer) => {
        hook.call(material, shader, renderer);
        shader.vertexShader = shader.vertexShader
          .replace('void main() {', 'varying vec3 vSurfacePos;\nvoid main() {')
          .replace(
            '#include <project_vertex>',
            `#include <project_vertex>
            vec4 surfaceWorld = vec4(transformed, 1.0);
            #ifdef USE_INSTANCING
              surfaceWorld = instanceMatrix * surfaceWorld;
            #endif
            vSurfacePos = (modelMatrix * surfaceWorld).xyz;`
          );
        shader.fragmentShader = shader.fragmentShader
          .replace('void main() {', DECLARE)
          .replace('#include <color_fragment>', COLOR)
          .replace(
            '#include <roughnessmap_fragment>',
            '#include <roughnessmap_fragment>\nroughnessFactor = surfaceRough;'
          )
          .replace(
            '#include <emissivemap_fragment>',
            '#include <emissivemap_fragment>\ntotalEmissiveRadiance += surfaceGlow;'
          );
      };
      material.customProgramCacheKey = () => 'ram-cinematic-surface';
      material.needsUpdate = true;
    }
  }

  restore(): void {
    for (const [material, { hook, key, flatShading }] of this.changed) {
      material.flatShading = flatShading;
      material.onBeforeCompile = hook;
      material.customProgramCacheKey = key;
      material.needsUpdate = true;
    }
    this.changed.clear();
  }
}
