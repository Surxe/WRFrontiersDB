/**
 * Shoulders and arms: no guns, two shield-arms held low in front like a
 * lineman's, so that their blades close into a plough under the head. On
 * the torso bone, in component space, right side.
 */
import type { Vec3 } from '../../../../../types/model';
import type { Build } from './build';
import { mix, rect, ringOf } from './kit';
import { PAINT } from './palette';
import { section, Surface } from './surface';

const SHOULDER: Vec3 = [-70, 318, 1000];
const ELBOW: Vec3 = [-165, 442, 868];
const WRIST: Vec3 = [232, 418, 858];

/** The shoulder's shells, back over front: where each runs along X, and its
 * size at the two ends. */
const LAMES = [
  { x: [78, -34], size: [0.56, 0.98], finish: PAINT.slate },
  { x: [-10, -124], size: [0.95, 1.03], finish: PAINT.red },
  { x: [-96, -194], size: [0.96, 0.98], finish: PAINT.red },
  { x: [-170, -268], size: [0.9, 0.7], finish: PAINT.slate },
] as const;

const lame = (x: number, size: number): Vec3[] =>
  section([x, 314, 985], [0, 192 * size, 0], [0, 0, 190 * size], [122, -14], {
    power: 2.5,
    count: 9,
  });

export function buildPauldron({ solids, seams }: Build): void {
  LAMES.forEach(({ x, size, finish }, i) => {
    const shell = new Surface(
      [0, 0.5, 1].map((t) =>
        lame(
          x[0] + (x[1] - x[0]) * t,
          // A little swell, so that the light runs along it.
          size[0] +
            (size[1] - size[0]) * t +
            (i === 0 ? 0.1 : 0.02) * Math.sin(Math.PI * t)
        )
      ),
      { from: [x[0], 300, 960] }
    );
    const cuts = [0, 0.36, 0.7, 1];
    for (let c = 0; c + 1 < cuts.length; c++)
      solids.panel(shell, rect(0, 1, cuts[c], cuts[c + 1]), {
        finish,
        thick: 17,
        bevel: 6,
        gap: 1.5,
        back: true,
        trim: i === 1 || i === 2,
      });
    // Steel along the back edge, and the light under it.
    if (i === 1 || i === 2) {
      solids.panel(shell, rect(0.84, 1.0, 0.03, 0.97), {
        finish: PAINT.steel,
        thick: 7,
        bevel: 3,
        lift: 16,
        back: true,
      });
      const rim = [0.02, 0.2, 0.4, 0.6, 0.8, 0.98].map((v) =>
        shell.at([1, v], 2).toArray()
      );
      seams.strip(rim, [-1, 0, 0], { width: 9, spill: 26 });
    }
  });
  // Two studs to shoulder-charge with.
  for (const [x, v] of [
    [-62, 0.44],
    [-150, 0.46],
  ]) {
    const arc = new Surface([lame(x - 4, 1.06), lame(x + 4, 1.06)], {
      from: [x, 300, 960],
    });
    const root = arc.at([0.5, v], 8);
    const up = arc.normal([0.5, v]);
    solids.turned(
      root.toArray(),
      [up.x + 0.25, up.y, up.z],
      [
        [0, 27],
        [8, 27],
        [12, 21],
        [44, 5],
        [47, 1],
      ],
      PAINT.steel,
      10
    );
  }
}

export function buildArm({ solids, seams }: Build): void {
  const { frame, red, slate, oxblood, chrome, burnt } = PAINT;
  solids.joint([-70, 276, 1000], [0, 1, 0], 82, 96);
  solids.hub([-70, 372, 1000], [0, 1, 0], 66, slate);
  // Upper arm, and its two pistons.
  solids.bar(SHOULDER, ELBOW, 42, frame);
  const upper = (t: number, size: number): Vec3[] =>
    ringOf(
      mix([-70, 372, 1000], ELBOW, t),
      [44 * size, 40 * size, 0],
      [40 * size, -20 * size, 52 * size],
      3,
      18
    );
  solids.rings(
    [upper(0.2, 0.9), upper(0.28, 1.05), upper(0.74, 1.15), upper(0.82, 1)],
    slate
  );
  solids.piston([30, 400, 975], [-70, 440, 872], 14);
  solids.joint(ELBOW, [0, 1, 0], 56, 62);
  solids.hub([ELBOW[0], ELBOW[1] + 62, ELBOW[2]], [0, 1, 0], 46, burnt);
  seams.ring([ELBOW[0], ELBOW[1] + 76, ELBOW[2]], [0, 1, 0], 25, 4);
  // An elbow spur.
  solids.turned(
    [ELBOW[0] - 40, ELBOW[1], ELBOW[2] + 6],
    [-1, 0.1, 0.18],
    [
      [0, 40],
      [12, 42],
      [20, 34],
      [88, 6],
      [92, 1],
    ],
    PAINT.steel,
    12
  );

  // Forearm: heavy toward the fist.
  const reach = (t: number, half: number, tall: number): Vec3[] =>
    section(mix(ELBOW, WRIST, t), [0, half, 0], [0, 0, tall], [-90, 270], {
      power: 3,
      count: 17,
    });
  const forearm = new Surface(
    [
      reach(0.16, 50, 50),
      reach(0.36, 68, 66),
      reach(0.68, 74, 72),
      reach(1, 56, 58),
    ],
    { from: mix(ELBOW, WRIST, 0.55) }
  );
  solids.panel(forearm, rect(0, 1, 0, 1), {
    finish: frame,
    thick: 3,
    bevel: 1,
    lift: -9,
  });
  const plate = { thick: 13, bevel: 5, gap: 2, trim: true } as const;
  // v: 0.25 outside, 0.5 on top, 0.75 inside.
  solids.panel(
    forearm,
    [
      [0.02, 0.1],
      [0.6, 0.08],
      [0.74, 0.4],
      [0.1, 0.38],
    ],
    { ...plate, finish: red }
  );
  solids.panel(
    forearm,
    [
      [0.63, 0.08],
      [0.98, 0.1],
      [0.98, 0.4],
      [0.77, 0.4],
    ],
    { ...plate, finish: slate, trim: false }
  );
  solids.panel(
    forearm,
    [
      [0.1, 0.42],
      [0.97, 0.43],
      [0.97, 0.6],
      [0.05, 0.62],
    ],
    { ...plate, finish: slate }
  );
  solids.panel(
    forearm,
    [
      [0.05, 0.64],
      [0.97, 0.62],
      [0.97, 0.9],
      [0.05, 0.9],
    ],
    { ...plate, finish: oxblood }
  );
  seams.on(
    forearm,
    [
      [0.06, 0.4],
      [0.97, 0.415],
    ],
    5,
    { width: 6, spill: 26 }
  );
  solids.hose(
    [
      [-110, 372, 960],
      [-20, 352, 955],
      [60, 352, 925],
      [110, 356, 890],
    ],
    9,
    frame
  );
  // The fist, closed on the blade's grip.
  solids.bar(mix(ELBOW, WRIST, 0.94), mix(ELBOW, WRIST, 1.08), 46, frame, {
    sides: 20,
  });
  for (let i = 0; i < 4; i++)
    solids.slab(
      [
        [236, 822 + i * 24],
        [292, 820 + i * 24],
        [300, 831 + i * 24],
        [292, 841 + i * 24],
        [236, 841 + i * 24],
      ],
      414,
      84,
      i % 2 ? slate : burnt,
      6
    );
  solids.bar([292, 410, 776], [292, 410, 950], 17, chrome);
}

/** The blade: its columns from the middle out (x, y, foot, top), and how
 * far each height stands ahead of the column: a plough's hollow face. */
const COLUMNS = [
  [512, 24, 738, 842],
  [490, 130, 722, 868],
  [438, 262, 716, 922],
  [356, 388, 728, 985],
  [246, 490, 752, 1046],
] as const;
const HOLLOW = [
  [0, 50],
  [0.2, 20],
  [0.45, 2],
  [0.75, 0],
  [1, 16],
] as const;

const blade = new Surface(
  COLUMNS.map(([x, y, foot, top]) =>
    HOLLOW.map(
      ([t, out]): Vec3 => [
        x + out * 0.88,
        y + out * 0.36,
        foot + (top - foot) * t,
      ]
    )
  ),
  { from: [100, 100, 860] }
);

export function buildBlade({ solids, edges, heat }: Build): void {
  const { steel, red, slate, frame, burnt } = PAINT;
  solids.panel(blade, rect(0, 1, 0, 1), {
    finish: frame,
    thick: 10,
    bevel: 3,
    lift: -12,
    back: true,
  });
  // The lip: steel teeth.
  const teeth = 6;
  for (let i = 0; i < teeth; i++) {
    const [a, b] = [i / teeth, (i + 1) / teeth];
    solids.panel(
      blade,
      [
        [a, -0.0],
        [b, 0.0],
        [b, 0.24],
        [a, 0.24],
      ],
      {
        finish: i % 2 ? steel : burnt,
        thick: 19,
        bevel: 8,
        gap: 1.2,
        back: true,
      }
    );
  }
  const plate = { thick: 13, bevel: 5, gap: 2, trim: true } as const;
  solids.panel(
    blade,
    [
      [0.01, 0.31],
      [0.34, 0.31],
      [0.4, 0.97],
      [0.01, 0.97],
    ],
    { ...plate, finish: slate }
  );
  solids.panel(
    blade,
    [
      [0.35, 0.31],
      [0.7, 0.31],
      [0.77, 0.8],
      [0.4, 0.8],
    ],
    { ...plate, finish: red, thick: 17 }
  );
  solids.panel(
    blade,
    [
      [0.71, 0.31],
      [0.99, 0.31],
      [0.99, 0.8],
      [0.78, 0.8],
    ],
    { ...plate, finish: slate }
  );
  solids.panel(
    blade,
    [
      [0.41, 0.83],
      [0.99, 0.83],
      [0.99, 1],
      [0.42, 1],
    ],
    { finish: burnt, thick: 20, bevel: 7, back: true }
  );
  edges.on(
    blade,
    [
      [0.0, 0.275],
      [1, 0.275],
    ],
    5,
    { width: 8, spill: 34 }
  );
  heat.spread(
    blade,
    [0, 1, 0.01, 0.235],
    20.5,
    (s, t) => (1 - s * 0.75) * (1 - t * 0.5)
  );
  // Ribs down its back, and the line of light the camera behind sees.
  const behind = (u: number, v: number, by: number): Vec3 =>
    blade.at([u, v], -12 - by).toArray();
  for (const u of [0.3, 0.55, 0.8])
    for (const [a, b] of [
      [0.08, 0.5],
      [0.5, 0.92],
    ])
      solids.bar(behind(u, a, 3), behind(u, b, 3), 11, slate, { sides: 8 });
  for (const v of [0.3, 0.72])
    solids.bar(behind(0.1, v, 2), behind(0.95, v, 2), 9, burnt, { sides: 8 });
  edges.strip(
    [behind(0.965, 0.06, 2), behind(0.965, 0.5, 2), behind(0.965, 0.94, 2)],
    [-0.8, -0.6, 0],
    { width: 10, spill: 22 }
  );
}
