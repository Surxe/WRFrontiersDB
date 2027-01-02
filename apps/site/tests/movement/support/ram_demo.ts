/**
 * The ram bot prototype's demo run, driven by a script on the Firing Range:
 * Ram cast from afar, the first dummy rammed at driving speed (it lives),
 * then Throttle Burst and a Repulsor push into the next ones.
 * scripts/movement/ram_demo.ts writes it where drive mode plays it from.
 */
import { RunRecorder } from '../../../src/scripts/map_viewer/drive/run_recorder';
import { parseSpawnDuration } from '../../../src/scripts/movement/data/character';
import type { InputState } from '../../../src/scripts/movement/input/input_state';
import { vec } from '../../../src/scripts/movement/math/vec';
import { placeDummies } from '../../../src/scripts/movement/ram/dummies';
import {
  RamRecorder,
  type RamRun,
} from '../../../src/scripts/movement/ram/ram_recording';
import { RamSession } from '../../../src/scripts/movement/ram/ram_session';
import {
  DEFAULT_TUNING,
  RAM_BODY_SCALE,
} from '../../../src/scripts/movement/ram/ram_tuning';
import { driveSessionOptions } from './drive_session';
import { firingRangeStart } from './map_world';
import { HELIOS, input } from './ram_drive';
import { readTable } from './rules_fixture';

const FPS = 60;
const SECONDS = 15;
/** When the keys go down, s (the spawn lock ends at 3). */
const CAST = 3.2;
const GO = 4.1;
const BURST = 8.4;
const PUSH = 9.1;

/** What the script's keys and mouse do at a time; the lane runs along yaw
 * 90. Looking back while holding S keeps driving down the lane. */
export function demoInput(t: number): InputState {
  const within = (from: number, seconds: number) =>
    t >= from && t < from + seconds;
  const back = within(PUSH - 0.1, 0.35);
  return input({
    forward: t < GO ? 0 : back ? -1 : 1,
    viewYaw: back ? 264 : 90,
    viewPitch: -8,
    ram: within(CAST, 0.2),
    dash: within(BURST, 4),
    repulsor: within(PUSH, 0.15),
  });
}

export function demoRun(): RamRun {
  const { world, spawn, yaw } = firingRangeStart();
  const start = vec(spawn.x, spawn.y, spawn.z + 700);
  const spawnDuration = parseSpawnDuration(readTable('Character'));
  const ram = new RamSession(
    driveSessionOptions({
      world,
      chassisId: HELIOS,
      spawn: start,
      spawnYaw: yaw,
      mapId: 'FiringRange',
      spawnDuration,
    }),
    {
      tuning: { ...DEFAULT_TUNING },
      bodyScale: RAM_BODY_SCALE,
      dummies: placeDummies(world, start, yaw),
    }
  );
  const { session } = ram;
  const recorder = new RunRecorder({
    mapId: 'FiringRange',
    mode: 'FiringRange',
    lighting: null,
    collisionParts: 'base + mode FiringRange',
    chassisId: HELIOS,
    level: null,
    chassisLevel: session.chassisLevel.level,
    torsoId: null,
    torsoUsed: session.torsoCamera.id,
    cameraRig: 'side',
    tierOverride: null,
    fullFuel: false,
    hz: null,
    capsule: { ...session.movement.capsule },
    sensitivity: 31,
    degreesPerCount: 0.002368 * 31,
    meshPose: true,
    spawn: { index: 1, label: 'Firing Range', location: start, yaw },
    dataRoot: '/WRFrontiersDB-Data/current',
    dataVersion: null,
    url: 'scripts/movement/ram_demo.ts',
    userAgent: `node ${process.version}`,
    recordedAt: '2027-01-01T00:00:00.000Z',
  });
  const ramRecorder = new RamRecorder(ram.setup);
  for (let i = 0; i < FPS * SECONDS; i++) {
    const keys = demoInput(i / FPS);
    const result = ram.update(1 / FPS, keys);
    recorder.frame((i * 1000) / FPS, 1 / FPS, keys, session, result.stats);
    ramRecorder.frame(ram, result);
  }
  return { ...recorder.finish(), ram: ramRecorder.finish() };
}
