/** Draws one dummy: its body, its HP bar, and its pieces once destroyed.
 * All of it follows from the drawn frame and its time. */
import * as THREE from 'three';
import { ueDirection } from '../../../viewer3d/stage';
import { size } from '../../../movement/math/vec';
import type { Vec3 } from '../../../movement/math/vec';
import {
  ENEMY_CAPSULE,
  litShare,
  type EnemySpec,
} from '../../../movement/ram/enemy';
import { DEBRIS_SECONDS, pieceMatrix, type Blow } from './debris';
import type { DrawnEnemy } from './drawn_frame';
import type { EnemyModel } from './enemy_model';
import { HpBar } from './hp_bar';

const COLORS = { body: 0x8fa3b0, flash: 0xffc890 } as const;
/** A destroyed dummy's bar is gone this soon after the hit. */
const EMPTY_BAR_SECONDS = 0.25;
const FLASH_SECONDS = 0.07;
/** The bar's height over the capsule's centre, cm. */
const BAR_HEIGHT = 950;
/** A turn at the end of a strafe takes this long, s. */
const TURN_SECONDS = 0.5;
/** A thrown dummy leans the way it flies, at most this far, radians. */
const LEAN = 0.45;
const LEAN_SPEED = 7000;

const three = (v: Vec3): THREE.Vector3 => new THREE.Vector3(v.x, v.y, v.z);
const UP = new THREE.Vector3(0, 0, 1);

/** Which way it faces, radians: a strafing one the way it goes. */
export function facing({ yaw, patrol }: EnemySpec, time: number): number {
  if (!patrol) return (yaw * Math.PI) / 180;
  const length = 2 * size(patrol.reach);
  const along = Math.atan2(patrol.reach.y, patrol.reach.x);
  // As enemy.ts patrolAt: 0 to 1 towards +reach, 1 to 2 back.
  const phase = ((time * patrol.speed) / length + 0.5) % 2;
  const w = (TURN_SECONDS / 2) * (patrol.speed / length);
  const step = (at: number) =>
    THREE.MathUtils.smoothstep(phase, at - w, at + w);
  // Half turns at 1 and at 2 (which is 0 of the next round).
  return along + Math.PI * (step(1) + step(2) + step(0) - 1);
}

export class EnemyView {
  /** In UE space. */
  readonly group = new THREE.Group();
  readonly bar = new HpBar();
  private readonly material = new THREE.MeshStandardMaterial({
    color: COLORS.body,
    emissive: COLORS.flash,
    emissiveIntensity: 0,
    roughness: 0.8,
    metalness: 0.15,
    side: THREE.DoubleSide,
  });
  private readonly body: THREE.Mesh;
  private readonly pieces: THREE.Mesh[];

  constructor(
    private readonly spec: EnemySpec,
    private readonly model: EnemyModel,
    private readonly seed: number
  ) {
    const mesh = (geometry: THREE.BufferGeometry) => {
      const m = new THREE.Mesh(geometry, this.material);
      m.matrixAutoUpdate = false;
      // Their bounds are those of the whole robot where it stands.
      m.frustumCulled = false;
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
      return m;
    };
    this.body = mesh(model.whole);
    this.pieces = model.chunks.map(({ geometry }) => mesh(geometry));
  }

  update(enemy: DrawnEnemy, time: number, camera: THREE.Camera): void {
    const hit = enemy.lastHit;
    const since = hit ? time - hit.time : Infinity;
    const flash = Math.max(0, 1 - since / FLASH_SECONDS);
    this.material.emissiveIntensity = 0.3 * flash * flash;
    this.body.visible = enemy.alive;
    this.body.matrix.copy(this.standing(enemy, time));
    this.body.matrixWorldNeedsUpdate = true;
    const broken = !enemy.alive && !!hit && since < DEBRIS_SECONDS;
    for (const piece of this.pieces) piece.visible = broken;
    if (broken) this.breakApart(enemy, hit.time, since);

    const shown = enemy.alive || since < EMPTY_BAR_SECONDS;
    this.bar.group.visible = shown;
    if (!shown) return;
    const { x, y, z } = enemy.location;
    this.bar.update(
      ueDirection([x, y, z + BAR_HEIGHT]),
      camera,
      enemy.hp / enemy.maxHp,
      litShare(enemy, time)
    );
  }

  /** The model's ground point stands at the capsule's foot. */
  private standing(
    { location, velocity }: DrawnEnemy,
    time: number
  ): THREE.Matrix4 {
    const foot = three(location);
    foot.z -= ENEMY_CAPSULE.halfHeight;
    const turn = new THREE.Quaternion().setFromAxisAngle(
      UP,
      facing(this.spec, time)
    );
    const thrown = new THREE.Vector3(velocity.x, velocity.y, 0);
    const speed = thrown.length();
    if (speed > 1) {
      const over = UP.clone().cross(thrown).normalize();
      const angle = LEAN * Math.min(1, speed / LEAN_SPEED);
      turn.premultiply(new THREE.Quaternion().setFromAxisAngle(over, angle));
    }
    return new THREE.Matrix4().compose(foot, turn, new THREE.Vector3(1, 1, 1));
  }

  private breakApart(enemy: DrawnEnemy, hitAt: number, since: number): void {
    const hit = enemy.lastHit!;
    const blow: Blow = {
      velocity: three(hit.velocity),
      point: three(hit.point),
      centre: three(hit.location),
      ground: hit.location.z - ENEMY_CAPSULE.halfHeight,
    };
    const stood = this.standing(
      { ...enemy, location: hit.location, velocity: { x: 0, y: 0, z: 0 } },
      hitAt
    );
    this.pieces.forEach((piece, i) => {
      piece.matrix.copy(
        pieceMatrix(
          blow,
          stood,
          this.model.chunks[i].centre,
          this.seed * 101 + i,
          since
        )
      );
      piece.matrixWorldNeedsUpdate = true;
    });
  }

  dispose(): void {
    this.group.removeFromParent();
    this.bar.dispose();
    this.material.dispose();
  }
}
