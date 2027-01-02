/** Leg poses for the preview: a chassis's bones turned about the sideways
 * axis, each carrying what hangs from it. Not the game's animation. */
import * as THREE from 'three';
import type { Bone } from '../../../../../types/model';
import { boneWorlds } from '../../../../robot/model/math';

/** Degrees added at a leg's hip, knee, hock and ankle; positive turns the
 * front down. The ankle levels the sole by itself, plus `foot`. */
interface Leg {
  hip: number;
  knee: number;
  hock: number;
  foot: number;
}

export interface LegPose {
  right: Leg;
  left: Leg;
  /** The body's pitch. */
  lean: number;
}

const leg = (hip: number, knee: number, hock: number, foot = 0): Leg => ({
  hip,
  knee,
  hock,
  foot,
});

export const POSES = {
  stand: { right: leg(0, 0, 0), left: leg(0, 0, 0), lean: 0 },
  stride: { right: leg(-28, -6, 4, -8), left: leg(46, -10, 22, 34), lean: 6 },
  passing: { right: leg(-34, 34, -14, 20), left: leg(8, -6, 2), lean: 6 },
  crouch: { right: leg(-26, 34, -38), left: leg(-26, 34, -38), lean: 4 },
  air: { right: leg(-8, 22, -4, 26), left: leg(24, 12, 4, 36), lean: 3 },
} as const satisfies Record<string, LegPose>;

export type PoseName = keyof typeof POSES;

/** Every bone's matrix in component space, the lowest sole on the ground. */
export function posedBones(
  bones: readonly Bone[],
  { right, left, lean }: LegPose
): THREE.Matrix4[] {
  const rest = boneWorlds(bones);
  const turns = new Map<string, number>([['Torso', lean]]);
  for (const [letter, l] of [
    ['R', right],
    ['L', left],
  ] as const) {
    turns.set(`ThigIK_${letter}`, l.hip);
    turns.set(`KneeTop_${letter}`, l.knee);
    turns.set(`KneeLow_${letter}`, l.hock);
    turns.set(`FootY_${letter}`, l.foot - l.hip - l.knee - l.hock);
  }
  const posed: THREE.Matrix4[] = [];
  bones.forEach((bone, i) => {
    const matrix = rest[i].clone();
    if (bone.parent >= 0)
      matrix
        .premultiply(rest[bone.parent].clone().invert())
        .premultiply(posed[bone.parent]);
    const turn = turns.get(bone.name);
    if (turn) {
      const at = new THREE.Vector3().setFromMatrixPosition(matrix);
      matrix
        .setPosition(0, 0, 0)
        .premultiply(
          new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(turn))
        )
        .setPosition(at);
    }
    posed.push(matrix);
  });
  const heights = bones.flatMap((bone, i) =>
    bone.name.startsWith('FootZ_') ? [posed[i].elements[14] - 34.56] : []
  );
  const drop = new THREE.Matrix4().makeTranslation(0, 0, -Math.min(...heights));
  return posed.map((matrix) => matrix.premultiply(drop));
}
