/**
 * Everything the ram layer draws of one simulated frame, as plain values.
 * Driving draws each frame as it comes; the cinematic draws between two, so
 * that slow motion is smooth. Hits and deaths belong to their frame: they
 * show once its time is reached.
 */
import {
  lerpTransform,
  quatSlerp,
  type Transform,
} from '../../../movement/math/transform';
import {
  lerp,
  sub,
  sizeSquared,
  vec,
  type Vec3,
} from '../../../movement/math/vec';
import type { MeshTransform } from '../../../movement/rules/mesh_pose/mesh_pose';
import { normalizeAxis } from '../../../movement/rules/rotator';
import type { EnemyHit } from '../../../movement/ram/enemy';
import type { RamSession } from '../../../movement/ram/ram_session';
import type { Thrust } from './fx/jets';
import type { RamVisualState } from './ram_visual';

export interface DrawnEnemy {
  location: Vec3;
  velocity: Vec3;
  hp: number;
  maxHp: number;
  alive: boolean;
  lastHit: EnemyHit | null;
}

export interface DrawnFrame {
  /** Simulated time, s. */
  time: number;
  /** The capsule's centre, and the ground under it. */
  centre: Vec3;
  foot: Vec3;
  pose: MeshTransform | null;
  bones: readonly Transform[] | null;
  velocity: Vec3;
  /** Where the torso faces, UE degrees. */
  torsoYaw: number;
  /** What its thrusters do, 0 to 1. */
  thrust: Thrust;
  enemies: DrawnEnemy[];
  ram: Omit<RamVisualState, 'hits'>;
}

export function captureFrame(
  ram: RamSession,
  bones: readonly Transform[] | null
): DrawnFrame {
  const { movement, robot } = ram.session;
  const centre = movement.location;
  const jet = robot.jetpack?.state;
  return {
    time: ram.time,
    centre,
    foot: vec(centre.x, centre.y, centre.z - movement.capsule.halfHeight),
    pose: robot.meshPose ? { ...robot.meshPose.pose } : null,
    bones,
    velocity: movement.velocity,
    torsoYaw: ram.torsoYaw,
    thrust: {
      back: robot.dash?.isActive || robot.burst?.isActive ? 1 : 0,
      down: jet === 'jump' || jet === 'fly' ? 1 : 0,
    },
    enemies: ram.enemies.map((e) => ({
      location: e.location,
      velocity: e.velocity,
      hp: e.hp,
      maxHp: e.maxHp,
      alive: e.alive,
      lastHit: e.lastHit,
    })),
    ram: {
      active: ram.ability.isActive,
      activeLeft: ram.ability.activeLeft,
      cooldownLeft: ram.ability.cooldownLeft,
      charge: ram.charge,
    },
  };
}

/** Further than this between two frames is a respawn, not a move, cm. */
const JUMP = 2500;

const moved = (a: Vec3, b: Vec3, k: number): Vec3 =>
  sizeSquared(sub(b, a)) > JUMP * JUMP ? a : lerp(a, b, k);

const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

/** Between `a` (k 0) and `b` (k 1). */
export function blendFrames(
  a: DrawnFrame,
  b: DrawnFrame,
  k: number
): DrawnFrame {
  if (k >= 1) return b;
  const jumped = moved(a.centre, b.centre, 1) === a.centre;
  if (k <= 0 || jumped) return { ...a, time: mix(a.time, b.time, k) };
  return {
    time: mix(a.time, b.time, k),
    centre: lerp(a.centre, b.centre, k),
    foot: lerp(a.foot, b.foot, k),
    pose:
      a.pose && b.pose
        ? {
            location: lerp(a.pose.location, b.pose.location, k),
            rotation: quatSlerp(a.pose.rotation, b.pose.rotation, k),
          }
        : a.pose,
    bones:
      a.bones && b.bones
        ? a.bones.map((bone, i) => lerpTransform(bone, b.bones![i], k))
        : a.bones,
    velocity: lerp(a.velocity, b.velocity, k),
    torsoYaw: a.torsoYaw + normalizeAxis(b.torsoYaw - a.torsoYaw) * k,
    thrust: a.thrust,
    enemies: a.enemies.map((enemy, i) => ({
      ...enemy,
      location: moved(enemy.location, b.enemies[i].location, k),
      velocity: lerp(enemy.velocity, b.enemies[i].velocity, k),
    })),
    ram: {
      active: a.ram.active,
      activeLeft: mix(a.ram.activeLeft, b.ram.activeLeft, k),
      cooldownLeft: mix(a.ram.cooldownLeft, b.ram.cooldownLeft, k),
      charge: mix(a.ram.charge, b.ram.charge, k),
    },
  };
}
