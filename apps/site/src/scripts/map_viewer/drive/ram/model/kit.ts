/**
 * The pieces the ram bot is built from: armour cut from curved surfaces,
 * flat plates, turned joints, pistons, hoses, horns, and glowing strips.
 *
 * Coordinates are the chassis model's component space (Unreal axes, cm).
 * Paired parts are written for the right side; `mirrored` makes the left.
 */
import * as THREE from 'three';
import type { Vec3 } from '../../../../../types/model';
import { hash } from './hash';
import { PAINT, type Finish } from './palette';
import { section, type Surface, type Uv } from './surface';

const v3 = ([x, y, z]: Vec3): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** The point `t` of the way from `a` to `b`. */
export const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** `p` moved by `by` along `axis`. */
export const along = (p: Vec3, axis: Vec3, by: number): Vec3 => [
  p[0] + axis[0] * by,
  p[1] + axis[1] * by,
  p[2] + axis[2] * by,
];

/** The corners of a (u, v) rectangle. */
export const rect = (u0: number, u1: number, v0: number, v1: number): Uv[] => [
  [u0, v0],
  [u1, v0],
  [u1, v1],
  [u0, v1],
];

export interface PanelOptions {
  finish: Finish;
  /** How far it rises from the surface. */
  thick?: number;
  /** Its worn chamfer. */
  bevel?: number;
  /** Held back from its corners on every side, leaving a seam. */
  gap?: number;
  /** Starts this far above the surface. */
  lift?: number;
  /** Close its underside too, where it can be seen. */
  back?: boolean;
  /** An engraved line inside the edge, and bolts. */
  trim?: boolean;
}

export interface PlateOptions {
  finish: Finish;
  thick: number;
  bevel?: number;
  /** A point the plate faces away from. */
  from: Vec3;
}

/** `outline` (counterclockwise) moved inward by `distance`. */
function inset(
  outline: readonly THREE.Vector2[],
  distance: number
): THREE.Vector2[] {
  const n = outline.length;
  return outline.map((p, i) => {
    const before = p.clone().sub(outline[(i + n - 1) % n]);
    const after = outline[(i + 1) % n].clone().sub(p);
    const a = new THREE.Vector2(-before.y, before.x).normalize();
    const b = new THREE.Vector2(-after.y, after.x).normalize();
    // The miter, held short at sharp corners.
    const scale = distance / Math.max(0.35, 1 + a.dot(b));
    return p.clone().addScaledVector(a.add(b), scale);
  });
}

interface Shade {
  color: THREE.Color;
  metalness: number;
  roughness: number;
}

/** Solid parts, as loose triangles. */
export class Solids {
  readonly positions: number[] = [];
  readonly colors: number[] = [];
  /** Metalness and roughness. */
  readonly surfaces: number[] = [];
  private pieces = 0;

  /** The finish of the next piece, a shade off its neighbours'. */
  private shade(finish: Finish): { face: Shade; edge: Shade } {
    const roll = hash(++this.pieces, 7);
    const color = new THREE.Color(finish.color).multiplyScalar(
      0.88 + 0.24 * roll
    );
    const { metalness } = finish;
    const roughness = finish.roughness + 0.1 * (hash(this.pieces, 11) - 0.5);
    const face = { color, metalness, roughness };
    if (finish.worn === undefined) return { face, edge: face };
    return {
      face,
      edge: {
        color: color.clone().lerp(new THREE.Color(finish.worn), 0.42),
        metalness: Math.min(0.85, metalness + 0.25),
        roughness: roughness - 0.08,
      },
    };
  }

  private triangle(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    { color, metalness, roughness }: Shade
  ): void {
    for (const p of [a, b, c]) {
      this.positions.push(p.x, p.y, p.z);
      this.colors.push(color.r, color.g, color.b);
      this.surfaces.push(metalness, roughness);
    }
  }

  private quad(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    shade: Shade
  ): void {
    this.triangle(a, b, c, shade);
    this.triangle(a, c, d, shade);
  }

  /** A plate that follows `surface`, between four (u, v) corners in order
   * around it: smooth on top, chamfered, with a wall down to the surface. */
  panel(surface: Surface, corners: readonly Uv[], options: PanelOptions): void {
    const { finish, thick = 14, gap = 0, lift = 0 } = options;
    const bevel = Math.min(options.bevel ?? 5, thick * 0.7);
    const uv = (s: number, t: number): Uv => {
      const [a, b, c, d] = corners;
      const at = (k: 0 | 1): number =>
        (a[k] * (1 - s) + b[k] * s) * (1 - t) + (d[k] * (1 - s) + c[k] * s) * t;
      return [at(0), at(1)];
    };
    const length = (point: (k: number) => Uv): number => {
      let sum = 0;
      for (let i = 0; i < 6; i++)
        sum += surface
          .at(point(i / 6))
          .distanceTo(surface.at(point((i + 1) / 6)));
      return sum;
    };
    /** The steps across one way: the edge, the chamfer, even cells. */
    const steps = (size: number): number[] => {
      const start = Math.min(0.3, gap / size);
      const inner = Math.min(0.42, (gap + bevel) / size);
      const cells = Math.max(2, Math.min(12, Math.round(size / 34)));
      const middle = Array.from(
        { length: cells + 1 },
        (_, i) => inner + ((1 - 2 * inner) * i) / cells
      );
      return [start, ...middle, 1 - start];
    };
    const ss = steps(length((k) => uv(k, 0.5)));
    const ts = steps(length((k) => uv(0.5, k)));
    const [m, n] = [ss.length - 1, ts.length - 1];
    const rim = (i: number, j: number): boolean =>
      i === 0 || j === 0 || i === m || j === n;
    const top = ss.map((s, i) =>
      ts.map((t, j) =>
        surface.at(uv(s, t), lift + (rim(i, j) ? thick - bevel : thick))
      )
    );
    const low = ss.map((s, i) =>
      ts.map((t, j) =>
        rim(i, j) || options.back ? surface.at(uv(s, t), lift) : null
      )
    );
    // Which way the corners run on the surface, and it in space.
    const [a, b, c] = corners;
    const turn = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const forward = turn > 0 === surface.rightHanded;
    const { face, edge } = this.shade(finish);
    const put = (
      p: THREE.Vector3,
      q: THREE.Vector3,
      r: THREE.Vector3,
      o: THREE.Vector3,
      shade: Shade
    ): void =>
      forward ? this.quad(p, q, r, o, shade) : this.quad(o, r, q, p, shade);
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < n; j++) {
        const onRim = i === 0 || j === 0 || i === m - 1 || j === n - 1;
        put(
          top[i][j],
          top[i + 1][j],
          top[i + 1][j + 1],
          top[i][j + 1],
          onRim ? edge : face
        );
        const under = [low[i][j], low[i][j + 1], low[i + 1][j + 1]] as const;
        const last = low[i + 1][j];
        if (options.back && under[0] && under[1] && under[2] && last)
          put(under[0], under[1], under[2], last, {
            ...face,
            color: face.color.clone().multiplyScalar(0.45),
          });
      }
    }
    const wall = (i: number, j: number, k: number, l: number): void => {
      const [p, q] = [low[i][j], low[k][l]];
      if (p && q) put(p, q, top[k][l], top[i][j], face);
    };
    for (let i = 0; i < m; i++) {
      wall(i, 0, i + 1, 0);
      wall(i + 1, n, i, n);
    }
    for (let j = 0; j < n; j++) {
      wall(m, j, m, j + 1);
      wall(0, j + 1, 0, j);
    }
    if (options.trim) this.trim(surface, uv, lift + thick);
  }

  /** What says that a panel was made: a line engraved inside its edge, cut
   * across one corner, and bolts. */
  private trim(
    surface: Surface,
    uv: (s: number, t: number) => Uv,
    height: number
  ): void {
    const flip = hash(this.pieces, 3) < 0.5;
    const at = (s: number, t: number): Uv => uv(flip ? 1 - s : s, t);
    this.groove(
      surface,
      [
        at(0.14, 0.5),
        at(0.14, 0.16),
        at(0.62, 0.16),
        at(0.84, 0.36),
        at(0.84, 0.84),
        at(0.5, 0.84),
      ],
      height
    );
    for (const [s, t] of [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.9, 0.9],
      [0.1, 0.9],
    ])
      this.bolt(surface, uv(s, t), height);
  }

  bolt(surface: Surface, at: Uv, height: number, radius = 4.2): void {
    this.turned(
      surface.at(at, height - 1).toArray(),
      surface.normal(at).toArray(),
      [
        [0, radius],
        [3.5, radius * 0.86],
      ],
      PAINT.chrome,
      6
    );
  }

  /** A dark line engraved along `path`, on a panel's top at `height`. */
  groove(
    surface: Surface,
    path: readonly Uv[],
    height: number,
    width = 2.6
  ): void {
    const { face } = this.shade(PAINT.frame);
    for (const [a, b] of pairs(densify(surface, path, 20))) {
      const up = surface.normal(a);
      const [p, q] = [surface.at(a, height + 1.2), surface.at(b, height + 1.2)];
      const side = q
        .clone()
        .sub(p)
        .cross(up)
        .setLength(width / 2);
      this.quad(
        p.clone().add(side),
        q.clone().add(side),
        q.clone().sub(side),
        p.clone().sub(side),
        face
      );
    }
  }

  /** A recess full of raked slats. */
  vent(
    surface: Surface,
    corners: readonly Uv[],
    slats: number,
    lift: number,
    finish: Finish = PAINT.slate
  ): void {
    const [a, b, c, d] = corners;
    const between = (p: Uv, q: Uv, t: number): Uv => [
      p[0] + (q[0] - p[0]) * t,
      p[1] + (q[1] - p[1]) * t,
    ];
    this.panel(surface, corners, {
      finish: PAINT.frame,
      thick: 2,
      bevel: 1,
      lift,
    });
    for (let i = 0; i < slats; i++) {
      const [s, e] = [(i + 0.22) / slats, (i + 0.72) / slats];
      this.panel(
        surface,
        [
          between(a, b, s),
          between(a, b, e),
          between(d, c, e),
          between(d, c, s),
        ],
        { finish, thick: 9, bevel: 3, lift }
      );
    }
  }

  /** A flat chamfered plate on a polygon; both faces are closed. */
  plate(outline: readonly Vec3[], options: PlateOptions): void {
    const { finish, thick, bevel = 5, from } = options;
    let points = outline.map(v3);
    const center = new THREE.Vector3();
    const normal = new THREE.Vector3();
    points.forEach((p, i) => {
      center.add(p);
      normal.add(p.clone().cross(points[(i + 1) % points.length]));
    });
    center.divideScalar(points.length);
    normal.normalize();
    if (normal.dot(center.clone().sub(v3(from))) < 0) {
      normal.negate();
      points = points.reverse();
    }
    const u = points[1].clone().sub(points[0]);
    u.addScaledVector(normal, -u.dot(normal)).normalize();
    const v = normal.clone().cross(u);
    const local = points.map((p) => p.clone().sub(center));
    const flat = local.map((p) => new THREE.Vector2(p.dot(u), p.dot(v)));
    const ring = (by: number, height: number): THREE.Vector3[] =>
      inset(flat, by).map((p, i) =>
        center
          .clone()
          .addScaledVector(u, p.x)
          .addScaledVector(v, p.y)
          .addScaledVector(normal, local[i].dot(normal) + height)
      );
    const rings = [
      ring(bevel, 0),
      ring(0, bevel),
      ring(0, thick - bevel),
      ring(bevel, thick),
    ];
    const { face, edge } = this.shade(finish);
    for (let r = 0; r + 1 < rings.length; r++) {
      const [low, high] = [rings[r], rings[r + 1]];
      low.forEach((p, i) => {
        const j = (i + 1) % low.length;
        this.quad(p, low[j], high[j], high[i], r === 1 ? face : edge);
      });
    }
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat, [])) {
      this.triangle(rings[3][a], rings[3][b], rings[3][c], face);
      this.triangle(rings[0][c], rings[0][b], rings[0][a], face);
    }
  }

  /** A slab standing in the X-Z plane, centered on `y`. */
  slab(
    outline: readonly (readonly [number, number])[],
    y: number,
    thick: number,
    finish: Finish,
    bevel = 5
  ): void {
    const low = y - thick / 2;
    this.plate(
      outline.map(([x, z]): Vec3 => [x, low, z]),
      { finish, thick, bevel, from: [outline[0][0], low - 1, outline[0][1]] }
    );
  }

  /** A skin over closed rings of points, its ends capped. `worn` rings are
   * edges: the band after them is bare. */
  rings(
    rings: readonly (readonly Vec3[])[],
    finish: Finish,
    worn: (band: number) => boolean = () => false
  ): void {
    const points = rings.map((ring) => ring.map(v3));
    const middle = (ring: readonly THREE.Vector3[]): THREE.Vector3 =>
      ring
        .reduce((sum, p) => sum.add(p), new THREE.Vector3())
        .divideScalar(ring.length);
    const [first, last] = [
      middle(points[0]),
      middle(points[points.length - 1]),
    ];
    // Rings may run either way around the axis.
    const axis = middle(points[1]).sub(first);
    if (axis.lengthSq() < 1e-6) axis.copy(last).sub(first);
    const spin = points[0][0]
      .clone()
      .sub(first)
      .cross(points[0][1].clone().sub(first));
    const ccw = spin.dot(axis) > 0;
    const { face, edge } = this.shade(finish);
    for (let r = 0; r + 1 < points.length; r++) {
      const shade = worn(r) ? edge : face;
      points[r].forEach((p, i) => {
        const j = (i + 1) % points[r].length;
        const [q, s, t] = [points[r][j], points[r + 1][j], points[r + 1][i]];
        if (ccw) this.quad(p, q, s, t, shade);
        else this.quad(t, s, q, p, shade);
      });
    }
    for (const [ring, center, start] of [
      [points[0], first, true],
      [points[points.length - 1], last, false],
    ] as const) {
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length];
        if (ccw === start) this.triangle(center, q, p, face);
        else this.triangle(center, p, q, face);
      });
    }
  }

  /** A round bar from `a` to `b`, tapering to `endRadius`, its ends
   * chamfered. */
  bar(
    a: Vec3,
    b: Vec3,
    radius: number,
    finish: Finish,
    { endRadius = radius, sides = 14 } = {}
  ): void {
    const axis = v3(b).sub(v3(a));
    const length = axis.length();
    this.turned(
      a,
      axis.toArray(),
      [
        [0, radius * 0.86],
        [Math.min(radius * 0.14, length * 0.2), radius],
        [length - Math.min(endRadius * 0.14, length * 0.2), endRadius],
        [length, endRadius * 0.86],
      ],
      finish,
      sides
    );
  }

  /** A turned part along `axis` from `origin`: `[distance, radius]` pairs,
   * the outside from the back to the front, then (for a cup) down inside. */
  turned(
    origin: Vec3,
    axis: Vec3,
    profile: readonly (readonly [number, number])[],
    finish: Finish,
    sides = 24
  ): void {
    const w = v3(axis).normalize();
    const u = (
      Math.abs(w.z) < 0.9
        ? new THREE.Vector3(0, 0, 1)
        : new THREE.Vector3(1, 0, 0)
    )
      .cross(w)
      .normalize();
    const v = w.clone().cross(u);
    const ring = ([at, radius]: readonly [number, number]): Vec3[] =>
      Array.from({ length: sides }, (_, i) => {
        const angle = (i / sides) * Math.PI * 2;
        return v3(origin)
          .addScaledVector(w, at)
          .addScaledVector(u, Math.cos(angle) * radius)
          .addScaledVector(v, Math.sin(angle) * radius)
          .toArray();
      });
    this.rings(profile.map(ring), finish);
  }

  /** A joint: a stepped drum along `axis`, centered on `center`. */
  joint(center: Vec3, axis: Vec3, radius: number, half: number): void {
    const start = along(center, axis, -half);
    this.turned(
      start,
      axis,
      [
        [0, radius * 0.5],
        [0, radius * 0.9],
        [half * 0.12, radius],
        [half * 0.5, radius],
        [half * 0.56, radius * 0.84],
        [half * 1.44, radius * 0.84],
        [half * 1.5, radius],
        [half * 1.88, radius],
        [half * 2, radius * 0.9],
        [half * 2, radius * 0.5],
      ],
      PAINT.frame
    );
  }

  /** The cap on a joint's end, facing along `axis`: a bolted ring around a
   * sunk hub. */
  hub(center: Vec3, axis: Vec3, radius: number, finish: Finish): void {
    this.turned(
      center,
      axis,
      [
        [-8, radius * 0.94],
        [4, radius],
        [12, radius * 0.95],
        [14, radius * 0.72],
        [5, radius * 0.66],
        [5, radius * 0.42],
        [13, radius * 0.36],
        [15, radius * 0.2],
      ],
      finish,
      28
    );
    const w = v3(axis).normalize();
    const u = new THREE.Vector3(1, 0, 0);
    u.addScaledVector(w, -u.dot(w)).normalize();
    const v = w.clone().cross(u);
    for (let i = 0; i < 8; i++) {
      const angle = ((i + 0.5) / 8) * Math.PI * 2;
      const seat = v3(center)
        .addScaledVector(u, Math.cos(angle) * radius * 0.84)
        .addScaledVector(v, Math.sin(angle) * radius * 0.84);
      this.bar(
        seat.clone().addScaledVector(w, 10).toArray(),
        seat.clone().addScaledVector(w, 16.5).toArray(),
        radius * 0.06 + 1,
        PAINT.chrome,
        { sides: 6 }
      );
    }
  }

  /** A hydraulic piston: a sleeve with collars, a bright rod, and an eye at
   * each end. */
  piston(a: Vec3, b: Vec3, radius: number, finish: Finish = PAINT.slate): void {
    const axis = v3(b).sub(v3(a));
    const length = axis.length();
    const sleeve = length * 0.56;
    this.turned(
      a,
      axis.toArray(),
      [
        [0, radius * 0.7],
        [2, radius],
        [radius, radius],
        [radius * 1.1, radius * 0.9],
        [sleeve - radius, radius * 0.9],
        [sleeve - radius * 0.9, radius * 1.15],
        [sleeve - 2, radius * 1.15],
        [sleeve, radius],
      ],
      finish,
      16
    );
    this.bar(mix(a, b, 0.5), b, radius * 0.55, PAINT.chrome);
    for (const end of [a, b])
      this.bar(
        [end[0], end[1] - radius * 1.05, end[2]],
        [end[0], end[1] + radius * 1.05, end[2]],
        radius * 1.05,
        PAINT.frame
      );
  }

  /** A hose through `points`, in ribbed sections. */
  hose(points: readonly Vec3[], radius: number, finish: Finish): void {
    const curve = new THREE.CatmullRomCurve3(points.map(v3));
    const count = Math.max(8, Math.round(curve.getLength() / (radius * 1.1)));
    const frames = curve.computeFrenetFrames(count);
    const rings: Vec3[][] = [];
    for (let i = 0; i <= count; i++) {
      const p = curve.getPointAt(i / count);
      const r = radius * (i % 2 ? 1 : 0.84);
      rings.push(
        Array.from({ length: 9 }, (_, k) => {
          const angle = (k / 9) * Math.PI * 2;
          return p
            .clone()
            .addScaledVector(frames.normals[i], Math.cos(angle) * r)
            .addScaledVector(frames.binormals[i], Math.sin(angle) * r)
            .toArray();
        })
      );
    }
    this.rings(rings, finish);
  }
}

/** Neighbours in a list. */
function pairs<T>(list: readonly T[]): [T, T][] {
  return list.slice(1).map((item, i) => [list[i], item]);
}

/** `path` with points added so that it follows the surface. */
function densify(surface: Surface, path: readonly Uv[], step: number): Uv[] {
  const out: Uv[] = [path[0]];
  for (const [a, b] of pairs(path)) {
    const size = surface.at(a).distanceTo(surface.at(b));
    const count = Math.max(1, Math.round(size / step));
    for (let i = 1; i <= count; i++) {
      const t = i / count;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/** Flat light, as loose triangles with a brightness at each corner. */
export class Lights {
  readonly positions: number[] = [];
  readonly levels: number[] = [];

  /** A patch on a convex polygon, `levels` being the corners' brightness. */
  patch(
    points: readonly (Vec3 | THREE.Vector3)[],
    levels: readonly number[]
  ): void {
    for (let i = 1; i + 1 < points.length; i++) {
      for (const k of [0, i, i + 1]) {
        const p = points[k];
        this.positions.push(...(p instanceof THREE.Vector3 ? p.toArray() : p));
        this.levels.push(levels[k]);
      }
    }
  }

  /** Heat over part of a surface, `level` by place across it (0 to 1 each
   * way), `lift` cm up. */
  spread(
    surface: Surface,
    [u0, u1, v0, v1]: readonly [number, number, number, number],
    lift: number,
    level: (s: number, t: number) => number
  ): void {
    const n = 12;
    const at = (i: number, j: number): [THREE.Vector3, number] => [
      surface.at([u0 + ((u1 - u0) * i) / n, v0 + ((v1 - v0) * j) / n], lift),
      level(i / n, j / n),
    ];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const corners = [
          at(i, j),
          at(i + 1, j),
          at(i + 1, j + 1),
          at(i, j + 1),
        ];
        this.patch(
          corners.map(([p]) => p),
          corners.map(([, l]) => l)
        );
      }
    }
  }
}

/** Light spilling from a strip's edge: `[distance, brightness]`, bent so that
 * it has no visible end. */
const FALLOFF: readonly (readonly [number, number])[] = [
  [-0.2, 1],
  [0.15, 0.45],
  [0.4, 0.14],
  [0.7, 0.035],
  [1, 0],
];

interface StripOptions {
  width: number;
  /** How far its light reaches over the armour. */
  spill?: number;
}

/** Glowing strips: a hard core, and the light it spills to either side. */
export class Strips {
  readonly core = new Lights();
  readonly halo = new Lights();

  /** A strip through points, each with the normal of what it lies on. */
  private run(
    points: readonly THREE.Vector3[],
    normals: readonly THREE.Vector3[],
    { width, spill = width * 4 }: StripOptions
  ): void {
    const sides = pairs(points).map(([a, b], i) =>
      b.clone().sub(a).cross(normals[i]).normalize()
    );
    // At a bend both pieces share a mitered edge, so the light is unbroken.
    const miters = points.map((_, i) => {
      const before = sides[Math.max(0, i - 1)];
      const after = sides[Math.min(sides.length - 1, i)];
      const scale = 1 / Math.max(0.4, 1 + before.dot(after));
      return before.clone().add(after).multiplyScalar(scale);
    });
    const at = (i: number, out: number, lift: number): THREE.Vector3 =>
      points[i]
        .clone()
        .addScaledVector(miters[i], out)
        .addScaledVector(normals[i], lift);
    const h = width / 2;
    for (let a = 0; a + 1 < points.length; a++) {
      const b = a + 1;
      // Tapered to a point at each end.
      const ends = (i: number): number =>
        i === 0 || i === points.length - 1 ? 0.35 : 1;
      this.core.patch(
        [
          at(a, -h * ends(a), 0.5),
          at(b, -h * ends(b), 0.5),
          at(b, h * ends(b), 0.5),
          at(a, h * ends(a), 0.5),
        ],
        [1, 1, 1, 1]
      );
      for (const s of [-1, 1]) {
        for (const [[near, bright], [far, dim]] of pairs(FALLOFF)) {
          this.halo.patch(
            [
              at(a, s * (h + spill * near), 2),
              at(b, s * (h + spill * near), 2),
              at(b, s * (h + spill * far), 2),
              at(a, s * (h + spill * far), 2),
            ],
            [bright * ends(a), bright * ends(b), dim * ends(b), dim * ends(a)]
          );
        }
      }
    }
  }

  /** A strip along `path` on a surface, `lift` cm up. */
  on(
    surface: Surface,
    path: readonly Uv[],
    lift: number,
    options: StripOptions
  ): void {
    const places = densify(surface, path, 24);
    this.run(
      places.map((p) => surface.at(p, lift)),
      places.map((p) => surface.normal(p)),
      options
    );
  }

  /** A strip through points in space that lies facing `normal`. */
  strip(path: readonly Vec3[], normal: Vec3, options: StripOptions): void {
    const up = v3(normal).normalize();
    this.run(
      path.map(v3),
      path.map(() => up),
      options
    );
  }

  /** A ring around `axis`. */
  ring(center: Vec3, axis: Vec3, radius: number, width: number): void {
    const w = v3(axis).normalize();
    const u = new THREE.Vector3(1, 0, 0);
    if (Math.abs(w.x) > 0.9) u.set(0, 0, 1);
    u.addScaledVector(w, -u.dot(w)).normalize();
    const v = w.clone().cross(u);
    const path = Array.from({ length: 29 }, (_, i): Vec3 => {
      const angle = (i / 28) * Math.PI * 2;
      return v3(center)
        .addScaledVector(u, Math.cos(angle) * radius)
        .addScaledVector(v, Math.sin(angle) * radius)
        .toArray();
    });
    this.strip(path, axis, { width, spill: width * 2.2 });
  }

  /** A glowing face, as deep in a nozzle. */
  face(outline: readonly Vec3[]): void {
    this.core.patch(
      outline,
      outline.map(() => 1)
    );
  }
}

/** A closed rounded-rectangle ring, for Solids.rings. */
export const ringOf = (
  center: Vec3,
  a: Vec3,
  b: Vec3,
  power = 3,
  count = 20
): Vec3[] => section(center, a, b, [0, 360 - 360 / count], { power, count });
