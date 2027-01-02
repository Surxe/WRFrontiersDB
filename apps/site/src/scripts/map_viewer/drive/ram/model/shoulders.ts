/**
 * The hunched shoulders: shells laid over each other like an armadillo's,
 * highest just behind the prow, with light under their back edges. Torso space.
 */
import type { Vec3 } from '../../../../../types/model';
import type { Build } from './build';
import { bothSides } from './kit';
import { PAINT } from './palette';

/** A shell's arc over the shoulder, `[y, z]` from the neck out and down. */
const ARC: readonly (readonly [number, number])[] = [
  [178, 585],
  [300, 610],
  [405, 545],
  [455, 415],
  [440, 265],
];
/** What the arc shrinks toward. */
const PIVOT = [200, 250] as const;

interface Shell {
  /** Front and back edge. */
  x: readonly [number, number];
  /** The arc's size at the two edges. */
  scale: readonly [number, number];
  color: number;
}

const SHELLS: readonly Shell[] = [
  { x: [430, 250], scale: [0.72, 1.04], color: PAINT.armourDark },
  { x: [270, 85], scale: [1.02, 1.16], color: PAINT.armour },
  { x: [95, -65], scale: [1.02, 1.03], color: PAINT.armour },
  { x: [-52, -195], scale: [0.9, 0.84], color: PAINT.armourDark },
];

const arcPoint = (i: number, x: number, scale: number, side: number): Vec3 => [
  // Leans back going down, so that the shells rake forward.
  x - (610 - ARC[i][1]) * 0.22,
  (PIVOT[0] + (ARC[i][0] - PIVOT[0]) * scale) * side,
  PIVOT[1] + (ARC[i][1] - PIVOT[1]) * scale,
];

export function buildShoulders({ solids, seams }: Build): void {
  bothSides((side) => {
    const from: Vec3 = [0, 180 * side, 260];
    SHELLS.forEach(({ x, scale, color }, s) => {
      for (let i = 0; i + 1 < ARC.length; i++) {
        solids.plate(
          [
            arcPoint(i, x[0], scale[0], side),
            arcPoint(i + 1, x[0], scale[0], side),
            arcPoint(i + 1, x[1], scale[1], side),
            arcPoint(i, x[1], scale[1], side),
          ],
          {
            color: s === 1 && i === 3 ? PAINT.accent : color,
            thick: 34,
            bevel: 12,
            gap: 2,
            detail: s > 0,
            from,
          }
        );
      }
    });
    // The open back of the two tall shells, rimmed with light for the
    // camera behind.
    for (const s of [1, 2]) {
      const { x, scale } = SHELLS[s];
      seams.strip(
        ARC.map((_, i) => arcPoint(i, x[1] - 3, scale[1] * 1.035, side)),
        [-1, 0, 0],
        s === 1 ? 20 : 13,
        30
      );
    }
    // The joint inside, seen from behind and below.
    solids.bar(
      [-40, 200 * side, 330],
      [-40, 400 * side, 330],
      96,
      PAINT.frame,
      { sides: 14 }
    );
    solids.bar(
      [-40, 392 * side, 330],
      [-40, 424 * side, 330],
      62,
      PAINT.metal,
      { sides: 14 }
    );
  });
}
