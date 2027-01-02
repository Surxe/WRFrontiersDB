/**
 * Armour on the chassis, so that it belongs to the body: a low plough ahead
 * of the wheels, and slabs over the hips. Written in the chassis model's
 * space (ground at Z 0), then moved into the bone's.
 */
import type { Vec3 } from '../../../../../types/model';
import { newBuild, type Build } from './build';
import { bothSides } from './kit';
import { PAINT } from './palette';
import { buildBlade, type BladeColumn } from './prow';

export interface ChassisPart {
  bone: string;
  /** The bone's rest position in the chassis model; its axes are the
   * model's. */
  origin: Vec3;
  build: Build;
}

const PLOUGH: readonly BladeColumn[] = [
  {
    x: 560,
    y: 0,
    profile: [
      [65, 70],
      [0, 175],
      [-45, 330],
    ],
  },
  {
    x: 470,
    y: 190,
    profile: [
      [55, 75],
      [0, 180],
      [-45, 335],
    ],
  },
  {
    x: 335,
    y: 335,
    profile: [
      [45, 95],
      [0, 200],
      [-40, 350],
    ],
  },
];

function plough(): Build {
  const build = newBuild([0, 0, 200]);
  const { solids } = build;
  bothSides((side) => {
    buildBlade(build, PLOUGH, side, 28);
    solids.piston(
      [190, 70 * side, 470],
      [440, 130 * side, 215],
      24,
      PAINT.armourDark,
      PAINT.metal
    );
    solids.bar([150, 46 * side, 420], [470, 60 * side, 290], 26, PAINT.frame, {
      sides: 8,
    });
  });
  return build;
}

function hips(): Build {
  const build = newBuild([-40, 0, 450]);
  const { solids, seams } = build;
  bothSides((side) => {
    // Two slabs, the front one over the rear one.
    solids.plate(
      [
        [-310, 338 * side, 565],
        [-20, 345 * side, 575],
        [-50, 374 * side, 385],
        [-250, 368 * side, 400],
      ],
      { color: PAINT.armourDark, thick: 30, bevel: 12, detail: true }
    );
    solids.plate(
      [
        [-70, 360 * side, 592],
        [190, 352 * side, 560],
        [245, 372 * side, 440],
        [-95, 392 * side, 372],
      ],
      { color: PAINT.armour, thick: 34, bevel: 13, detail: true }
    );
    for (const x of [-190, 120]) {
      solids.bar([x, 250 * side, 520], [x, 350 * side, 490], 24, PAINT.frame, {
        sides: 8,
      });
    }
    seams.strip(
      [
        [-292, 340 * side, 440],
        [-262, 340 * side, 560],
      ],
      [-1, 0.4 * side, 0],
      14,
      26
    );
  });
  return build;
}

export function buildChassisParts(): ChassisPart[] {
  return [
    { bone: 'Chassis', origin: [-56.7, 0, 538.4], build: plough() },
    { bone: 'Pelvis', origin: [-86.5, 0, 616.3], build: hips() },
  ];
}
