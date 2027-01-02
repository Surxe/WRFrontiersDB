/**
 * Sparks and a shock flash at each hit, in world space (UE cm). Pooled, and
 * moved only by the time passed in, so they stop with a pause; their spread
 * comes from the hit point, so a replay throws the same ones.
 */
import * as THREE from 'three';
import type { Vec3 } from '../../../../movement/math/vec';
import type { RamVisualHit } from '../ram_visual';
import { hash } from './hash';

const SPARKS = 240;
const PER_HIT = 40;
const PER_KILL = 70;
const GRAVITY = -1700;
/** Share of a spark's speed left after one second. */
const DRAG = 0.12;
const FLASHES = 6;
const FLASH_LIFE = 0.26;

interface Spark {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  life: number;
  width: number;
}

interface Flash {
  center: THREE.Vector3;
  age: number;
  size: number;
}

/** A quad that faces the camera, `aFlash` being its size and its age 0 to
 * 1: a hot star that fades under a ring running outward. */
const FLASH_VERTEX = /* glsl */ `
  attribute vec3 aCenter;
  attribute vec2 aFlash;
  varying vec2 vAt;
  varying float vAge;
  void main() {
    vAt = position.xy;
    vAge = aFlash.y;
    vec4 view = modelViewMatrix * vec4(aCenter, 1.0);
    view.xy += position.xy * aFlash.x;
    // Toward the camera, clear of the bodies that touch.
    view.xyz *= 1.0 - min(0.3, aFlash.x / max(1.0, -view.z) * 0.6);
    gl_Position = projectionMatrix * view;
  }
`;
const FLASH_FRAGMENT = /* glsl */ `
  varying vec2 vAt;
  varying float vAge;
  void main() {
    float r = length(vAt);
    float left = 1.0 - vAge;
    float angle = atan(vAt.y, vAt.x);
    float rays = pow(abs(cos(angle * 3.0 + 0.4) * cos(angle * 2.0 + 0.9)), 6.0);
    float core = exp(-r * r * 60.0 / (0.2 + left)) * left;
    float star = pow(max(0.0, 1.0 - r / (0.2 + 0.75 * rays)), 1.5) * left;
    float at = 0.15 + 0.75 * sqrt(vAge);
    float ring = exp(-pow((r - at) / 0.045, 2.0)) * left * left * 0.55;
    vec3 color = vec3(1.0, 0.85, 0.6) * core * 1.6
      + vec3(1.0, 0.42, 0.08) * star
      + vec3(1.0, 0.5, 0.15) * ring;
    gl_FragColor = vec4(color * smoothstep(1.0, 0.85, r), 1.0);
    #include <colorspace_fragment>
  }
`;

export class Sparks {
  readonly group = new THREE.Group();
  private readonly sparks: Spark[] = [];
  private readonly flashes: Flash[] = [];
  private readonly streaks: THREE.InstancedMesh<
    THREE.BufferGeometry,
    THREE.MeshBasicMaterial
  >;
  private readonly stars: THREE.Mesh<
    THREE.InstancedBufferGeometry,
    THREE.ShaderMaterial
  >;
  private readonly centers = new THREE.InstancedBufferAttribute(
    new Float32Array(FLASHES * 3),
    3
  );
  private readonly shapes = new THREE.InstancedBufferAttribute(
    new Float32Array(FLASHES * 2),
    2
  );

  constructor() {
    this.streaks = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(1),
      new THREE.MeshBasicMaterial({
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        fog: false,
      }),
      SPARKS
    );
    this.streaks.setColorAt(0, new THREE.Color());
    const quad = new THREE.PlaneGeometry(2, 2);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setAttribute('aCenter', this.centers);
    geometry.setAttribute('aFlash', this.shapes);
    this.stars = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        vertexShader: FLASH_VERTEX,
        fragmentShader: FLASH_FRAGMENT,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this.streaks.frustumCulled = false;
    this.stars.frustumCulled = false;
    // Over the robot's own light and hot steel.
    this.streaks.renderOrder = 2;
    this.stars.renderOrder = 2;
    this.group.add(this.streaks, this.stars);
    this.draw();
  }

  update(hits: readonly RamVisualHit[], seconds: number): void {
    this.advance(seconds);
    for (const hit of hits) this.burst(hit);
    this.draw();
  }

  private advance(seconds: number): void {
    if (seconds <= 0) return;
    const keep = DRAG ** seconds;
    for (const s of this.sparks) {
      s.age += seconds;
      s.velocity.multiplyScalar(keep);
      s.velocity.z += GRAVITY * seconds;
      s.position.addScaledVector(s.velocity, seconds);
    }
    for (const f of this.flashes) f.age += seconds;
    drop(this.sparks, (s) => s.age >= s.life);
    drop(this.flashes, (f) => f.age >= FLASH_LIFE);
  }

  private burst({ strength, killed, point }: RamVisualHit): void {
    const seed = seedOf(point);
    const power = Math.min(1, 0.45 + strength * 0.6 + (killed ? 0.3 : 0));
    const count = Math.round((killed ? PER_KILL : PER_HIT) * power);
    for (let i = 0; i < count; i++) {
      const roll = (k: number): number => hash(seed, i * 5 + k);
      const around = roll(0) * Math.PI * 2;
      const up = roll(1) * 1.25 - 0.25;
      const flat = Math.sqrt(Math.max(0, 1 - up * up));
      const speed = (700 + 2600 * roll(2) ** 2) * power;
      this.sparks.push({
        position: new THREE.Vector3(point.x, point.y, point.z),
        velocity: new THREE.Vector3(
          Math.cos(around) * flat * speed,
          Math.sin(around) * flat * speed,
          up * speed
        ),
        age: 0,
        life: 0.3 + 0.55 * roll(3),
        width: 4.5 + 5.5 * roll(4),
      });
    }
    this.flashes.push({
      center: new THREE.Vector3(point.x, point.y, point.z),
      age: 0,
      size: 300 + 360 * power,
    });
    // Full pools give up their oldest.
    this.sparks.splice(0, this.sparks.length - SPARKS);
    this.flashes.splice(0, this.flashes.length - FLASHES);
  }

  private draw(): void {
    const matrix = new THREE.Matrix4();
    const turn = new THREE.Quaternion();
    const size = new THREE.Vector3();
    const along = new THREE.Vector3();
    const middle = new THREE.Vector3();
    const forward = new THREE.Vector3(1, 0, 0);
    const color = new THREE.Color();
    this.sparks.forEach((s, i) => {
      const left = 1 - s.age / s.life;
      const speed = s.velocity.length();
      along.copy(s.velocity).divideScalar(speed || 1);
      turn.setFromUnitVectors(forward, along);
      const half = 12 + speed * 0.022;
      size.set(half, s.width * left, s.width * left);
      // The head is at the spark, the streak behind it.
      middle.copy(s.position).addScaledVector(along, half);
      this.streaks.setMatrixAt(i, matrix.compose(middle, turn, size));
      // White hot, then orange, then out.
      color.setRGB(1, 0.16 + 0.7 * left ** 1.5, 0.02 + 0.55 * left ** 3);
      color.multiplyScalar(Math.min(1, left * 2.2));
      this.streaks.setColorAt(i, color);
    });
    this.streaks.count = this.sparks.length;
    this.streaks.visible = this.sparks.length > 0;
    this.streaks.instanceMatrix.needsUpdate = true;
    if (this.streaks.instanceColor) {
      this.streaks.instanceColor.needsUpdate = true;
    }
    this.flashes.forEach((f, i) => {
      this.centers.setXYZ(i, f.center.x, f.center.y, f.center.z);
      this.shapes.setXY(i, f.size, f.age / FLASH_LIFE);
    });
    this.stars.geometry.instanceCount = this.flashes.length;
    this.stars.visible = this.flashes.length > 0;
    this.centers.needsUpdate = true;
    this.shapes.needsUpdate = true;
  }

  dispose(): void {
    this.streaks.geometry.dispose();
    this.streaks.material.dispose();
    this.streaks.dispose();
    this.stars.geometry.dispose();
    this.stars.material.dispose();
    this.group.clear();
  }
}

/** The same for the same point, whatever came before. */
const seedOf = ({ x, y, z }: Vec3): number =>
  Math.round(x) * 73 + Math.round(y) * 179 + Math.round(z) * 283;

/** Remove what `gone` picks from `list`, in place. */
function drop<T>(list: T[], gone: (item: T) => boolean): void {
  let kept = 0;
  for (const item of list) if (!gone(item)) list[kept++] = item;
  list.length = kept;
}
