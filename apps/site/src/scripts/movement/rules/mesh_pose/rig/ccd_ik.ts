/**
 * AnimationCore::SolveCCDIK (UE 5.4.4, AnimationCore/Private/CCDIK.cpp):
 * turns each link of a chain in turn so that its tip goes toward a target,
 * until it is there. The first link never turns.
 */
import { quatMul, quatNormalize } from '../../../math/quat';
import {
  axisAngle,
  normalizeRotation,
  transformMul,
  transformRelative,
  type Transform,
} from '../../../math/transform';
import {
  cross,
  dot,
  safeNormal,
  size,
  sizeSquared,
  sub,
  type Vec3,
} from '../../../math/vec';

const TOLERANCE = 1e-4; // DOUBLE_KINDA_SMALL_NUMBER
const DEG_TO_RAD = Math.PI / 180;

export interface CcdLink {
  global: Transform;
  /** Relative to the link before it. */
  local: Transform;
  /** How far it may turn in all, degrees. */
  limit: number;
}

export interface CcdOptions {
  precision: number;
  maxIterations: number;
  /** Start each pass at the tip's side. */
  fromTail: boolean;
  /** Whether the links' limits hold. */
  limited: boolean;
}

/** The links' new transforms, or null when none turned. */
export function solveCcdIk(
  links: readonly CcdLink[],
  target: Vec3,
  { precision, maxIterations, fromTail, limited }: CcdOptions
): Transform[] | null {
  const globals = links.map((l) => l.global);
  const locals = links.map((l) => l.local);
  const turnedBy = links.map(() => 0);
  const tip = links.length - 1;

  /** Turn one link; false when it cannot. */
  const update = (i: number): boolean => {
    const at = globals[i].Translation;
    const toEnd = safeNormal(sub(globals[tip].Translation, at));
    const toTarget = safeNormal(sub(target, at));
    const limit = links[i].limit * DEG_TO_RAD;
    const apart = Math.acos(Math.min(Math.max(dot(toEnd, toTarget), -1), 1));
    let angle = Math.min(apart, limit);
    if (angle <= TOLERANCE) return false;
    if (limited) {
      if (limit <= turnedBy[i]) return false;
      if (limit < turnedBy[i] + angle) {
        angle = limit - turnedBy[i];
        if (angle <= TOLERANCE) return false;
      }
      turnedBy[i] += angle;
    }
    const axis = cross(toEnd, toTarget);
    if (!(sizeSquared(axis) > 0)) return false;
    globals[i] = {
      ...globals[i],
      Rotation: quatNormalize(
        quatMul(axisAngle(safeNormal(axis), angle), globals[i].Rotation)
      ),
    };
    if (i > 0)
      locals[i] = normalizeRotation(
        transformRelative(globals[i], globals[i - 1])
      );
    for (let child = i + 1; child <= tip; child++)
      globals[child] = normalizeRotation(
        transformMul(locals[child], globals[child - 1])
      );
    return true;
  };

  // Every link between the first and the tip.
  const order = links.slice(1, -1).map((_, i) => i + 1);
  if (fromTail) order.reverse();
  // UE never clears this between passes, so once a link has turned the
  // passes go on to the last.
  let moved = false;
  for (let pass = 0; pass < maxIterations; pass++) {
    if (!(size(sub(target, globals[tip].Translation)) > precision)) break;
    for (const i of order) moved = update(i) || moved;
    if (!moved) break;
  }
  return moved ? globals : null;
}
