/**
 * Where a destroyed dummy's pieces are, in closed form from the hit and the
 * time since: thrown along the robot's path, tumbling, landing and sliding
 * to a stop. Drawing only. No clock and no Math.random, so that a replay,
 * at any speed, shows the same thing.
 */
import * as THREE from 'three';

const GRAVITY = 1680;
/** How high a landed piece's middle lies, cm. */
const REST_HEIGHT = 70;
const SLIDE_DECAY = 3;
/** The pieces shrink away before the dummy comes back, s since the hit. */
const FADE_FROM = 2.4;
export const DEBRIS_SECONDS = 2.9;

/** 0 to 1, always the same for the same seed. */
export function hash(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export interface Blow {
  /** The robot's velocity at the hit (three vectors in UE axes, cm/s). */
  velocity: THREE.Vector3;
  /** The contact point and the dummy's middle. */
  point: THREE.Vector3;
  centre: THREE.Vector3;
  /** The ground's height. */
  ground: number;
}

const spin = new THREE.Quaternion();
const axis = new THREE.Vector3();

/** The world matrix of the piece that stood at `world` with its middle at
 * `centre` (model space), `t` seconds after the blow. */
export function pieceMatrix(
  blow: Blow,
  world: THREE.Matrix4,
  centre: THREE.Vector3,
  seed: number,
  t: number
): THREE.Matrix4 {
  const r = (k: number): number => hash(seed * 7 + k);
  const start = centre.clone().applyMatrix4(world);
  // Pieces near the contact fly faster, and all of them outwards.
  const near = Math.exp(-start.distanceTo(blow.point) / 700);
  const velocity = blow.velocity
    .clone()
    .multiplyScalar(0.15 + 0.5 * r(1) + 0.3 * near)
    .add(
      start
        .clone()
        .sub(blow.centre)
        .normalize()
        .multiplyScalar(600 + 1100 * r(2) + 0.12 * blow.velocity.length())
    );
  velocity.z += 400 + 1400 * r(3);
  const floor = blow.ground + REST_HEIGHT;
  const drop = Math.max(0, start.z - floor);
  const landing =
    (velocity.z + Math.sqrt(velocity.z ** 2 + 2 * GRAVITY * drop)) / GRAVITY;
  const flown = Math.min(t, landing);
  const slid =
    (1 - Math.exp(-SLIDE_DECAY * Math.max(0, t - landing))) / SLIDE_DECAY;
  const at = start.clone();
  at.x += velocity.x * (flown + slid);
  at.y += velocity.y * (flown + slid);
  at.z =
    t >= landing
      ? Math.min(floor, start.z)
      : start.z + velocity.z * flown - (GRAVITY / 2) * flown * flown;
  axis.set(r(4) - 0.5, r(5) - 0.5, r(6) - 0.5).normalize();
  spin.setFromAxisAngle(axis, (3 + 9 * r(7)) * (flown + slid * 0.5));
  const shrink = 1 - THREE.MathUtils.smoothstep(t, FADE_FROM, DEBRIS_SECONDS);
  // T(at) R(spin) S(shrink) T(-start) world
  return new THREE.Matrix4()
    .compose(at, spin, new THREE.Vector3().setScalar(Math.max(1e-3, shrink)))
    .multiply(new THREE.Matrix4().makeTranslation(start.clone().negate()))
    .multiply(world);
}
