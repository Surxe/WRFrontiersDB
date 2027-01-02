/**
 * The ram bot's trunk: a humped hull that falls away forward to the prow,
 * with a ridge of spine plates, a low visor, engine bells and exhaust stacks
 * behind. Torso space.
 */
import type { Vec3 } from '../../../../../types/model';
import type { Build } from './build';
import { bothSides, mix } from './kit';
import { PAINT } from './palette';

/** Cross-sections from back to front: the right half, from the spine down. */
const SECTIONS: readonly (readonly Vec3[])[] = [
  [
    [-330, 0, 335],
    [-330, 120, 325],
    [-330, 215, 250],
    [-330, 215, 140],
    [-290, 120, 75],
  ],
  [
    [-190, 0, 495],
    [-190, 130, 482],
    [-190, 255, 390],
    [-190, 255, 190],
    [-190, 120, 55],
  ],
  [
    [60, 0, 640],
    [60, 145, 622],
    [60, 290, 480],
    [60, 285, 180],
    [60, 130, 20],
  ],
  [
    [290, 0, 560],
    [290, 135, 540],
    [290, 265, 400],
    [290, 260, 110],
    [290, 130, -50],
  ],
  [
    [500, 0, 330],
    [500, 115, 315],
    [500, 210, 220],
    [500, 210, -10],
    [500, 110, -140],
  ],
];

const flip = ([x, y, z]: Vec3, side: number): Vec3 => [x, y * side, z];

/** Scaled toward the hull's core: the dark frame under the plates. */
const frameOf = ([x, y, z]: Vec3): Vec3 => [
  x * 0.97,
  y * 0.95,
  (z - 250) * 0.95 + 250,
];

function trunk({ solids }: Build): void {
  bothSides((side) => {
    const sections = SECTIONS.map((s) => s.map((p) => flip(p, side)));
    solids.skin(
      sections.map((s) => s.map(frameOf)),
      () => ({ color: PAINT.frame, thick: 6, bevel: 1 })
    );
    solids.skin(sections, (s, r) => ({
      color: (s + r) % 3 === 1 ? PAINT.armour : PAINT.armourDark,
      detail: true,
      thick: r === 0 ? 20 : 30,
      bevel: 11,
      gap: 7,
    }));
    // Close the front, behind the prow.
    solids.plate(sections[sections.length - 1], {
      color: PAINT.armourDark,
      thick: 18,
      bevel: 8,
      detail: true,
    });
    // Close the back behind the engines.
    solids.plate(sections[0], { color: PAINT.frame, thick: 12, bevel: 4 });
  });
}

/** Spine plates, each overlapping the next toward the back. */
function spine({ solids, seams }: Build): void {
  const ridge: readonly Vec3[] = [
    [415, 0, 470],
    [290, 0, 600],
    [140, 0, 668],
    [-20, 0, 640],
    [-165, 0, 560],
    [-315, 0, 405],
  ];
  for (let i = 0; i + 1 < ridge.length; i++) {
    const front = ridge[i];
    const back = mix(ridge[i], ridge[i + 1], 0.86);
    const half = [62, 78, 92, 92, 84][i];
    // A roofed plate: two sides meeting on the ridge, points to the back.
    bothSides((side) => {
      solids.plate(
        [
          [front[0], 0, front[2] + 8],
          [front[0] + 14, half * side, front[2] - 44],
          [back[0] + 34, half * 0.9 * side, back[2] - 38],
          [back[0] - 12, 0, back[2] + 18],
        ],
        {
          color: i % 2 ? PAINT.armourDark : PAINT.armour,
          thick: 24,
          bevel: 9,
          gap: 1,
        }
      );
      // The gap behind it: a chevron that opens toward the camera.
      const next = ridge[i + 1];
      const up: Vec3 = [next[2] - front[2], 0, front[0] - next[0]];
      const seat = mix(back, next, 0.55);
      seams.strip(
        [
          [seat[0] - 8, 0, seat[2] + 26],
          [seat[0] + 44, half * 1.25 * side, seat[2] - 26],
        ],
        [up[0], side * 60, up[2]],
        15,
        46
      );
    });
  }
}

/** The head: a slit visor under a brow, sunk between the shoulders. */
function head({ solids, seams }: Build): void {
  solids.plate(
    [
      [360, -92, 430],
      [520, -70, 318],
      [520, 70, 318],
      [360, 92, 430],
    ],
    { color: PAINT.armourDark, thick: 88, bevel: 30, from: [380, 0, 0] }
  );
  solids.plate(
    [
      [350, -104, 520],
      [556, -62, 385],
      [556, 62, 385],
      [350, 104, 520],
    ],
    { color: PAINT.armour, thick: 26, bevel: 10, from: [380, 0, 0] }
  );
  bothSides((side) =>
    seams.strip(
      [
        [556, 0, 372],
        [550, 64 * side, 372],
        [450, 96 * side, 428],
      ],
      [1, side * 0.5, 0.1],
      13,
      20
    )
  );
}

/** One thruster: a raked, flat-sided nozzle with lit vanes inside. */
function thruster({ solids, seams }: Build, side: 1 | -1): void {
  // The mouth's corners from the spine out, wider at the top: with its
  // mirror image, a chevron.
  const mouth: readonly Vec3[] = [
    [-420, 34 * side, 305],
    [-420, 226 * side, 372],
    [-420, 246 * side, 250],
    [-420, 196 * side, 158],
    [-420, 34 * side, 118],
  ];
  const center: Vec3 = [-420, 140 * side, 240];
  const grow = (p: Vec3, by: number, back: number): Vec3 => {
    const q = mix(center, p, by);
    return [p[0] + back, q[1], q[2]];
  };
  mouth.forEach((a, i) => {
    const b = mouth[(i + 1) % mouth.length];
    solids.plate(
      [grow(a, 1, 0), grow(b, 1, 0), grow(b, 0.82, 130), grow(a, 0.82, 130)],
      { color: PAINT.armourDark, thick: 20, bevel: 7, from: center }
    );
    // The bare lip around the mouth.
    solids.plate(
      [grow(a, 1, 8), grow(b, 1, 8), grow(b, 1, 44), grow(a, 1, 44)],
      { color: PAINT.metal, thick: 29, bevel: 8, from: center }
    );
  });
  const floor = mouth.map((p) => grow(p, 0.96, 62));
  solids.plate(floor, { color: PAINT.frame, thick: 8, from: [0, 0, 240] });
  const inner = [floor[0], floor[4]];
  const outer = [floor[1], floor[3]];
  for (let i = 0; i < 4; i++) {
    const t = 0.14 + i * 0.235;
    const a = mix(inner[0], inner[1], t);
    const b = mix(outer[0], outer[1], t);
    seams.strip(
      [
        [-376, a[1] + 12 * side, a[2]],
        [-376, b[1] - 8 * side, b[2]],
      ],
      [-1, 0, 0],
      17,
      26
    );
    if (i === 3) continue;
    const c = mix(inner[0], inner[1], t + 0.118);
    const d = mix(outer[0], outer[1], t + 0.118);
    solids.bar([-392, c[1], c[2]], [-392, d[1], d[2]], 9, PAINT.metal, {
      sides: 6,
    });
  }
}

/** The engines: two nozzles in a chevron, and stacks over them. */
function engines(build: Build): void {
  const { solids, seams } = build;
  bothSides((side) => {
    thruster(build, side);
    // A lit line from each shoulder down to the nozzles.
    seams.strip(
      [
        [-176, 190 * side, 478],
        [-322, 172 * side, 332],
      ],
      [-1, side * 0.5, 1],
      15,
      48
    );
    // Exhaust stacks, swept back.
    for (let i = 0; i < 3; i++) {
      const root: Vec3 = [-60 - i * 62, (196 + i * 14) * side, 520 - i * 36];
      const tip: Vec3 = [
        root[0] - 150,
        root[1] + 26 * side,
        root[2] + 158 - i * 16,
      ];
      solids.bar(root, mix(root, tip, 0.72), 25, PAINT.frame);
      solids.bar(mix(root, tip, 0.5), mix(root, tip, 0.58), 31, PAINT.metal);
      solids.turned(
        mix(root, tip, 0.7),
        [tip[0] - root[0], tip[1] - root[1], tip[2] - root[2]],
        [
          [0, 27],
          [8, 34],
          [62, 34],
          [62, 25],
          [20, 22],
          [20, 0],
        ],
        PAINT.metal,
        12
      );
      const mouth = mix(root, tip, 0.86);
      seams.disc(mouth, [-150, 26 * side, 158 - i * 16], 20);
    }
    // Hoses from the engine into the hull.
    for (let i = 0; i < 3; i++) {
      solids.hose(
        [
          [-335, (60 + i * 26) * side, 130 - i * 8],
          [-395, (76 + i * 30) * side, 84],
          [-330, (110 + i * 34) * side, 40],
          [-215, (110 + i * 30) * side, 62],
        ],
        11,
        PAINT.frame
      );
    }
  });
}

/** Vents and pistons along the flanks, below the shoulders. */
function flanks({ solids, seams }: Build): void {
  bothSides((side) => {
    for (let i = 0; i < 7; i++) {
      const x = -175 + i * 27;
      solids.plate(
        [
          [x, 292 * side, 215],
          [x + 17, 292 * side, 215],
          [x + 47, 300 * side, 352],
          [x + 30, 300 * side, 352],
        ],
        { color: PAINT.frame, thick: 24, bevel: 4 }
      );
    }
    seams.strip(
      [
        [-175, 300 * side, 190],
        [40, 312 * side, 176],
        [225, 292 * side, 118],
      ],
      [0, side, -0.1],
      12,
      34
    );
    // The thrust rams that drive the prow.
    solids.piston(
      [60, 322 * side, 130],
      [400, 335 * side, 40],
      34,
      PAINT.armourDark,
      PAINT.metal
    );
    solids.piston(
      [120, 170 * side, -20],
      [470, 190 * side, -120],
      30,
      PAINT.armourDark,
      PAINT.metal
    );
    solids.box([40, 300 * side, 130], [130, 70, 96], PAINT.armourDark, 14);
  });
  // The turret ring that it stands on.
  solids.turned(
    [0, 0, 0],
    [0, 0, 1],
    [
      [0, 0],
      [0, 150],
      [22, 172],
      [60, 172],
      [74, 150],
      [80, 0],
    ],
    PAINT.frame,
    24
  );
}

export function buildHull(build: Build): void {
  trunk(build);
  spine(build);
  head(build);
  engines(build);
  flanks(build);
}
