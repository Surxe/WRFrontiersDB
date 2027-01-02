/**
 * The chassis bones the ram bot's parts ride on, in the model's reference
 * pose (Tyr's chassis, whose legs it stands on): parts are written in
 * component space, then moved into their bone's.
 */
import * as THREE from 'three';
import type { Vec3 } from '../../../../../types/model';
import type { Side } from './build';

/** Right side; the left mirrors it. All are turned about Y only. */
export const HIP: Vec3 = [-103.43, 269.73, 635.58];
export const KNEE: Vec3 = [143.63, 269.73, 446.85];
export const HOCK: Vec3 = [-98.94, 269.73, 335.17];
export const ANKLE: Vec3 = [-49.88, 269.73, 106.21];

interface Rest {
  at: Vec3;
  /** The quaternion's Y and W. */
  turn?: readonly [number, number];
}

/** By name; `*` stands for the side's letter. */
const REST = {
  Torso: { at: [0, 0, 750.27] },
  Pelvis: { at: [0, 0, 636.15] },
  'ThigIK_*': { at: HIP, turn: [0.2785, 0.96044] },
  'KneeTop_*': { at: KNEE, turn: [0.97682, 0.21407] },
  'KneeTop_*_KneeShield': { at: [144.08, 270, 448.53] },
  'KneeLow_*': { at: HOCK, turn: [0.62758, 0.77855] },
  'FootY_*': { at: ANKLE },
  'FootZ_*': { at: [-49.88, 269.73, 34.56] },
  'FootFront_*': { at: [12.98, 269.73, 29.94] },
  'FootBack_*': { at: [-113.83, 269.73, 29.97] },
} as const satisfies Record<string, Rest>;

export type BoneName = keyof typeof REST;

export const boneName = (bone: BoneName, side: Side): string =>
  bone.replace('*', side === 1 ? 'R' : 'L');

/** From component space into the bone's. */
export function toBone(bone: BoneName, side: Side): THREE.Matrix4 {
  const rest: Rest = REST[bone];
  const [x, y, z] = rest.at;
  const [qy, qw] = rest.turn ?? [0, 1];
  return new THREE.Matrix4()
    .compose(
      new THREE.Vector3(x, y * side, z),
      new THREE.Quaternion(0, qy, 0, qw).normalize(),
      new THREE.Vector3(1, 1, 1)
    )
    .invert();
}
