/**
 * Where the ram bot prototype's dummies stand, all factory Furies. Terminus
 * has one, where a repulsed ramp, a dive and a wave dash lead to; elsewhere
 * six stand down the lane in front of a spawn point, two of them strafing
 * across it. Invented.
 */
import type { CollisionWorld } from '../collision/world';
import { addScaled, scale, vec, type Vec3 } from '../math/vec';
import { ENEMY_CAPSULE, type EnemySpec } from './enemy';

/** A map's own targets: about where, and the way they face, degrees. */
const TARGETS: Readonly<Record<string, readonly { at: Vec3; yaw: number }[]>> =
  {
    Terminus: [{ at: vec(124000, 129900, 14500), yaw: 0 }],
  };

/** Metres ahead and to the right of the spawn point; `strafe`: metres to
 * each side of it. */
const LANE: readonly { ahead: number; right: number; strafe?: number }[] = [
  { ahead: 80, right: 0 },
  { ahead: 130, right: 24 },
  { ahead: 180, right: 8, strafe: 24 },
  { ahead: 235, right: -10 },
  { ahead: 290, right: 8, strafe: 24 },
  { ahead: 385, right: 0 },
];

const STRAFE_SPEED = 2000;
/** The floor is looked for from above to below the given height, cm. */
const DROP_FROM = 1500;
const DROP_TO = -4000;

/** The capsule's centre standing on the floor at `at`; null: no floor, or
 * no room. */
function standing(world: CollisionWorld, at: Vec3): Vec3 | null {
  const hit = world.sweepCapsule(
    addScaled(at, vec(0, 0, 1), DROP_FROM),
    addScaled(at, vec(0, 0, 1), DROP_TO),
    ENEMY_CAPSULE
  );
  if (!hit || hit.startPenetrating) return null;
  return addScaled(hit.location, vec(0, 0, 1), 1);
}

/** The dummies of a map; `lane` is a spawn (the capsule's centre, yaw in
 * degrees) the lane starts from. One that has no place to stand is left
 * out. */
export function placeDummies(
  world: CollisionWorld,
  mapId: string,
  lane: { spawn: Vec3; yaw: number }
): EnemySpec[] {
  const targets = TARGETS[mapId];
  if (targets)
    return targets.flatMap(({ at, yaw }) => {
      const home = standing(world, at);
      return home ? [{ home, yaw, patrol: null }] : [];
    });
  const rad = (lane.yaw * Math.PI) / 180;
  const forward = vec(Math.cos(rad), Math.sin(rad), 0);
  const right = vec(-forward.y, forward.x, 0);
  return LANE.flatMap(({ ahead, right: side, strafe }) => {
    const home = standing(
      world,
      addScaled(addScaled(lane.spawn, forward, ahead * 100), right, side * 100)
    );
    if (!home) return [];
    return [
      {
        home,
        yaw: lane.yaw + 180,
        patrol: strafe
          ? { reach: scale(right, strafe * 100), speed: STRAFE_SPEED }
          : null,
      },
    ];
  });
}
