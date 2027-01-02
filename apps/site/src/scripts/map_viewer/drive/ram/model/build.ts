/** What one rigid part of the ram bot is built into, and how that becomes
 * geometry in its bone's space. */
import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { Lights, Solids, Strips } from './kit';

export interface Build {
  solids: Solids;
  /** Seams over the body. */
  seams: Strips;
  /** The ramming parts' lines, hotter than the seams. */
  edges: Strips;
  /** Steel heating up with the charge. */
  heat: Lights;
}

export const newBuild = (): Build => ({
  solids: new Solids(),
  seams: new Strips(),
  edges: new Strips(),
  heat: new Lights(),
});

/** Which copies of a build to make: as written (the right side or the
 * middle), or mirrored to the left. */
export type Side = 1 | -1;

export interface Copy {
  build: Build;
  side: Side;
}

/** Edges sharper than this stay hard. */
const CREASE = THREE.MathUtils.degToRad(32);

/** `values`, `size` per vertex, with the vertex order turned over for a
 * mirrored copy, so that faces still face out. */
function ordered(
  values: readonly number[],
  size: number,
  side: Side
): number[] {
  if (side === 1) return [...values];
  const out = new Array<number>(values.length);
  for (let v = 0; v < values.length / size; v++) {
    const from = v % 3 === 0 ? v : v % 3 === 1 ? v + 1 : v - 1;
    for (let k = 0; k < size; k++) out[v * size + k] = values[from * size + k];
  }
  return out;
}

function positionsOf(
  copies: readonly { positions: readonly number[]; side: Side }[],
  toBone: THREE.Matrix4
): THREE.Float32BufferAttribute {
  const all = copies.flatMap(({ positions, side }) => {
    const list = ordered(positions, 3, side);
    for (let i = 1; i < list.length; i += 3) list[i] *= side;
    return list;
  });
  return new THREE.Float32BufferAttribute(all, 3).applyMatrix4(
    toBone
  ) as THREE.Float32BufferAttribute;
}

/** The solids of `copies` as one geometry in a bone's space. */
export function solidGeometry(
  copies: readonly Copy[],
  toBone: THREE.Matrix4
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const gather = (pick: (s: Solids) => readonly number[], size: number) =>
    new THREE.Float32BufferAttribute(
      copies.flatMap(({ build, side }) =>
        ordered(pick(build.solids), size, side)
      ),
      size
    );
  geometry.setAttribute(
    'position',
    positionsOf(
      copies.map(({ build, side }) => ({
        positions: build.solids.positions,
        side,
      })),
      toBone
    )
  );
  geometry.setAttribute(
    'color',
    gather((s) => s.colors, 3)
  );
  geometry.setAttribute(
    'aSurface',
    gather((s) => s.surfaces, 2)
  );
  return toCreasedNormals(geometry, CREASE);
}

/** The lights of `copies` as one geometry; null when there are none.
 * `asAlpha` puts the brightness in the opacity instead of the color. */
export function lightGeometry(
  copies: readonly { lights: Lights; side: Side }[],
  toBone: THREE.Matrix4,
  asAlpha: boolean
): THREE.BufferGeometry | null {
  const levels = copies.flatMap(({ lights, side }) =>
    ordered(lights.levels, 1, side)
  );
  if (levels.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    positionsOf(
      copies.map(({ lights, side }) => ({ positions: lights.positions, side })),
      toBone
    )
  );
  geometry.setAttribute(
    'color',
    new THREE.Float32BufferAttribute(
      levels.flatMap((l) => (asAlpha ? [1, 1, 1, l] : [l, l, l])),
      asAlpha ? 4 : 3
    )
  );
  geometry.computeVertexNormals();
  return geometry;
}
