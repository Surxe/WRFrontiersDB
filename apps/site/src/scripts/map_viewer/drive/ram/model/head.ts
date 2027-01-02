/**
 * The head: lowered, so that its forehead is the battering ram. A slab of
 * steel between two curled horns, slit eyes under it, a blunt muzzle. On the
 * torso bone, in component space; right halves are mirrored by the caller.
 */
import type { Vec3 } from '../../../../../types/model';
import type { Build } from './build';
import { rect } from './kit';
import { PAINT } from './palette';
import { section, Surface, type Uv } from './surface';

/** Between the horns' roots. The face runs down and forward from it. */
const CROWN: Vec3 = [418, 0, 1062];
const DOWN: Vec3 = [0.6, 0, -0.8];
const OUT: Vec3 = [0.8, 0, 0.6];

/** A point `down` the face, `side` from its middle, `out` from it. */
const face = (down: number, side: number, out: number): Vec3 => [
  CROWN[0] + DOWN[0] * down + OUT[0] * out,
  side,
  CROWN[2] + DOWN[2] * down + OUT[2] * out,
];

/** The skull across: u from crown to nose, v from the left cheek (0) over
 * the forehead (0.5) to the right (1). */
const skull = new Surface(
  (
    [
      [-66, 100, 14],
      [-24, 128, 46],
      [44, 132, 70],
      [104, 108, 66],
      [160, 80, 60],
      [206, 64, 46],
    ] as const
  ).map(([down, half, out]) =>
    section(
      face(down, 0, out - 78),
      [0, -half, 0],
      [OUT[0] * 78, 0, OUT[2] * 78],
      [-28, 208],
      { power: 3.6, count: 13 }
    )
  ),
  { from: face(60, 0, -60) }
);

export function buildSkull({ solids, edges, seams, heat }: Build): void {
  const { steel, red, slate, frame, burnt } = PAINT;
  solids.panel(skull, rect(0, 1, 0, 1), {
    finish: frame,
    thick: 3,
    bevel: 1,
    lift: -12,
  });
  // The ram: two courses of steel, notched in the middle.
  const boss = (
    u0: number,
    u1: number,
    top: number,
    bottom: number
  ): readonly Uv[] => [
    [u0, 0.5 - top],
    [u1, 0.5 - bottom],
    [u1, 0.5 + bottom],
    [u0, 0.5 + top],
  ];
  solids.panel(skull, boss(0.0, 0.58, 0.3, 0.19), {
    finish: burnt,
    thick: 16,
    bevel: 6,
  });
  for (const side of [-1, 1]) {
    // Split down the middle, the halves raked like a brow.
    const v = (off: number): number => 0.5 + off * side;
    solids.panel(
      skull,
      [
        [0.03, v(0.012)],
        [0.4, v(0.012)],
        [0.3, v(0.225)],
        [0.05, v(0.27)],
      ],
      { finish: steel, thick: 42, bevel: 14 }
    );
    solids.panel(
      skull,
      [
        [0.44, v(0.01)],
        [0.64, v(0.01)],
        [0.5, v(0.17)],
        [0.335, v(0.215)],
      ],
      { finish: steel, thick: 31, bevel: 11 }
    );
    for (const [at, off] of [
      [0.1, 0.23],
      [0.26, 0.19],
      [0.1, 0.06],
    ])
      solids.bolt(skull, [at, v(off)], 42, 6);
    // The muzzle's side, with its slots.
    solids.vent(
      skull,
      [
        [0.72, v(0.075)],
        [0.93, v(0.07)],
        [0.93, v(0.145)],
        [0.68, v(0.15)],
      ],
      4,
      -4,
      burnt
    );
  }
  // The ridge down the nose.
  solids.panel(skull, boss(0.665, 0.99, 0.045, 0.06), {
    finish: steel,
    thick: 24,
    bevel: 9,
  });
  edges.on(
    skull,
    [
      [0.318, 0.27],
      [0.42, 0.5],
      [0.318, 0.73],
    ],
    17,
    { width: 9, spill: 22 }
  );
  heat.spread(skull, [0.06, 0.37, 0.3, 0.7], 43.5, (s, t) =>
    Math.max(0, 1 - Math.hypot((s - 0.6) * 1.2, t - 0.5) * 2)
  );
  for (const side of [-1, 1]) {
    const v = (off: number): number => 0.5 + off * side;
    // Cheeks, brow, and the slit between.
    solids.panel(
      skull,
      [
        [0.02, v(0.32)],
        [0.42, v(0.27)],
        [0.4, v(0.38)],
        [0.06, v(0.47)],
      ],
      { finish: red, thick: 17, bevel: 6, trim: true }
    );
    solids.panel(
      skull,
      [
        [0.66, v(0.19)],
        [0.97, v(0.16)],
        [0.94, v(0.42)],
        [0.5, v(0.47)],
      ],
      { finish: red, thick: 17, bevel: 5 }
    );
    seams.on(
      skull,
      [
        [0.44, v(0.335)],
        [0.535, v(0.25)],
        [0.655, v(0.165)],
      ],
      3,
      { width: 15, spill: 22 }
    );
  }
  // Nose: a steel wedge, with the jaw tucked under it.
  solids.plate(
    [
      face(204, -60, 36),
      face(204, 60, 36),
      face(204, 40, -40),
      face(204, -40, -40),
    ],
    { finish: steel, thick: 24, bevel: 11, from: face(100, 0, 0) }
  );
  solids.plate(
    [
      face(120, -62, -52),
      face(120, 62, -52),
      face(214, 40, -46),
      face(214, -40, -46),
    ],
    { finish: slate, thick: 26, bevel: 9, from: face(150, 0, 40) }
  );
  // The neck: ribbed, between the skull and the hull.
  solids.hose(
    [
      [300, 0, 990],
      [372, 0, 1000],
      [430, 0, 985],
    ],
    84,
    frame
  );
  for (const side of [-1, 1])
    solids.piston([318, 96 * side, 1060], [432, 78 * side, 1078], 13);
}

/** The right horn: a ram's, curling up, back, down and forward again. */
const HORN = { x: 268, z: 1086, rings: 26 } as const;

function hornPlace(t: number): { at: Vec3; radius: number } {
  const angle = ((28 + 372 * t) * Math.PI) / 180;
  const reach = 158 - 30 * t - 62 * t ** 2.4;
  return {
    at: [
      HORN.x + Math.cos(angle) * reach * 0.98,
      92 + 300 * t ** 0.85 + 52 * t ** 3,
      HORN.z + Math.sin(angle) * reach,
    ],
    radius: 66 * (1 - t ** 1.25) ** 0.85 + 6,
  };
}

export function buildHorn({ solids, edges }: Build): void {
  const { rings } = HORN;
  /** The horn's outline at `t`, `scale` of its size there: round inside the
   * curl, keeled outside. */
  const ring = (t: number, scale: number): Vec3[] => {
    const { at, radius } = hornPlace(t);
    const a = hornPlace(Math.max(0, t - 0.01)).at;
    const b = hornPlace(Math.min(1, t + 0.01)).at;
    const axis = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const size = Math.hypot(...axis);
    const w = axis.map((k) => k / size);
    // Out of the curl: away from its middle.
    const o = [at[0] - HORN.x, 0, at[2] - HORN.z];
    const d = o[0] * w[0] + o[2] * w[2];
    const e = o.map((k, i) => k - d * w[i]);
    const l = Math.hypot(...e);
    const u = e.map((k) => k / l);
    const v = [
      w[1] * u[2] - w[2] * u[1],
      w[2] * u[0] - w[0] * u[2],
      w[0] * u[1] - w[1] * u[0],
    ];
    return Array.from({ length: 16 }, (_, k): Vec3 => {
      const angle = (k / 16) * Math.PI * 2;
      const keel = 1 + 0.2 * Math.max(0, Math.cos(angle)) ** 6;
      const r = radius * scale;
      const [c, s] = [Math.cos(angle) * r * keel, Math.sin(angle) * r * 0.86];
      return [0, 1, 2].map((n) => at[n] + u[n] * c + v[n] * s) as Vec3;
    });
  };
  // The root, grown out of the skull.
  const { at: root, radius: thick } = hornPlace(0);
  solids.turned(
    [root[0] - 14, root[1] - 8, root[2] - 92],
    [6, 10, 92],
    [
      [0, thick * 0.8],
      [24, thick * 0.96],
      [44, thick * 1.0],
      [50, thick * 0.9],
      [74, thick * 0.96],
      [82, thick * 0.9],
      [118, thick * 0.9],
      [136, thick * 0.66],
    ],
    PAINT.burnt,
    20
  );
  // Growth rings: each flares over the start of the next.
  for (let i = 0; i < rings; i++) {
    const at = (k: number): number => (i + k) / rings;
    const last = i === rings - 1;
    solids.rings(
      last
        ? [ring(at(0), 0.86), ring(at(0.5), 0.9), ring(1, 0.5)]
        : [
            ring(at(0), 0.84),
            ring(at(0.45), 0.93),
            ring(at(0.82), 1.03),
            ring(at(0.94), 1.0),
            ring(at(1.0), 0.84),
          ],
      i % 6 === 5 ? PAINT.burnt : PAINT.steel,
      (band) => band === 2
    );
    // Every third groove is lit, hotter toward the root.
    if (i % 3 === 2 && !last) {
      const inner = ring(at(1.0), 0.95);
      const outer = ring(at(1.08), 0.95);
      inner.forEach((p, k) => {
        const n = (k + 1) % inner.length;
        edges.core.patch([p, inner[n], outer[n], outer[k]], [1, 1, 1, 1]);
      });
      for (const [from, to] of [
        [1.0, 0.72],
        [1.08, 1.5],
      ]) {
        const near = ring(at(from), 1.06);
        const far = ring(at(to), 1.06);
        near.forEach((p, k) => {
          const n = (k + 1) % near.length;
          edges.halo.patch([p, near[n], far[n], far[k]], [0.5, 0.5, 0, 0]);
        });
      }
    }
  }
}
