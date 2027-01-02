/**
 * The prow: a V of heavy steel facets around a blunt ram head, its ends
 * swept back and up past the shoulders, so that it frames the robot from
 * behind. `buildBlade` also makes the low plough on the chassis.
 */
import type { Vec3 } from '../../../../../types/model';
import type { Build } from './build';
import { bothSides, mix } from './kit';
import { PAINT } from './palette';

/** A vertical line of the blade, where two facets meet. */
export interface BladeColumn {
  /** Plan position of the blade's middle (right side). */
  x: number;
  y: number;
  /** `[how far forward of the middle, height]` from the bottom up. */
  profile: readonly (readonly [number, number])[];
}

const rowPoint = (c: BladeColumn, row: number, side: number): Vec3 => [
  c.x + c.profile[row][0],
  c.y * side,
  c.profile[row][1],
];

/** Half of a blade on `side`, from the nose column outward. */
export function buildBlade(
  { solids, edges, heat }: Build,
  columns: readonly BladeColumn[],
  side: 1 | -1,
  thick: number
): void {
  const rows = columns[0].profile.length;
  const shift = ([x, y, z]: Vec3, by: number): Vec3 => [x + by, y, z];
  for (let c = 0; c + 1 < columns.length; c++) {
    const [inner, outer] = [columns[c], columns[c + 1]];
    const behind: Vec3 = [inner.x - 600, 0, inner.profile[1][1]];
    for (let r = 0; r + 1 < rows; r++) {
      const quad = [
        rowPoint(inner, r, side),
        rowPoint(outer, r, side),
        rowPoint(outer, r + 1, side),
        rowPoint(inner, r + 1, side),
      ];
      const face = solids.plate(quad, {
        color: r === 0 ? PAINT.steel : r % 2 ? PAINT.armour : PAINT.armourDark,
        thick: thick * (r === 0 ? 1.25 : 1),
        bevel: thick * 0.35,
        gap: 4,
        detail: r > 0,
        from: behind,
      });
      // The frame behind the facets, showing in the seams and at the back.
      solids.plate(
        quad.map((p) => shift(p, -14)),
        { color: PAINT.armourDark, thick: 12, bevel: 2, gap: 8, from: behind }
      );
      // Heat climbs from the nose and the lower lip.
      const reach = [1, 0.62, 0.3, 0.12];
      const hot = (k: number, row: number): number =>
        (reach[k] ?? 0) * (1 - row / (rows - 0.4));
      // The plate may list its corners the other way around.
      const levels = [
        hot(c, r),
        hot(c + 1, r),
        hot(c + 1, r + 1),
        hot(c, r + 1),
      ];
      const first = Math.hypot(
        face[0][1] - quad[0][1],
        face[0][2] - quad[0][2]
      );
      const turned = first > thick * 2;
      heat.patch(
        face.map((p) => shift(p, 14)),
        turned ? levels.reverse() : levels
      );
    }
    // A rib down the back of each column.
    for (let r = 0; r + 1 < rows; r++) {
      const a = shift(rowPoint(outer, r, side), -24);
      const b = shift(rowPoint(outer, r + 1, side), -24);
      solids.bar(a, b, thick * 0.55, PAINT.armourDark, { sides: 6 });
    }
  }
  // The seam above the lip, all along the front.
  edges.strip(
    columns.map((c) => shift(rowPoint(c, 1, side), thick + 6)),
    [1, side * 0.7, 0],
    thick * 0.5,
    thick * 1.5
  );
}

const COLUMNS: readonly BladeColumn[] = [
  {
    x: 740,
    y: 0,
    profile: [
      [95, -290],
      [0, -160],
      [-50, 20],
      [-150, 130],
    ],
  },
  {
    x: 590,
    y: 250,
    profile: [
      [80, -270],
      [0, -140],
      [-45, 60],
      [-130, 180],
    ],
  },
  {
    x: 385,
    y: 475,
    profile: [
      [60, -225],
      [0, -95],
      [-35, 130],
      [-100, 270],
    ],
  },
  {
    x: 150,
    y: 660,
    profile: [
      [30, -130],
      [0, -30],
      [-30, 200],
      [-70, 370],
    ],
  },
];

/** The battering ram itself: a stepped steel wedge on a thick beam. */
function ramHead({ solids, edges, heat }: Build): void {
  const beam: Vec3 = [480, 0, -50];
  const ring = (x: number, half: number, low: number, high: number): Vec3[] => [
    [x, -half * 0.55, low],
    [x, half * 0.55, low],
    [x, half, low + (high - low) * 0.3],
    [x, half, low + (high - low) * 0.72],
    [x, half * 0.5, high],
    [x, -half * 0.5, high],
    [x, -half, low + (high - low) * 0.72],
    [x, -half, low + (high - low) * 0.3],
  ];
  const from: Vec3 = beam;
  solids.plate(ring(510, 165, -215, 130), {
    color: PAINT.frame,
    thick: 190,
    bevel: 10,
    from: [300, 0, -40],
  });
  solids.plate(ring(690, 215, -260, 165), {
    color: PAINT.armourDark,
    thick: 70,
    bevel: 24,
    from,
  });
  solids.plate(ring(768, 184, -228, 130), {
    color: PAINT.steel,
    thick: 62,
    bevel: 26,
    from,
  });
  solids.plate(ring(834, 146, -192, 92), {
    color: PAINT.steel,
    thick: 120,
    bevel: 62,
    from,
  });
  // Lit collars between the steps.
  for (const [x, half, low, high] of [
    [766, 194, -238, 140],
    [832, 156, -202, 102],
  ] as const) {
    const points = ring(x, half, low, high);
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length];
      const middle = mix(a, b, 0.5);
      edges.strip([a, b], [0.35, middle[1], middle[2] + 40], 13, 26);
    });
  }
  // The snout glows from its tip back.
  const tip = ring(957, 86, -133, 33);
  const base = ring(896, 149, -195, 95);
  heat.patch(tip, [1, 1, 1, 1, 1, 1, 1, 1]);
  tip.forEach((a, i) => {
    const j = (i + 1) % tip.length;
    heat.patch([a, tip[j], base[j], base[i]], [1, 1, 0.45, 0.45]);
  });
}

export function buildProw(build: Build): void {
  const { solids, edges } = build;
  ramHead(build);
  bothSides((side) => {
    buildBlade(build, COLUMNS, side, 34);
    // The top edge, lit toward the camera behind.
    edges.strip(
      COLUMNS.map((c): Vec3 => {
        const [x, y, z] = rowPoint(c, 3, side);
        return [x + 2, y, z + 8];
      }),
      [-0.5, 0, 1],
      14,
      30
    );
    // A tusk on each end, sweeping up and back.
    const tip = COLUMNS[3];
    const root = rowPoint(tip, 2, side);
    const top = rowPoint(tip, 3, side);
    solids.plate(
      [
        [root[0] + 90, root[1] - 20 * side, root[2] - 60],
        [top[0] + 120, top[1] + 30 * side, top[2] - 20],
        [top[0] + 230, top[1] + 95 * side, top[2] + 225],
        [top[0] - 40, top[1] + 45 * side, top[2] + 40],
        [root[0] - 70, root[1], root[2] - 90],
      ],
      {
        color: PAINT.steel,
        thick: 62,
        bevel: 24,
        from: [root[0], 0, root[2]],
      }
    );
    // Its back face carries the line that is seen from behind.
    edges.strip(
      [
        [tip.x - 20, (tip.y - 6) * side, -115],
        [tip.x - 48, (tip.y - 6) * side, -25],
        [tip.x - 78, (tip.y - 2) * side, 200],
        [tip.x - 116, (tip.y + 4) * side, 350],
      ],
      [-1, -0.35 * side, 0],
      20,
      40
    );
    // Arms that carry the blade.
    for (const [a, b] of [
      [
        [180, 250, 60],
        [330, 470, 90],
      ],
      [
        [200, 240, 250],
        [240, 540, 180],
      ],
      [
        [250, 200, -10],
        [480, 240, -180],
      ],
    ] as const) {
      solids.bar(
        [a[0], a[1] * side, a[2]],
        [b[0], b[1] * side, b[2]],
        30,
        PAINT.armourDark,
        { sides: 8, endRadius: 22 }
      );
    }
  });
}
