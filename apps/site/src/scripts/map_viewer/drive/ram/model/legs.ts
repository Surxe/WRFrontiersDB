/**
 * The legs: a ram's, standing on hooves. Hips and skirt on the pelvis; the
 * right leg's parts each on their bone, in component space (the reference
 * pose), with room at every joint for it to fold.
 */
import type { Vec3 } from '../../../../../types/model';
import type { Build } from './build';
import { along, rect, ringOf } from './kit';
import { PAINT } from './palette';
import { ANKLE, HIP, HOCK, KNEE } from './skeleton';
import { section, Surface } from './surface';

const { red, oxblood, slate, steel, burnt, frame, chrome } = PAINT;

/** The legs' middle plane, a little outside the bones. */
const MID = 280;
const at = ([x, , z]: Vec3, y = MID): Vec3 => [x, y, z];

/** A limb's own axes: along it from joint `a` to `b`, and its front. */
function limb(a: Vec3, b: Vec3): { length: number; down: Vec3; front: Vec3 } {
  const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
  const length = Math.hypot(dx, dz);
  const [x, z] = [dx / length, dz / length];
  return { length, down: [x, 0, z], front: [-z, 0, x] };
}

/** Across a limb: `[along it, half width, half depth, set forward]`. */
type Rib = readonly [number, number, number, number];

const shell = (
  a: Vec3,
  { down, front }: { down: Vec3; front: Vec3 },
  ribs: readonly Rib[],
  arc: readonly [number, number],
  power = 2.7
): Surface =>
  new Surface(
    ribs.map(([t, half, deep, forward]) =>
      section(
        along(along(at(a), down, t), front, forward),
        [0, half, 0],
        [front[0] * deep, 0, front[2] * deep],
        arc,
        { power, count: 13 }
      )
    ),
    { from: along(at(a), down, ribs[1][0]) }
  );

/** Hips, the block between them, and the skirt. Right half. */
export function buildPelvis({ solids, seams }: Build): void {
  const hip = at(HIP, 0);
  solids.bar(hip, [hip[0], 186, hip[2]], 58, frame, { sides: 24 });
  solids.turned(
    [hip[0], 118, hip[2]],
    [0, 1, 0],
    [
      [0, 62],
      [4, 80],
      [34, 80],
      [40, 66],
      [58, 66],
    ],
    slate,
    28
  );
  const block = new Surface(
    (
      [
        [-205, 70, 628, 56],
        [-150, 104, 640, 88],
        [-20, 118, 652, 92],
        [90, 100, 650, 84],
        [140, 66, 640, 62],
      ] as const
    ).map(([x, half, z, tall]) =>
      section([x, 0, z], [0, half, 0], [0, 0, tall], [90, -90], {
        power: 3.2,
        count: 11,
      })
    ),
    { from: [-40, 0, 640] }
  );
  solids.panel(block, rect(0, 1, 0, 1), { finish: frame, thick: 6, bevel: 2 });
  solids.panel(block, rect(0.42, 0.95, 0.12, 0.46), {
    finish: slate,
    thick: 14,
    lift: 4,
    trim: true,
  });
  solids.panel(block, rect(0.45, 0.98, 0.52, 0.86), {
    finish: oxblood,
    thick: 14,
    lift: 4,
  });
  // A guard over the hip, on the hip's own circle: the thigh swings in it.
  const guard = new Surface(
    [168, 250, 325, 378].map((y, i) =>
      section(
        [HIP[0], y, HIP[2]],
        [[166, 168, 162, 132][i], 0, 0],
        [0, 0, [166, 168, 162, 132][i]],
        [62, 176],
        { power: 2, count: 9 }
      )
    ),
    { from: [HIP[0], 270, HIP[2]] }
  );
  const cuts = [0, 0.34, 0.67, 1];
  for (let i = 0; i < 3; i++)
    solids.panel(guard, rect(0, 1, cuts[i], cuts[i + 1]), {
      finish: i === 1 ? red : slate,
      thick: 15,
      bevel: 6,
      gap: 2,
      back: true,
      trim: true,
    });
  seams.on(
    guard,
    [
      [0.04, 0.67],
      [0.96, 0.67],
    ],
    6,
    { width: 6, spill: 24 }
  );
  for (const x of [-150, -60])
    solids.bar([x, 90, 690], [x, 196, 768], 15, frame);
  // The skirt's tassets, clear of the thighs inside them.
  solids.plate(
    [
      [146, 20, 716],
      [132, 104, 712],
      [140, 112, 610],
      [168, 62, 528],
      [176, 20, 548],
    ],
    { finish: slate, thick: 15, bevel: 6, from: [0, 0, 640] }
  );
  solids.plate(
    [
      [-206, 24, 706],
      [-186, 116, 700],
      [-214, 122, 590],
      [-246, 70, 520],
      [-254, 24, 540],
    ],
    { finish: red, thick: 15, bevel: 6, from: [0, 0, 640] }
  );
  seams.strip(
    [
      [-226, 44, 686],
      [-262, 46, 566],
    ],
    [-1, 0, 0.3],
    { width: 8, spill: 26 }
  );
}

/** The skirt's middle: a steel tongue in front, a plate behind. */
export function buildSkirt({ solids, edges }: Build): void {
  solids.plate(
    [
      [158, -34, 728],
      [158, 34, 728],
      [186, 28, 560],
      [198, 0, 486],
      [186, -28, 560],
    ],
    { finish: steel, thick: 20, bevel: 9, from: [0, 0, 640] }
  );
  solids.plate(
    [
      [-214, -30, 716],
      [-214, 30, 716],
      [-262, 26, 548],
      [-280, 0, 470],
      [-262, -26, 548],
    ],
    { finish: burnt, thick: 18, bevel: 8, from: [0, 0, 640] }
  );
  edges.strip(
    [
      [-238, 0, 700],
      [-276, 0, 560],
    ],
    [-1, 0, 0.3],
    { width: 9, spill: 20 }
  );
}

export function buildThigh({ solids, seams }: Build): void {
  const axes = limb(HIP, KNEE);
  const { down, front, length } = axes;
  const place = (t: number, y: number, out: number): Vec3 =>
    along(along(at(HIP, y), down, t), front, out);
  // Bone, hip drum, and what drives the knee.
  solids.bar(at(HIP), at(KNEE), 52, frame, { endRadius: 42, sides: 20 });
  solids.joint(at(HIP), [0, 1, 0], 76, 92);
  solids.hub([HIP[0], 388, HIP[2]], [0, 1, 0], 74, burnt);
  seams.ring([HIP[0], 404, HIP[2]], [0, 1, 0], 41, 5);
  for (const y of [226, 330])
    solids.piston(place(40, y, -84), place(length - 34, y, -44), 17);
  // The shell: from behind the outside (v 0) over the front to the inside.
  const thigh = shell(
    HIP,
    axes,
    [
      [-62, 76, 78, 0],
      [10, 102, 116, 4],
      [95, 114, 126, 10],
      [180, 104, 104, 8],
      [246, 82, 72, 0],
    ],
    [-62, 206]
  );
  solids.panel(thigh, rect(0, 1, 0, 1), {
    finish: frame,
    thick: 6,
    bevel: 2,
    lift: -12,
    back: true,
  });
  const plate = { thick: 18, bevel: 7, gap: 2.5, trim: true } as const;
  solids.panel(
    thigh,
    [
      [0.04, 0.37],
      [0.66, 0.31],
      [0.8, 0.76],
      [0.06, 0.8],
    ],
    { ...plate, finish: red, thick: 22 }
  );
  solids.panel(
    thigh,
    [
      [0.69, 0.33],
      [0.97, 0.37],
      [0.97, 0.72],
      [0.82, 0.74],
    ],
    { ...plate, finish: slate, trim: false }
  );
  solids.panel(
    thigh,
    [
      [0.36, 0.02],
      [0.95, 0.06],
      [0.78, 0.28],
      [0.42, 0.3],
    ],
    { ...plate, finish: slate }
  );
  solids.panel(
    thigh,
    [
      [0.1, 0.82],
      [0.86, 0.78],
      [0.82, 0.98],
      [0.1, 0.98],
    ],
    { ...plate, finish: oxblood }
  );
  // A second course on the front, like a cuisse.
  solids.panel(
    thigh,
    [
      [0.16, 0.47],
      [0.52, 0.45],
      [0.6, 0.66],
      [0.18, 0.69],
    ],
    { finish: burnt, thick: 9, bevel: 4, lift: 21 }
  );
  solids.vent(
    thigh,
    [
      [0.24, 0.52],
      [0.46, 0.51],
      [0.49, 0.61],
      [0.25, 0.63],
    ],
    5,
    30,
    steel
  );
  seams.on(
    thigh,
    [
      [0.06, 0.345],
      [0.4, 0.325],
      [0.68, 0.3],
      [0.96, 0.345],
    ],
    6,
    { width: 7, spill: 32 }
  );
}

/** The knee's ram: a steel wedge on a stepped shield. */
export function buildKneeRam({ solids, edges, heat }: Build): void {
  // From above the joint to below it, creased down the middle.
  const rows = (
    [
      [186, 566, 62],
      [236, 540, 86],
      [262, 480, 98],
      [246, 404, 88],
      [196, 350, 58],
    ] as const
  ).map(([x, z, half]): Vec3[] =>
    [-1, -0.62, 0, 0.62, 1].map((k) => [
      x - 62 * Math.abs(k) ** 1.6,
      MID + k * half,
      z,
    ])
  );
  const shield = new Surface(rows, { from: at(KNEE) });
  solids.panel(shield, rect(0, 1, 0, 1), {
    finish: frame,
    thick: 10,
    bevel: 3,
    lift: -14,
    back: true,
  });
  const plate = { thick: 18, bevel: 7, gap: 2 } as const;
  for (const side of [-1, 1]) {
    const v = (off: number): number => 0.5 + off * side;
    solids.panel(
      shield,
      [
        [0, v(0.14)],
        [0.46, v(0.27)],
        [0.46, v(0.5)],
        [0, v(0.5)],
      ],
      { ...plate, finish: red, trim: true }
    );
    solids.panel(
      shield,
      [
        [0.5, v(0.27)],
        [1, v(0.12)],
        [1, v(0.5)],
        [0.5, v(0.5)],
      ],
      { ...plate, finish: slate }
    );
    edges.on(
      shield,
      [
        [0.02, v(0.125)],
        [0.48, v(0.255)],
        [0.98, v(0.105)],
      ],
      6,
      { width: 6, spill: 22 }
    );
    solids.bar(
      [150, MID + 92 * side, 452],
      [196, MID + 88 * side, 458],
      17,
      frame
    );
  }
  // The wedge itself: a diamond that comes to a blunt edge.
  const diamond = (x: number, size: number, z: number): Vec3[] => [
    [x, MID, z + 92 * size],
    [x - 6 * size, MID + 46 * size, z],
    [x, MID, z - 84 * size],
    [x - 6 * size, MID - 46 * size, z],
  ];
  solids.rings(
    [
      diamond(242, 1.06, 468),
      diamond(266, 1.08, 468),
      diamond(276, 0.96, 470),
      diamond(284, 0.9, 470),
    ],
    burnt,
    (band) => band === 1
  );
  solids.rings(
    [
      diamond(276, 0.84, 471),
      diamond(296, 0.82, 472),
      diamond(350, 0.3, 486),
      diamond(358, 0.14, 488),
    ],
    steel,
    (band) => band === 2
  );
  const [near, far] = [diamond(304, 0.77, 474), diamond(351, 0.32, 486)];
  near.forEach((p, i) => {
    const j = (i + 1) % near.length;
    heat.patch([p, near[j], far[j], far[i]], [0, 0, 1, 1]);
  });
}

/** From the knee back to the hock. */
export function buildShin({ solids, seams }: Build): void {
  const axes = limb(KNEE, HOCK);
  const { down, front } = axes;
  // `front` points up and back here: the thigh folds down onto that side.
  const under: Vec3 = [-front[0], 0, -front[2]];
  const below = under[2] < 0 ? under : front;
  solids.joint(at(KNEE), [0, 1, 0], 64, 88);
  solids.joint(at(HOCK), [0, 1, 0], 50, 84);
  solids.bar(at(KNEE), at(HOCK), 36, frame, { sides: 18 });
  for (const y of [MID - 96, MID + 96]) {
    const out = y > MID ? 1 : -1;
    solids.hub([KNEE[0], y - 6 * out, KNEE[2]], [0, out, 0], 62, slate);
    solids.hub([HOCK[0], y - 10 * out, HOCK[2]], [0, out, 0], 48, burnt);
    seams.ring([KNEE[0], y + 9 * out, KNEE[2]], [0, out, 0], 35, 5);
    // Side plates, waisted between the joints.
    const edge = (t: number, by: number): [number, number] => {
      const p = along(along(KNEE, down, t), below, by);
      return [p[0], p[2]];
    };
    solids.slab(
      [
        edge(34, -40),
        edge(110, -26),
        edge(214, -30),
        edge(232, 14),
        edge(176, 40),
        edge(104, 48),
        edge(42, 50),
      ],
      MID + 76 * out,
      20,
      out > 0 ? red : oxblood,
      7
    );
  }
  solids.piston(
    along(along(at(KNEE, MID - 30), down, 62), below, -34),
    along(along(at(KNEE, MID - 30), down, 214), below, -30),
    13
  );
  solids.piston(
    along(along(at(KNEE, MID + 30), down, 62), below, -34),
    along(along(at(KNEE, MID + 30), down, 214), below, -30),
    13
  );
  // Armour below, where it shows from the front.
  const belly = new Surface(
    (
      [
        [58, 74, 58],
        [110, 80, 74],
        [170, 74, 66],
        [206, 62, 48],
      ] as const
    ).map(([t, half, deep]) =>
      section(
        along(at(KNEE), down, t),
        [0, half, 0],
        [below[0] * deep, 0, below[2] * deep],
        [12, 168],
        { power: 2.8, count: 9 }
      )
    ),
    { from: along(at(KNEE), down, 130) }
  );
  solids.panel(belly, rect(0, 1, 0, 0.48), {
    finish: slate,
    thick: 14,
    gap: 2,
    back: true,
  });
  solids.panel(belly, rect(0, 1, 0.52, 1), {
    finish: slate,
    thick: 14,
    gap: 2,
    back: true,
  });
  seams.on(
    belly,
    [
      [0.04, 0.5],
      [0.96, 0.5],
    ],
    4,
    { width: 7, spill: 24 }
  );
}

/** The jet in the back of each cannon: for the jump. */
export const CALF_NOZZLE = {
  mouth: [-196, MID, 196] as Vec3,
  axis: [-0.42, 0, -0.91] as Vec3,
  radius: 38,
};

/** From the hock down to the ankle: a greave that flares over the hoof. */
export function buildCannon({ solids, seams, edges }: Build): void {
  const axes = limb(HOCK, ANKLE);
  const { down, front } = axes;
  solids.bar(at(HOCK), at(ANKLE), 42, frame, { sides: 20 });
  const greave = shell(
    HOCK,
    axes,
    [
      [-36, 74, 60, 4],
      [24, 106, 98, 4],
      [96, 102, 92, 4],
      [160, 104, 90, 6],
      [210, 124, 116, 10],
    ],
    [-74, 254]
  );
  solids.panel(greave, rect(0, 1, 0, 1), {
    finish: frame,
    thick: 6,
    bevel: 2,
    lift: -10,
    back: true,
  });
  const plate = { thick: 15, bevel: 6, gap: 2, trim: true } as const;
  for (const side of [-1, 1]) {
    const v = (off: number): number => 0.5 + off * side;
    solids.panel(
      greave,
      [
        [0.02, v(0.085)],
        [0.66, v(0.1)],
        [0.72, v(0.3)],
        [0.1, v(0.3)],
      ],
      { ...plate, finish: red }
    );
    solids.panel(
      greave,
      [
        [0.14, v(0.32)],
        [0.7, v(0.32)],
        [0.7, v(0.5)],
        [0.2, v(0.5)],
      ],
      { ...plate, finish: slate, trim: false }
    );
    // The cuff that flares over the hoof.
    solids.panel(
      greave,
      [
        [0.69, v(0.02)],
        [1, v(0.0)],
        [1, v(0.5)],
        [0.75, v(0.5)],
      ],
      { finish: side > 0 ? slate : oxblood, thick: 20, bevel: 8, back: true }
    );
    seams.on(
      greave,
      [
        [0.06, v(0.31)],
        [0.72, v(0.31)],
      ],
      5,
      { width: 6, spill: 26 }
    );
  }
  // The shin's keel.
  solids.panel(
    greave,
    [
      [0.0, 0.43],
      [0.78, 0.46],
      [0.78, 0.54],
      [0.0, 0.57],
    ],
    { finish: steel, thick: 30, bevel: 13 }
  );
  edges.on(
    greave,
    [
      [0.715, 0.24],
      [0.69, 0.4],
      [0.69, 0.6],
      [0.715, 0.76],
    ],
    17,
    { width: 6, spill: 18 }
  );
  // The hock's spur, swept up and back.
  const spur = (x: number, z: number, r: number, lean: number): Vec3[] =>
    ringOf([x, MID, z], [0, r * 0.8, 0], [r * lean, 0, r], 2.4, 14);
  solids.rings(
    [
      spur(-136, 318, 46, 0.1),
      spur(-172, 332, 42, 0.35),
      spur(-206, 360, 32, 0.6),
      spur(-232, 402, 20, 1.0),
      spur(-246, 448, 5, 1.2),
    ],
    steel
  );
  // The jet's housing and bell.
  const { mouth, axis } = CALF_NOZZLE;
  solids.turned(
    along(mouth, axis, -96),
    axis,
    [
      [0, 20],
      [8, 36],
      [52, 42],
      [56, 36],
      [62, 36],
      [66, 44],
      [90, 46],
      [96, 42],
      [92, 34],
      [60, 26],
      [58, 4],
    ],
    burnt
  );
  const deep = along(mouth, axis, -32);
  seams.face(ringOf(deep, [0, 26, 0], [axis[2] * 26, 0, -axis[0] * 26], 2, 20));
  for (const y of [MID - 62, MID + 62])
    solids.piston(
      along(along(at(HOCK, y), down, 70), front, -74),
      [ANKLE[0] - 62, y, ANKLE[2] - 2],
      12
    );
}

export function buildAnkle({ solids }: Build): void {
  solids.joint(at(ANKLE), [0, 1, 0], 46, 62);
  for (const out of [-1, 1])
    solids.hub([ANKLE[0], MID + 62 * out, ANKLE[2]], [0, out, 0], 38, burnt);
  solids.bar(at(ANKLE), [ANKLE[0], MID, 36], 40, frame, { endRadius: 54 });
}

/** The hoof's root, between the toes and the heel. */
export function buildPastern({ solids }: Build): void {
  solids.rings(
    [
      ringOf([-52, MID, 10], [84, 0, 0], [0, 78, 0], 3.4, 24),
      ringOf([-52, MID, 16], [90, 0, 0], [0, 84, 0], 3.4, 24),
      ringOf([-52, MID, 46], [84, 0, 0], [0, 80, 0], 3.2, 24),
      ringOf([-50, MID, 74], [56, 0, 0], [0, 58, 0], 2.6, 24),
    ],
    slate,
    (band) => band === 0
  );
  solids.rings(
    [
      ringOf([-52, MID, 2], [80, 0, 0], [0, 74, 0], 3.4, 24),
      ringOf([-52, MID, 12], [82, 0, 0], [0, 76, 0], 3.4, 24),
    ],
    frame
  );
}

/** The cloven front: two toes that splay, each shod in steel. */
export function buildToes({ solids, edges, heat }: Build): void {
  for (const side of [-1, 1]) {
    const toe = new Surface(
      (
        [
          [-10, 52, 48, 112],
          [44, 55, 53, 108],
          [104, 60, 54, 84],
          [158, 64, 50, 56],
          [200, 67, 43, 36],
          [214, 67, 30, 14],
        ] as const
      ).map(([x, off, half, tall]) =>
        section(
          [x, MID + off * side, 4],
          [0, half, 0],
          [0, 0, tall],
          [0, 180],
          {
            power: 2.9,
            count: 11,
          }
        )
      ),
      { from: [70, MID + 54 * side, 10] }
    );
    solids.panel(toe, rect(0, 1, 0, 1), {
      finish: frame,
      thick: 6,
      bevel: 2,
      lift: -8,
    });
    solids.panel(toe, rect(0, 0.42, 0.04, 0.96), {
      finish: red,
      thick: 12,
      bevel: 5,
      gap: 1,
      trim: true,
    });
    solids.panel(
      toe,
      [
        [0.46, 0.0],
        [1, 0.0],
        [1, 1],
        [0.46, 1],
      ],
      { finish: steel, thick: 15, bevel: 7 }
    );
    edges.on(
      toe,
      [
        [0.44, 0.06],
        [0.44, 0.5],
        [0.44, 0.94],
      ],
      5,
      { width: 6, spill: 20 }
    );
    heat.spread(toe, [0.5, 0.99, 0.06, 0.94], 16.5, (s) => s * 0.6);
    // The hoof's hard edge, and the sole's treads.
    solids.slab(
      [
        [176, 1],
        [226, 1],
        [228, 9],
        [212, 30],
        [176, 36],
      ],
      MID + 67 * side,
      80,
      steel,
      6
    );
    for (let i = 0; i < 4; i++)
      solids.slab(
        [
          [-6 + i * 48, 0],
          [30 + i * 48, 0],
          [34 + i * 48, 16],
          [-10 + i * 48, 16],
        ],
        MID + (52 + i * 6) * side,
        78 - i * 6,
        frame,
        3
      );
  }
  solids.bar([13, MID - 96, 34], [13, MID + 96, 34], 24, frame);
}

/** Two dewclaws behind. */
export function buildHeel({ solids }: Build): void {
  for (const side of [-1, 1]) {
    const claw = (x: number, z: number, half: number, tall: number): Vec3[] =>
      ringOf(
        [x, MID + (40 + (-114 - x) * 0.16) * side, z],
        [0, half, 0],
        [0, 0, tall],
        3,
        14
      );
    solids.rings(
      [claw(-98, 42, 32, 34), claw(-130, 40, 33, 34), claw(-140, 36, 28, 28)],
      slate,
      (band) => band === 1
    );
    solids.rings(
      [claw(-136, 34, 27, 28), claw(-176, 24, 22, 20), claw(-214, 10, 9, 8)],
      steel
    );
  }
  solids.bar([-114, MID - 74, 36], [-114, MID + 74, 36], 20, chrome);
  solids.bar([-150, MID, 30], [-96, MID, 36], 16, chrome);
}
