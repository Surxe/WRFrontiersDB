/**
 * The pieces the ram bot is built from: chamfered plates, struts, pipes and
 * glowing strips, gathered into one merged geometry per material.
 *
 * Coordinates are plain numbers in the group's own (Unreal) space. Points
 * are listed in either winding: a plate faces away from the builder's
 * `inside` point.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Vec3 } from '../../../../../types/model';
import { hash } from './hash';
import { PAINT } from './palette';

const v3 = ([x, y, z]: Vec3): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** The point `t` of the way from `a` to `b`. */
export const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Run `build` for the right side (1), then the left (-1). */
export function bothSides(build: (side: 1 | -1) => void): void {
  build(1);
  build(-1);
}

export interface PlateOptions {
  color: number;
  /** How far the plate rises from its points. */
  thick: number;
  /** Chamfer around the raised face. */
  bevel?: number;
  /** Held back from the outline on every side, leaving a seam. */
  gap?: number;
  /** Add bolts and a second skin or slots. */
  detail?: boolean;
  /** Faces away from this point instead of the builder's `inside`. */
  from?: Vec3;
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

/** A plane fitted to `points`, facing away from `from`. */
function planeOf(
  points: readonly THREE.Vector3[],
  from: THREE.Vector3
): { center: THREE.Vector3; normal: THREE.Vector3; flipped: boolean } {
  const center = new THREE.Vector3();
  const normal = new THREE.Vector3();
  points.forEach((p, i) => {
    center.add(p);
    normal.add(p.clone().cross(points[(i + 1) % points.length]));
  });
  center.divideScalar(points.length);
  normal.normalize();
  const flipped = normal.dot(center.clone().sub(from)) < 0;
  return { center, normal: flipped ? normal.negate() : normal, flipped };
}

/** Solid, painted parts. */
export class Solids {
  private readonly parts: THREE.BufferGeometry[] = [];

  constructor(private readonly inside: Vec3) {}

  /** A chamfered plate on a polygon of (roughly coplanar) points. Returns
   * the corners of its raised face. */
  plate(outline: readonly Vec3[], options: PlateOptions): Vec3[] {
    const { color, thick, bevel = 6, gap = 0, from } = options;
    let points = outline.map(v3);
    const { center, normal, flipped } = planeOf(
      points,
      v3(from ?? this.inside)
    );
    if (flipped) points = points.reverse();
    const u = points[1].clone().sub(points[0]);
    u.addScaledVector(normal, -u.dot(normal)).normalize();
    const v = normal.clone().cross(u);
    const local = points.map((p) => p.clone().sub(center));
    const flat = local.map((p) => new THREE.Vector2(p.dot(u), p.dot(v)));
    // What a bent outline has out of the plane, kept by every ring.
    const lift = local.map((p) => p.dot(normal));
    const ring = (by: number, height: number): THREE.Vector3[] =>
      inset(flat, by).map((p, i) =>
        center
          .clone()
          .addScaledVector(u, p.x)
          .addScaledVector(v, p.y)
          .addScaledVector(normal, lift[i] + height)
      );
    const rings = [
      ring(gap + bevel / 2, 0),
      ring(gap, bevel / 2),
      ring(gap, thick - bevel),
      ring(gap + bevel, thick),
    ];
    const triangles: THREE.Vector3[] = [];
    for (let r = 0; r + 1 < rings.length; r++) {
      const [low, high] = [rings[r], rings[r + 1]];
      low.forEach((a, i) => {
        const j = (i + 1) % low.length;
        triangles.push(a, low[j], high[j], a, high[j], high[i]);
      });
    }
    const top = rings[rings.length - 1];
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat, [])) {
      triangles.push(top[a], top[b], top[c]);
      triangles.push(rings[0][c], rings[0][b], rings[0][a]);
    }
    this.add(new THREE.BufferGeometry().setFromPoints(triangles), color);
    const face = top.map((p): Vec3 => p.toArray());
    if (options.detail) this.detail(face, normal.toArray(), color);
    return face;
  }

  /** What breaks up a big face: bolts in the corners, and a second skin or
   * a row of slots. */
  private detail(face: readonly Vec3[], normal: Vec3, color: number): void {
    const middle = new THREE.Vector3();
    for (const p of face) middle.add(v3(p));
    const center: Vec3 = middle.divideScalar(face.length).toArray();
    const from: Vec3 = [
      center[0] - normal[0] * 50,
      center[1] - normal[1] * 50,
      center[2] - normal[2] * 50,
    ];
    const lift = (p: Vec3, by: number): Vec3 => [
      p[0] + normal[0] * by,
      p[1] + normal[1] * by,
      p[2] + normal[2] * by,
    ];
    for (const p of face) {
      const seat = mix(p, center, 0.16);
      this.bar(lift(seat, -3), lift(seat, 5), 6.5, PAINT.metal, { sides: 6 });
    }
    if (face.length !== 4) return;
    const at = (u: number, v: number): Vec3 =>
      mix(mix(face[0], face[1], u), mix(face[3], face[2], u), v);
    const style = hash(this.parts.length, 3);
    const patch = (u0: number, u1: number, v0: number, v1: number): Vec3[] => [
      at(u0, v0),
      at(u1, v0),
      at(u1, v1),
      at(u0, v1),
    ];
    if (style < 0.55) {
      // A second skin with one corner cut.
      this.plate(
        [
          at(0.3, 0.2),
          at(0.8, 0.2),
          at(0.8, 0.62),
          at(0.64, 0.8),
          at(0.3, 0.8),
        ],
        { color, thick: 9, bevel: 5, from }
      );
    } else {
      for (let i = 0; i < 3; i++) {
        this.plate(patch(0.3, 0.7, 0.27 + i * 0.17, 0.36 + i * 0.17), {
          color: PAINT.frame,
          thick: 4,
          bevel: 2,
          from,
        });
      }
    }
  }

  /** A hull skin: plates between neighbouring cross-sections, each a list of
   * points from the top down. */
  skin(
    sections: readonly (readonly Vec3[])[],
    options: (section: number, row: number) => PlateOptions | null
  ): void {
    for (let s = 0; s + 1 < sections.length; s++) {
      for (let r = 0; r + 1 < sections[s].length; r++) {
        const plate = options(s, r);
        if (!plate) continue;
        this.plate(
          [
            sections[s][r],
            sections[s + 1][r],
            sections[s + 1][r + 1],
            sections[s][r + 1],
          ],
          plate
        );
      }
    }
  }

  /** A box with chamfered edges, its size along X, Y and Z. */
  box(center: Vec3, [sx, sy, sz]: Vec3, color: number, bevel = 6): void {
    const [x, y, z] = center;
    const low = z - sz / 2;
    this.plate(
      [
        [x - sx / 2, y - sy / 2, low],
        [x + sx / 2, y - sy / 2, low],
        [x + sx / 2, y + sy / 2, low],
        [x - sx / 2, y + sy / 2, low],
      ],
      { color, thick: sz, bevel, from: [x, y, low - 1] }
    );
  }

  /** A round bar from `a` to `b`, tapering to `endRadius`. */
  bar(
    a: Vec3,
    b: Vec3,
    radius: number,
    color: number,
    { endRadius = radius, sides = 10 } = {}
  ): void {
    const [start, end] = [v3(a), v3(b)];
    const axis = end.clone().sub(start);
    const geometry = new THREE.CylinderGeometry(
      endRadius,
      radius,
      axis.length(),
      sides
    );
    geometry.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        axis.normalize()
      )
    );
    geometry.translate(...start.add(end).multiplyScalar(0.5).toArray());
    this.add(geometry, color);
  }

  /** A hydraulic piston: a fat sleeve, a bright rod, and a knuckle at each
   * end. */
  piston(a: Vec3, b: Vec3, radius: number, sleeve: number, rod: number): void {
    this.bar(a, mix(a, b, 0.58), radius, sleeve);
    this.bar(mix(a, b, 0.54), mix(a, b, 0.6), radius * 1.18, rod);
    this.bar(mix(a, b, 0.55), b, radius * 0.6, rod);
    for (const end of [a, b]) {
      const ball = new THREE.IcosahedronGeometry(radius * 1.25, 1);
      ball.translate(...end);
      this.add(ball, sleeve);
    }
  }

  /** A turned part along `axis` from `origin`: `[distance, radius]` pairs,
   * outside first, then back down the inside. */
  turned(
    origin: Vec3,
    axis: Vec3,
    profile: readonly (readonly [number, number])[],
    color: number,
    sides = 18
  ): void {
    // Lathes turn about Y, and face outward for a profile running up it.
    const geometry = new THREE.LatheGeometry(
      profile.map(([along, radius]) => new THREE.Vector2(radius, along)),
      sides
    );
    geometry.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        v3(axis).normalize()
      )
    );
    geometry.translate(...origin);
    this.add(geometry, color);
  }

  /** A hose through `points`. */
  hose(points: readonly Vec3[], radius: number, color: number): void {
    const curve = new THREE.CatmullRomCurve3(points.map(v3));
    this.add(
      new THREE.TubeGeometry(curve, points.length * 5, radius, 7),
      color
    );
  }

  private add(source: THREE.BufferGeometry, color: number): void {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    geometry.deleteAttribute('uv');
    geometry.deleteAttribute('normal');
    // A slight shade per piece, so that neighbouring plates separate.
    const shade = 0.9 + 0.2 * hash(this.parts.length, 7);
    const paint = new THREE.Color(color).multiplyScalar(shade);
    const count = geometry.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) paint.toArray(colors, i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.parts.push(geometry);
  }

  /** Everything added so far as one flat-shaded geometry. */
  merge(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts);
    for (const part of this.parts) part.dispose();
    this.parts.length = 0;
    merged.computeVertexNormals();
    return merged;
  }
}

/** Flat light: strips and patches with a brightness at each corner, black
 * at the edges where they spill onto the armour. */
export class Lights {
  private readonly positions: number[] = [];
  private readonly levels: number[] = [];

  /** A patch on a convex polygon, `levels` being the corners' brightness. */
  patch(points: readonly Vec3[], levels: readonly number[]): void {
    for (let i = 1; i + 1 < points.length; i++) {
      for (const k of [0, i, i + 1]) {
        this.positions.push(...points[k]);
        this.levels.push(levels[k]);
      }
    }
  }

  get empty(): boolean {
    return this.positions.length === 0;
  }

  /** `asAlpha` puts the brightness in the opacity instead of the color. */
  geometry(asAlpha = false): THREE.BufferGeometry {
    const colors = this.levels.flatMap((level) =>
      asAlpha ? [1, 1, 1, level] : [level, level, level]
    );
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(this.positions, 3)
    );
    geometry.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(colors, asAlpha ? 4 : 3)
    );
    geometry.computeVertexNormals();
    return geometry;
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

/** Glowing strips: a hard core, and the light it spills to either side. */
export class Strips {
  readonly core = new Lights();
  readonly halo = new Lights();

  /** A strip along `path`, lying on a surface that faces `normal`. */
  strip(
    path: readonly Vec3[],
    normal: Vec3,
    width: number,
    spill = width * 4.5
  ): void {
    const up = v3(normal).normalize();
    const points = path.map(v3);
    const sides = points
      .slice(1)
      .map((p, i) => p.clone().sub(points[i]).cross(up).normalize());
    // At a bend both pieces share a mitered edge, so the light is unbroken.
    const miters = points.map((_, i) => {
      const before = sides[Math.max(0, i - 1)];
      const after = sides[Math.min(sides.length - 1, i)];
      const scale = 1 / Math.max(0.4, 1 + before.dot(after));
      return before.clone().add(after).multiplyScalar(scale);
    });
    const at = (i: number, out: number, lift: number): Vec3 =>
      points[i]
        .clone()
        .addScaledVector(miters[i], out)
        .addScaledVector(up, lift)
        .toArray();
    for (let a = 0; a + 1 < points.length; a++) {
      const b = a + 1;
      const h = width / 2;
      this.core.patch(
        [at(a, -h, 1), at(b, -h, 1), at(b, h, 1), at(a, h, 1)],
        [1, 1, 1, 1]
      );
      for (const s of [-1, 1]) {
        for (let k = 0; k + 1 < FALLOFF.length; k++) {
          const [near, bright] = FALLOFF[k];
          const [far, dim] = FALLOFF[k + 1];
          this.halo.patch(
            [
              at(a, s * (h + spill * near), 3),
              at(b, s * (h + spill * near), 3),
              at(b, s * (h + spill * far), 3),
              at(a, s * (h + spill * far), 3),
            ],
            [bright, bright, dim, dim]
          );
        }
      }
    }
  }

  /** A glowing disc, as deep in a nozzle. */
  disc(center: Vec3, axis: Vec3, radius: number): void {
    const up = v3(axis).normalize();
    const u = new THREE.Vector3(0, 1, 0).cross(up).normalize();
    const w = up.clone().cross(u);
    const at = (k: number, r: number, lift: number): Vec3 =>
      v3(center)
        .addScaledVector(u, Math.cos((k * Math.PI) / 8) * r)
        .addScaledVector(w, Math.sin((k * Math.PI) / 8) * r)
        .addScaledVector(up, lift)
        .toArray();
    for (let k = 0; k < 16; k++) {
      this.core.patch(
        [center, at(k, radius, 0), at(k + 1, radius, 0)],
        [1, 1, 1]
      );
      this.halo.patch(
        [
          at(0, 0, radius * 0.5),
          at(k, radius * 1.3, radius * 0.5),
          at(k + 1, radius * 1.3, radius * 0.5),
        ],
        [1, 0, 0]
      );
    }
  }
}
