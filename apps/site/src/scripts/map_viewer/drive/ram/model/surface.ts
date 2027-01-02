/**
 * Curved surfaces that the armour is cut from: a grid of control points,
 * interpolated smoothly, with a height above it. Plates, seams and heat all
 * name their places by (u, v) on the surface they lie on, so they follow
 * its shape.
 */
import * as THREE from 'three';
import type { Vec3 } from '../../../../../types/model';

/** A place on a surface, both 0 to 1. */
export type Uv = readonly [number, number];

const catmull = (
  a: number,
  b: number,
  c: number,
  d: number,
  t: number
): number =>
  b +
  0.5 *
    t *
    (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));

export interface SurfaceOptions {
  /** A point the surface faces away from. */
  from: Vec3;
  /** Straight between the control rows, for a creased, faceted shape. */
  facetU?: boolean;
  facetV?: boolean;
}

export class Surface {
  private readonly sign: number;

  /** `rows[u][v]`: the control points. */
  constructor(
    private readonly rows: readonly (readonly Vec3[])[],
    private readonly options: SurfaceOptions
  ) {
    this.sign = 1;
    const outward = this.at([0.5, 0.5]).sub(new THREE.Vector3(...options.from));
    if (this.normal([0.5, 0.5]).dot(outward) < 0) this.sign = -1;
  }

  /** The point `lift` cm above (u, v). */
  at([u, v]: Uv, lift = 0): THREE.Vector3 {
    const { facetU = false, facetV = false } = this.options;
    const { rows } = this;
    const pick = (t: number, count: number): [number, number] => {
      const x = Math.min(Math.max(t, 0), 1) * (count - 1);
      const i = Math.min(Math.floor(x), count - 2);
      return [i, x - i];
    };
    const blend = (
      get: (i: number) => number,
      count: number,
      t: number,
      facet: boolean
    ): number => {
      const [i, k] = pick(t, count);
      const [b, c] = [get(i), get(i + 1)];
      if (facet) return b + (c - b) * k;
      // Past the ends the surface runs on straight.
      const a = i > 0 ? get(i - 1) : 2 * b - c;
      const d = i + 2 < count ? get(i + 2) : 2 * c - b;
      return catmull(a, b, c, d, k);
    };
    const axis = (n: number): number =>
      blend(
        (i) => blend((j) => rows[i][j][n], rows[i].length, v, facetV),
        rows.length,
        u,
        facetU
      );
    const point = new THREE.Vector3(axis(0), axis(1), axis(2));
    return lift === 0
      ? point
      : point.addScaledVector(this.normal([u, v]), lift);
  }

  /** The unit normal at (u, v), facing away from `from`. */
  normal([u, v]: Uv): THREE.Vector3 {
    const h = 0.012;
    const du = this.at([Math.min(1, u + h), v]).sub(
      this.at([Math.max(0, u - h), v])
    );
    const dv = this.at([u, Math.min(1, v + h)]).sub(
      this.at([u, Math.max(0, v - h)])
    );
    return du.cross(dv).normalize().multiplyScalar(this.sign);
  }

  /** Whether (u, v) turns the same way as the normal. */
  get rightHanded(): boolean {
    return this.sign > 0;
  }
}

/** Part of a rounded rectangle (a superellipse) as control points: half-axes
 * `a` and `b` from `center`, corners squarer with a higher `power`, from
 * angle `start` to `end` in degrees. */
export function section(
  center: Vec3,
  a: Vec3,
  b: Vec3,
  [start, end]: readonly [number, number],
  { power = 2.8, count = 9 } = {}
): Vec3[] {
  const bend = (x: number): number => Math.sign(x) * Math.abs(x) ** (2 / power);
  return Array.from({ length: count }, (_, i) => {
    const angle = ((start + ((end - start) * i) / (count - 1)) * Math.PI) / 180;
    const [c, s] = [bend(Math.cos(angle)), bend(Math.sin(angle))];
    return [0, 1, 2].map((k) => center[k] + a[k] * c + b[k] * s) as Vec3;
  });
}
