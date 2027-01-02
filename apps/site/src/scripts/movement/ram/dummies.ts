/**
 * Where the ram bot prototype's dummies stand: about six down the lane in
 * front of a spawn point, two of them strafing across it. Invented.
 */
import type { CollisionWorld } from '../collision/world';
import { addScaled, scale, vec, type Vec3 } from '../math/vec';
import { ENEMY_CAPSULE, type EnemySpec } from './enemy';

const LOKI = 'BP_Module_Loki_Chassis.0';
const LANCELOT = 'BP_Module_Lancelot_Chassis.0';
const HELIOS = 'BP_Module_Helios_Chassis.0';

/** Metres ahead and to the right of the spawn point; `strafe`: metres to
 * each side of it. */
const LAYOUT: readonly {
  ahead: number;
  right: number;
  chassisId: string;
  strafe?: number;
}[] = [
  { ahead: 80, right: 0, chassisId: LOKI },
  { ahead: 130, right: 24, chassisId: LANCELOT },
  { ahead: 180, right: 8, chassisId: HELIOS, strafe: 24 },
  { ahead: 235, right: -10, chassisId: LANCELOT },
  { ahead: 290, right: 8, chassisId: HELIOS, strafe: 24 },
  { ahead: 385, right: 0, chassisId: LOKI },
];

const STRAFE_SPEED = 2000;
/** The floor is looked for from above to below the spawn's height, cm. */
const DROP_FROM = 1500;
const DROP_TO = -4000;

/** The dummies for a spawn (the capsule's centre, yaw in degrees); one with
 * no floor or no room is left out. */
export function placeDummies(
  world: CollisionWorld,
  spawn: Vec3,
  yaw: number
): EnemySpec[] {
  const rad = (yaw * Math.PI) / 180;
  const forward = vec(Math.cos(rad), Math.sin(rad), 0);
  const right = vec(-forward.y, forward.x, 0);
  return LAYOUT.flatMap(({ ahead, right: side, chassisId, strafe }) => {
    const at = addScaled(
      addScaled(spawn, forward, ahead * 100),
      right,
      side * 100
    );
    const hit = world.sweepCapsule(
      addScaled(at, vec(0, 0, 1), DROP_FROM),
      addScaled(at, vec(0, 0, 1), DROP_TO),
      ENEMY_CAPSULE
    );
    if (!hit || hit.startPenetrating) return [];
    return [
      {
        chassisId,
        home: addScaled(hit.location, vec(0, 0, 1), 1),
        yaw: yaw + 180,
        patrol: strafe
          ? { reach: scale(right, strafe * 100), speed: STRAFE_SPEED }
          : null,
      },
    ];
  });
}
