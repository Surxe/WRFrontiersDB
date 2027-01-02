/**
 * What the ram bot's model and the drive-mode layer agree on: the layer
 * hands over the ability's state, the model draws it (`model/`). An
 * invented robot: nothing here is the game's.
 *
 * Space: every group takes Unreal coordinates (cm, X forward, Y right, Z
 * up); the caller attaches them under a `toUeSpace` group. Drawn at its real
 * size: a biped about as large as the factory Fury.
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

/** Where thrust leaves the body: the caller draws the jets. */
export interface Nozzle {
  /** The chassis bone it rides on (`Torso` for the body). */
  bone: string;
  /** In the bone's space: the opening's middle, the way the jet blows, and
   * the opening's radius, cm. */
  position: Vec3;
  direction: Vec3;
  radius: number;
  /** `back`: the dash and the run; `down`: the Jump Jet. */
  use: 'back' | 'down';
}

export interface RamVisual {
  /** The body, in the chassis's `Torso` bone space. */
  readonly torso: THREE.Group;
  /** Sparks and flashes, in world space. */
  readonly world: THREE.Group;
  readonly plates: readonly ChassisPlate[];
  readonly nozzles: readonly Nozzle[];
  /** Hide the stock chassis meshes: the plates replace the legs whole. */
  readonly hideChassis: boolean;
  /** `seconds` is the drawn time passed: it slows down with the cinematic,
   * and is 0 while paused. */
  update(state: RamVisualState, seconds: number): void;
  dispose(): void;
}
