/**
 * The ram bot's trunk, on the torso bone: a hump-backed hull that rises from
 * the waist to the withers and falls away to the neck, a ridge of spines,
 * and the two big thrusters in its back. Component space; `half` builds are
 * the right side, mirrored by the caller.
 */
import type { Vec3 } from '../../../../../types/model';
import type { Build } from './build';
import { along, mix, rect, ringOf } from './kit';
import { PAINT } from './palette';
import { section, Surface } from './surface';

/** The hull's cross-sections: x, top, bottom, half width. */
const HULL = [
  [-292, 1015, 850, 128],
  [-215, 1130, 812, 196],
  [-90, 1222, 778, 244],
  [50, 1240, 774, 258],
  [180, 1188, 786, 226],
  [290, 1090, 800, 168],
  [365, 1010, 835, 118],
] as const;

/** From the spine (v 0) over the flank (v 0.5) to the belly (v 1). */
const hull = new Surface(
  HULL.map(([x, top, bottom, half]) =>
    section(
      [x, 0, (top + bottom) / 2],
      [0, half, 0],
      [0, 0, (top - bottom) / 2],
      [90, -90],
      { power: 2.7, count: 11 }
    )
  ),
  { from: [30, 0, 1000] }
);

export function buildHull({ solids, seams }: Build): void {
  const { red, slate, oxblood, frame } = PAINT;
  solids.panel(hull, rect(0, 1, 0, 1), {
    finish: frame,
    thick: 3,
    bevel: 1,
    lift: -14,
  });
  // The back: cut on the slant, so that every seam runs up to the withers.
  const armour = { thick: 18, bevel: 6, gap: 3.5, trim: true } as const;
  solids.panel(
    hull,
    [
      [0.02, 0.07],
      [0.3, 0.07],
      [0.24, 0.27],
      [0.0, 0.25],
    ],
    { ...armour, finish: slate }
  );
  solids.panel(
    hull,
    [
      [0.3, 0.07],
      [0.6, 0.07],
      [0.55, 0.27],
      [0.24, 0.27],
    ],
    { ...armour, finish: red, thick: 24 }
  );
  solids.panel(
    hull,
    [
      [0.6, 0.07],
      [0.86, 0.07],
      [0.84, 0.25],
      [0.55, 0.27],
    ],
    { ...armour, finish: slate }
  );
  solids.panel(
    hull,
    [
      [0.0, 0.27],
      [0.24, 0.29],
      [0.2, 0.52],
      [0.0, 0.5],
    ],
    { ...armour, finish: red }
  );
  solids.panel(
    hull,
    [
      [0.55, 0.29],
      [0.84, 0.27],
      [0.9, 0.5],
      [0.6, 0.53],
    ],
    { ...armour, finish: oxblood }
  );
  // The flank under the arm: vents, then ribs down to the belly.
  solids.vent(
    hull,
    [
      [0.25, 0.46],
      [0.56, 0.46],
      [0.54, 0.56],
      [0.24, 0.56],
    ],
    7,
    0
  );
  for (let i = 0; i < 5; i++) {
    const u = 0.1 + i * 0.15;
    solids.panel(
      hull,
      [
        [u, 0.58],
        [u + 0.12, 0.58],
        [u + 0.15, 0.82],
        [u + 0.05, 0.82],
      ],
      {
        finish: slate,
        thick: 13,
        bevel: 5,
        gap: 2,
      }
    );
  }
  // Light between the plates, rising from the engines to the withers.
  seams.on(
    hull,
    [
      [0.02, 0.26],
      [0.24, 0.28],
      [0.34, 0.285],
    ],
    6,
    { width: 7, spill: 34 }
  );
  seams.on(
    hull,
    [
      [0.215, 0.52],
      [0.235, 0.4],
      [0.265, 0.29],
    ],
    6,
    { width: 7, spill: 34 }
  );
  seams.on(
    hull,
    [
      [0.14, 0.57],
      [0.6, 0.57],
      [0.9, 0.54],
    ],
    5,
    { width: 6, spill: 26 }
  );
}

/** One thruster: a tall, raked nozzle with petals and guide vanes. */
export const BACK_NOZZLE = {
  mouth: [-418, 104, 958] as Vec3,
  axis: [-0.985, 0.08, -0.15] as Vec3,
  radius: 66,
};

export function buildThruster({ solids, seams }: Build): void {
  const { mouth, axis } = BACK_NOZZLE;
  const at = (back: number, half: number, tall: number): Vec3[] =>
    ringOf(
      along(mouth, axis, -back),
      // Canted: the pair leans together at the top.
      [0, half * 0.97, half * 0.26],
      [0.15 * tall, -tall * 0.2, tall * 0.97],
      4,
      24
    );
  solids.rings(
    [at(190, 54, 74), at(120, 76, 100), at(74, 80, 106), at(70, 72, 98)],
    PAINT.slate,
    (band) => band === 2
  );
  solids.rings(
    [
      at(52, 72, 97),
      at(48, 80, 106),
      at(6, 72, 97),
      at(0, 67, 91),
      at(4, 58, 82),
      at(66, 48, 70),
      at(68, 20, 30),
    ],
    PAINT.burnt,
    (band) => band === 2 || band === 3
  );
  // Petals over the lip.
  for (const [u, v] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const) {
    const ring = at(30, 76, 101);
    const i = v === 0 ? (u > 0 ? 0 : 12) : v > 0 ? 6 : 18;
    const p = ring[i];
    solids.bar(along(p, axis, -52), along(p, axis, 18), 9, PAINT.chrome, {
      sides: 8,
      endRadius: 6,
    });
  }
  seams.face(at(62, 47, 69));
  // A turbine in front of the fire.
  const fan = along(mouth, axis, -44);
  solids.turned(
    along(fan, axis, -14),
    axis,
    [
      [0, 20],
      [14, 20],
      [30, 10],
      [36, 2],
    ],
    PAINT.chrome,
    16
  );
  for (const [half, tall, back] of [
    [56, 79, 0],
    [36, 51, 2],
  ]) {
    const rim = at(44 + back, half, tall);
    for (let i = 0; i < 24; i += 2) {
      if (half > 50) solids.bar(fan, rim[i], 4, PAINT.burnt, { sides: 4 });
      else
        solids.bar(rim[i], rim[(i + 2) % 24], 3.5, PAINT.burnt, { sides: 4 });
    }
  }
  // Feed lines from the hull.
  for (let i = 0; i < 2; i++)
    solids.hose(
      [
        [-215, 176 + i * 14, 905 - i * 34],
        [-292, 190 + i * 10, 880 - i * 30],
        [-318, 165, 872 - i * 26],
        [-300, 130, 892 - i * 20],
      ],
      10,
      PAINT.frame
    );
}

/** The exhausts that stand behind each shoulder. */
export function buildStacks({ solids, seams }: Build): void {
  for (let i = 0; i < 2; i++) {
    const root: Vec3 = [-168 - i * 54, 158 - i * 14, 1120 - i * 52];
    const axis: Vec3 = [-0.76, 0.2, 0.62];
    const tip = along(root, axis, 142 - i * 16);
    solids.bar(root, mix(root, tip, 0.66), 21, PAINT.frame);
    solids.turned(
      mix(root, tip, 0.3),
      axis,
      [
        [0, 21],
        [3, 27],
        [14, 27],
        [17, 21],
      ],
      PAINT.chrome,
      18
    );
    solids.turned(
      mix(root, tip, 0.55),
      axis,
      [
        [0, 20],
        [8, 29],
        [44, 32],
        [60, 30],
        [60, 24],
        [20, 19],
        [20, 4],
      ],
      PAINT.burnt,
      18
    );
    seams.ring(along(mix(root, tip, 0.55), axis, 61), axis, 26.5, 4);
  }
}

/** The ridge: blades that grow to the withers and lean back, like a boar's
 * bristles. In the middle plane. */
export function buildSpine({ solids, seams }: Build): void {
  const places = [0.06, 0.18, 0.3, 0.42, 0.54, 0.66, 0.78];
  const tall = [44, 62, 78, 84, 76, 60, 42];
  // A saddle that the blades stand on.
  places.forEach((u, i) => {
    const seat = hull.at([u, 0], 2);
    const up = hull.normal([u, 0]);
    const ahead = hull
      .at([u + 0.03, 0])
      .sub(hull.at([u - 0.03, 0]))
      .normalize();
    const at = (forward: number, height: number): [number, number] => {
      const p = seat
        .clone()
        .addScaledVector(ahead, forward)
        .addScaledVector(up, height);
      return [p.x, p.z];
    };
    const h = tall[i];
    solids.slab(
      [at(52, -8), at(44, 18), at(-38, 24), at(-54, 14), at(-54, -8)],
      0,
      54,
      i % 2 ? PAINT.slate : PAINT.oxblood,
      9
    );
    solids.slab(
      [at(40, 14), at(12, h * 0.62), at(-44, h), at(-28, h * 0.5), at(-36, 14)],
      0,
      22,
      PAINT.steel,
      9
    );
    if (i === 0) return;
    // Light in the gap behind each.
    const gap = hull.at([u - 0.058, 0], 9);
    seams.strip(
      [
        [gap.x, -27, gap.z - 3],
        [gap.x, 0, gap.z],
        [gap.x, 27, gap.z - 3],
      ],
      up.toArray(),
      { width: 8, spill: 26 }
    );
  });
}

/** The waist, and what closes the hull at both ends. */
export function buildWaist({ solids }: Build): void {
  const { frame, slate, chrome } = PAINT;
  solids.turned(
    [0, 0, 722],
    [0, 0, 1],
    [
      [0, 110],
      [8, 128],
      [26, 128],
      [32, 112],
      [44, 112],
      [50, 146],
      [60, 156],
      [78, 156],
      [90, 120],
    ],
    slate,
    40
  );
  for (let i = 0; i < 16; i++) {
    const angle = ((i + 0.5) / 16) * Math.PI * 2;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    solids.bar([c * 116, s * 116, 746], [c * 136, s * 136, 782], 8, chrome, {
      sides: 8,
    });
  }
  const end = (x: number, half: number, z: number, tall: number): Vec3[] =>
    ringOf([x, 0, z], [0, half, 0], [0, 0, tall], 2.7, 24);
  solids.rings([end(-270, 116, 932, 72), end(-302, 104, 932, 62)], frame);
  solids.rings([end(330, 104, 920, 78), end(380, 84, 925, 66)], frame);
  // Between the thrusters: a tail plate like a keel.
  solids.slab(
    [
      [-280, 1040],
      [-345, 1010],
      [-395, 930],
      [-378, 860],
      [-310, 812],
      [-262, 830],
    ],
    0,
    40,
    PAINT.red,
    10
  );
  solids.slab(
    [
      [-330, 1010],
      [-412, 940],
      [-384, 862],
      [-352, 850],
    ],
    0,
    20,
    PAINT.steel,
    7
  );
}
