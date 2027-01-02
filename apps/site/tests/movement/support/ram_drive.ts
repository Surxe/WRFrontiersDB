/** Ram bot prototype sessions for the tests: on a plain floor, or on the
 * Firing Range as drive mode builds them (`ram=1`). */
import type { InputState } from '../../../src/scripts/movement/input/input_state';
import { vec, type Vec3 } from '../../../src/scripts/movement/math/vec';
import {
  DEFAULT_TUNING,
  type RamTuning,
} from '../../../src/scripts/movement/ram/ram_tuning';
import { RamSession } from '../../../src/scripts/movement/ram/ram_session';
import type { EnemySpec } from '../../../src/scripts/movement/ram/enemy';
import { ExactCollisionWorld } from '../../../src/scripts/movement/collision/exact/world';
import { emptyColliderSet } from '../../../src/scripts/movement/collision/exact/colliders';
import type { CollisionWorld } from '../../../src/scripts/movement/collision/world';
import { driveSessionOptions, type DriveSessionOptions } from './drive_session';
import { FLOOR, restingZ, type box } from './rules_fixture';

export const HELIOS = 'BP_Module_Helios_Chassis.0';
export const FPS = 1 / 60;

export const floorWorld = (...walls: ReturnType<typeof box>[]) =>
  new ExactCollisionWorld({ ...emptyColliderSet(), hulls: [FLOOR, ...walls] });

export const dummyAt = (x: number, y = 0): EnemySpec => ({
  chassisId: 'BP_Module_Loki_Chassis.0',
  home: vec(x, y, restingZ(0)),
  yaw: 180,
  patrol: null,
});

export interface RamDriveOptions extends Partial<DriveSessionOptions> {
  tuning?: Partial<RamTuning>;
  dummies?: EnemySpec[];
  bodyScale?: number;
}

export function ramSession(options: RamDriveOptions = {}): RamSession {
  const { tuning, dummies = [], bodyScale = 1.35, ...drive } = options;
  const world: CollisionWorld = drive.world ?? floorWorld();
  return new RamSession(
    driveSessionOptions({
      chassisId: HELIOS,
      spawn: vec(0, 0, restingZ(0)),
      mapId: 'FiringRange',
      meshPose: false,
      ...drive,
      world,
    }),
    { tuning: { ...DEFAULT_TUNING, ...tuning }, bodyScale, dummies }
  );
}

export const input = (over: Partial<InputState> = {}): InputState => ({
  forward: 0,
  right: 0,
  viewYaw: 0,
  viewPitch: -10,
  jump: false,
  dash: false,
  repulsor: false,
  ram: false,
  ...over,
});

/** Steps `seconds` at `dt`; returns every hit. */
export function run(
  ram: RamSession,
  seconds: number,
  over: Partial<InputState> = {},
  dt = FPS
) {
  const hits = [];
  for (let i = 0; i < Math.round(seconds / dt); i++)
    hits.push(...ram.update(dt, input(over)).hits);
  return hits;
}

/** Ram cast and active, the robot standing (two frames: a press). */
export function cast(ram: RamSession): void {
  run(ram, 2 * FPS);
  ram.update(FPS, input({ ram: true }));
  ram.update(FPS, input());
  if (!ram.ability.isActive) throw new Error('Ram did not start');
}

/** Send the robot off at `velocity`, flying level. */
export function launch(ram: RamSession, velocity: Vec3): void {
  const { movement } = ram.session;
  movement.setMovementMode('falling');
  movement.velocity = velocity;
}
