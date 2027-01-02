/**
 * What the ram bot's model and the drive-mode layer agree on: the layer
 * hands over the ability's state, the model draws it (`model/`). An
 * invented robot: nothing here is the game's.
 *
 * Space: every group takes Unreal coordinates (cm, X forward, Y right, Z
 * up); the caller attaches them under a `toUeSpace` group. Sizes are stock
 * Helios's: the caller scales the whole robot up.
 */
import type * as THREE from 'three';
import type { Vec3 } from '../../../movement/math/vec';

export interface RamVisualHit {
  /** The share of full HP taken (0 to 1), for the flash's strength; never
   * shown as a number. */
  strength: number;
  killed: boolean;
  /** Contact point, UE world cm. */
  point: Vec3;
}

export interface RamVisualState {
  active: boolean;
  /** Active time left and cooldown left, 0 to 1. */
  activeLeft: number;
  cooldownLeft: number;
  /** Held speed over the raised cap; passes 1 after a Repulsor push. */
  charge: number;
  /** Hits landed in this frame. */
  hits: readonly RamVisualHit[];
}

/** Extra armour on the chassis, in the named bone's space. */
export interface ChassisPlate {
  bone: string;
  group: THREE.Group;
}

export interface RamVisual {
  /** The body, in the chassis's `Torso` bone space. */
  readonly torso: THREE.Group;
  /** Sparks and flashes, in world space. */
  readonly world: THREE.Group;
  readonly plates: readonly ChassisPlate[];
  /** `seconds` is the drawn time passed: it slows down with the cinematic,
   * and is 0 while paused. */
  update(state: RamVisualState, seconds: number): void;
  dispose(): void;
}
