/**
 * How the cinematic is lit, rendered and graded: a low sun with shadows that
 * follow the action, haze, the worked map surface, ambient occlusion, bloom
 * and a film finish. It takes the scene over while it lives and puts
 * everything back when disposed.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { HAZE, Sky, SUN, SUN_COLOR } from './sky';
import { MapSurface } from './surface';

/** Half the side of the ground the shadows cover, cm. */
const SHADOW_REACH = 9000;
const SHADOW_MAP = 4096;
const SUN_DISTANCE = 60_000;
/** Nothing nearer than this to the camera: depth precision at map scale. */
const NEAR = 40;
const FAR = 600_000;

const FINISH = {
  uniforms: {
    tDiffuse: { value: null },
    time: { value: 0 },
    /** Radial blur, 0 to 1, for speed. */
    rush: { value: 0 },
    /** A white-out, and the fade to black, 0 to 1. */
    flash: { value: 0 },
    fade: { value: 0 },
    aspect: { value: 1.78 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float time, rush, flash, fade, aspect;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 out_ = vUv - 0.5;
      float r = length(out_ * vec2(aspect, 1.0) / aspect) * 2.0;
      vec3 color = vec3(0.0);
      // Radial blur towards the edges; lens fringe along the same rays.
      float reach = rush * 0.09 * smoothstep(0.25, 1.1, r);
      float jitter = hash(vUv * 917.0 + time);
      float fringe = 0.0016 * r * r;
      for (int i = 0; i < 12; i++) {
        float k = 1.0 - reach * (float(i) + jitter) / 12.0;
        color.r += texture2D(tDiffuse, 0.5 + out_ * (k + fringe)).r;
        color.g += texture2D(tDiffuse, 0.5 + out_ * k).g;
        color.b += texture2D(tDiffuse, 0.5 + out_ * (k - fringe)).b;
      }
      color /= 12.0;
      // Cool shadows, warm lights, a little more contrast.
      float light = dot(color, vec3(0.3, 0.59, 0.11));
      color = mix(color * vec3(0.9, 1.0, 1.12), color * vec3(1.06, 1.0, 0.92), smoothstep(0.1, 0.7, light));
      color = mix(vec3(light), color, 1.12);
      color = mix(color, color * color * (3.0 - 2.0 * color), 0.35);
      color *= 1.0 - 0.38 * smoothstep(0.45, 1.25, r);
      color += (hash(vUv * 1311.0 + fract(time)) - 0.5) * 0.035;
      color = mix(color, vec3(1.0, 0.93, 0.82), flash);
      gl_FragColor = vec4(color * (1.0 - fade), 1.0);
    }`,
};

/** Ambient occlusion that leaves out glows, dust and the sky. */
class SolidAoPass extends GTAOPass {
  constructor(scene: THREE.Scene, camera: THREE.Camera) {
    super(scene, camera);
    const pass = this as unknown as {
      _overrideVisibility(): void;
      _visibilityCache: THREE.Object3D[];
      normalMaterial: THREE.MeshNormalMaterial;
    };
    pass.normalMaterial.side = THREE.DoubleSide;
    pass.normalMaterial.flatShading = true;
    pass._overrideVisibility = () => {
      scene.traverseVisible((node) => {
        const { material } = node as THREE.Mesh;
        const solid =
          node instanceof THREE.Mesh &&
          !node.userData.noAo &&
          !([material].flat()[0]?.transparent ?? true);
        if (!solid && (node instanceof THREE.Mesh || 'isLine' in node))
          pass._visibilityCache.push(node);
      });
      for (const node of pass._visibilityCache) node.visible = false;
    };
  }
}

/** One frame's worth, points in scene space. */
export interface Frame {
  /** What the light and its shadows follow. */
  subject: THREE.Vector3;
  /** The robot's own light, 0 to about 1. */
  glow: number;
  /** A hit's light. */
  burst?: { at: THREE.Vector3; strength: number };
  /** Seconds on the playback's own clock (film grain). */
  time: number;
  rush: number;
  flash: number;
  fade: number;
}

/** Candela at cm scale. */
const GLOW_LIGHT = 1.3e6;
const BURST_LIGHT = 9e6;

export class CinematicLook {
  private readonly composer: EffectComposer;
  private readonly finish: ShaderPass;
  private readonly bloom: UnrealBloomPass;
  private readonly sky = new Sky();
  private readonly surface = new MapSurface();
  private readonly sun = new THREE.DirectionalLight(SUN_COLOR, 6.5);
  private readonly fill = new THREE.HemisphereLight(0x9db2e0, 0x5a463c, 1.5);
  /** From over the camera's shoulder, so that what it looks at reads. */
  private readonly key = new THREE.DirectionalLight(0xdfe4f5, 1.7);
  private readonly glow = new THREE.PointLight(0xff6a24, 0, 6000, 2);
  private readonly burst = new THREE.PointLight(0xffb070, 0, 20000, 2);
  private readonly restore: (() => void)[] = [];
  private readonly size = new THREE.Vector2();

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    /** The map's meshes. */
    map: THREE.Object3D
  ) {
    this.takeOver(map);
    const target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    const ao = new SolidAoPass(scene, camera);
    ao.updateGtaoMaterial({
      radius: 420,
      distanceExponent: 1.4,
      thickness: 300,
      scale: 1.25,
      samples: 16,
    });
    this.composer.addPass(ao);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.3, 0.55, 1.1);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.finish = new ShaderPass(FINISH);
    this.composer.addPass(this.finish);
  }

  /** The scene's own lights, background and camera range, kept to put
   * back. */
  private takeOver(map: THREE.Object3D): void {
    const { scene, renderer, camera, sun } = this;
    const keep = <T extends object, K extends keyof T>(
      of: T,
      key: K,
      value: T[K]
    ): void => {
      const before = of[key];
      this.restore.push(() => (of[key] = before));
      of[key] = value;
    };
    scene.traverse((node) => {
      if (node instanceof THREE.Light)
        keep(node as THREE.Light, 'visible', false);
    });
    keep(scene, 'fog', new THREE.FogExp2(HAZE, 1.15e-5));
    keep(renderer, 'toneMapping', THREE.ACESFilmicToneMapping);
    keep(renderer, 'toneMappingExposure', 1.15);
    keep(renderer.shadowMap, 'enabled', true);
    keep(renderer.shadowMap, 'type', THREE.PCFShadowMap);
    keep(camera, 'near', NEAR);
    keep(camera, 'far', FAR);
    camera.updateProjectionMatrix();
    const materials = new Set<THREE.MeshStandardMaterial>();
    map.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      keep(node as THREE.Mesh, 'castShadow', true);
      keep(node as THREE.Mesh, 'receiveShadow', true);
      for (const material of [node.material].flat())
        if (material instanceof THREE.MeshStandardMaterial)
          materials.add(material);
    });
    this.surface.apply(materials);
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(SHADOW_MAP);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 14;
    const range = sun.shadow.camera;
    Object.assign(range, {
      left: -SHADOW_REACH,
      right: SHADOW_REACH,
      top: SHADOW_REACH,
      bottom: -SHADOW_REACH,
      near: 1000,
      far: SUN_DISTANCE * 2,
    });
    scene.add(
      sun,
      sun.target,
      this.fill,
      this.key,
      this.key.target,
      this.glow,
      this.burst,
      this.sky.mesh
    );
  }

  render(frame: Frame): void {
    const { subject } = frame;
    const { renderer, composer, camera, sun } = this;
    renderer.getSize(this.size);
    const ratio = renderer.getPixelRatio();
    if (
      composer.renderTarget1.width !== Math.floor(this.size.x * ratio) ||
      composer.renderTarget1.height !== Math.floor(this.size.y * ratio)
    ) {
      composer.setPixelRatio(ratio);
      composer.setSize(this.size.x, this.size.y);
    }
    // In whole shadow texels, so that edges do not crawl.
    const texel = (2 * SHADOW_REACH) / SHADOW_MAP;
    sun.target.position
      .copy(subject)
      .divideScalar(texel * 16)
      .round()
      .multiplyScalar(texel * 16);
    sun.position.copy(sun.target.position).addScaledVector(SUN, SUN_DISTANCE);
    this.key.target.position.copy(subject);
    this.key.position
      .set(-1500, 1800, 0)
      .applyQuaternion(camera.quaternion)
      .add(camera.position);
    this.glow.position.copy(subject).y += 250;
    this.glow.intensity = GLOW_LIGHT * frame.glow;
    this.burst.intensity = BURST_LIGHT * (frame.burst?.strength ?? 0);
    if (frame.burst) this.burst.position.copy(frame.burst.at);
    this.sky.mesh.position.copy(camera.position);
    const { uniforms } = this.finish;
    uniforms.time.value = frame.time % 100;
    uniforms.rush.value = frame.rush;
    uniforms.flash.value = frame.flash;
    uniforms.fade.value = frame.fade;
    uniforms.aspect.value = camera.aspect;
    composer.render();
  }

  dispose(): void {
    for (const back of this.restore.reverse()) back();
    this.camera.updateProjectionMatrix();
    this.surface.restore();
    this.sky.dispose();
    this.scene.remove(
      this.sun,
      this.sun.target,
      this.fill,
      this.key,
      this.key.target,
      this.glow,
      this.burst
    );
    this.sun.shadow.map?.dispose();
    this.sun.dispose();
    this.fill.dispose();
    for (const pass of this.composer.passes) pass.dispose();
    this.composer.dispose();
  }
}
