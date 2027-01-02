/** What the ram layer puts in the scene, drawn from a DrawnFrame: the
 * model's glow and sparks, the dummies, and the hit shake. Driving and the
 * cinematic both draw through it. */
import * as THREE from 'three';
import { toUeSpace } from '../../../viewer3d/stage';
import type { EnemySpec } from '../../../movement/ram/enemy';
import type { RamHit, RamSession } from '../../../movement/ram/ram_session';
import type { DrawnFrame } from './drawn_frame';
import { EnemyView } from './enemy_view';
import type { EnemyModel } from './enemy_model';
import type { MotionFx } from './fx/motion_fx';
import type { RamVisual } from './ram_visual';

/** The hit shake: short, and on the drawn view only. */
const SHAKE_SECONDS = 0.35;
const SHAKE_CM = 70;

export class RamScene {
  private readonly space = new THREE.Group();
  private readonly enemies: EnemyView[];
  private shaking: { at: number; strength: number } | null = null;
  private time = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    private readonly visual: RamVisual,
    private readonly fx: MotionFx,
    fury: EnemyModel,
    dummies: readonly EnemySpec[]
  ) {
    toUeSpace(this.space);
    fx.clear();
    this.space.add(visual.world, fx.group);
    this.enemies = dummies.map((spec, i) => {
      const view = new EnemyView(spec, fury, i);
      this.space.add(view.group);
      scene.add(view.bar.group);
      return view;
    });
    scene.add(this.space);
  }

  /** After each simulated frame, drawn or not. */
  step(ram: RamSession, hits: readonly RamHit[], dt: number): void {
    this.fx.step(ram, hits, dt);
  }

  /** `seconds` of drawn time since the last draw, in which `hits` landed.
   * Call it once the camera is placed (the HP bars face it). */
  draw(frame: DrawnFrame, hits: readonly RamHit[], seconds: number): void {
    this.time = frame.time;
    frame.enemies.forEach((enemy, i) =>
      this.enemies[i].update(enemy, frame.time, this.camera)
    );
    this.fx.draw(frame, seconds);
    this.visual.update(
      {
        ...frame.ram,
        hits: hits.map(({ strength, killed, point }) => ({
          strength,
          killed,
          point,
        })),
      },
      seconds
    );
    if (hits.length > 0)
      this.shaking = {
        at: frame.time,
        strength: Math.max(...hits.map((h) => h.strength)),
      };
  }

  /** Move the placed camera by the last hit's shake. */
  shake(camera: THREE.Camera, amount = 1): void {
    if (!this.shaking) return;
    const t = (this.time - this.shaking.at) / SHAKE_SECONDS;
    if (t < 0 || t >= 1) return;
    const size = SHAKE_CM * amount * this.shaking.strength * (1 - t) ** 2;
    const phase = t * SHAKE_SECONDS * 2 * Math.PI;
    camera.translateX(size * Math.sin(phase * 17));
    camera.translateY(size * Math.cos(phase * 23));
  }

  dispose(): void {
    for (const enemy of this.enemies) enemy.dispose();
    this.visual.world.removeFromParent();
    this.fx.group.removeFromParent();
    this.space.removeFromParent();
  }
}
