/**
 * The ram bot prototype's demo run, driven by a script on Terminus: a
 * repulsed ramp (Ethan's rep-ramp of 2026-12-08, match_recordings.ts) into a
 * dive, a landing and a wave dash, and one factory Fury at the end of it.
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
import type { MovementSession } from '../../../src/scripts/movement/session';
import { RamSession } from '../../../src/scripts/movement/ram/ram_session';
import {
  DEFAULT_TUNING,
  RAM_CHASSIS,
} from '../../../src/scripts/movement/ram/ram_tuning';
import { driveSessionOptions } from './drive_session';
import { loadMap, MAPS } from './map_world';
import { input } from './ram_drive';
import { readTable } from './rules_fixture';

const FPS = 60;
const MAP = 'Terminus';
const MODE = 'Spearhead';
/** In front of the ramp that tops out at x = 1572 m, looking at it. */
const START = vec(165700, 129900, 12864);
const START_YAW = 180;
/** Keys, s after the spawn lock. */
const CAST = 0;
const HOP = 0.35;
const DASH_DOWN = 1.1;
const PUSH = 1.85;
/** It turns round this long before the push, and looks back a moment more. */
const LOOK_BACK = 0.7;
const STAY = 0.3;
const LEAVE_RAMP = PUSH + 0.41;
const DIVE = 3.4;
const DIVE_PITCH = -60;
/** From the landing to the wave's dash, and what follows the impact. */
const WAVE = 0.1;
const TAIL = 2.6;
const LONGEST = 14;

/** The lane it keeps to, and how hard it steers back to it: degrees per
 * metre off it and per m/s across it. */
const LANE_Y = 129900;
const STEER = { offset: 1.2, drift: 2.2, most: 25 };
/** How fast the view turns, degrees per second. */
const TURN_RATE = 420;

const clamp = (v: number, most: number): number =>
  Math.max(-most, Math.min(most, v));

/** The player: looks, steers and presses keys by the clock and by what the
 * robot does. */
class Player {
  /** When the dive ended (null: not yet). */
  landed: number | null = null;
  private yaw = START_YAW;
  private pitch = -8;

  constructor(private readonly session: MovementSession) {}

  input(t: number, dt: number): InputState {
    const within = (from: number, seconds: number) =>
      t >= from && t < from + seconds;
    const after = (from: number) =>
      this.landed !== null && within(this.landed + from, 0.1);
    const { location, velocity } = this.session.movement;
    // +Y is to the left of the way down the lane: a smaller yaw.
    const heading =
      START_YAW -
      clamp(
        ((LANE_Y - location.y) / 100) * STEER.offset -
          (velocity.y / 100) * STEER.drift,
        STEER.most
      );
    const back = within(PUSH - LOOK_BACK, LOOK_BACK + STAY);
    const diving = t >= DIVE - 0.25 && this.landed === null;
    const wantedPitch = within(DASH_DOWN - 0.25, 0.4)
      ? -35
      : back
        ? 0
        : diving
          ? DIVE_PITCH
          : -8;
    this.yaw += clamp(
      (back ? heading - 180 : heading) - this.yaw,
      TURN_RATE * dt
    );
    this.pitch += clamp(wantedPitch - this.pitch, 400 * dt);
    // The keys that go along the lane from wherever the view points.
    const off = Math.round((heading - this.yaw) / 45) * 45 * (Math.PI / 180);
    const go = t >= 0 ? 1 : 0;
    return input({
      forward: go * Math.round(Math.cos(off)),
      right: go * Math.round(Math.sin(off)),
      viewYaw: this.yaw,
      viewPitch: this.pitch,
      ram: within(CAST, 0.1),
      jump: within(HOP, 0.1) || within(LEAVE_RAMP, 0.1) || after(0),
      dash: within(DASH_DOWN, 0.1) || within(DIVE, 0.1) || after(WAVE),
      // Pushes away from what it looks at: behind it.
      repulsor: within(PUSH, 0.08),
    });
  }
}

export function demoRun(): RamRun {
  const map = MAPS.find((m) => m.id === MAP);
  if (!map) throw new Error(`no ${MAP} in Objects/Map.json`);
  const { world } = loadMap(map, MODE);
  const spawnDuration = parseSpawnDuration(readTable('Character'));
  const ram = new RamSession(
    driveSessionOptions({
      world,
      chassisId: RAM_CHASSIS,
      spawn: START,
      spawnYaw: START_YAW,
      mapId: MAP,
      spawnDuration,
    }),
    {
      tuning: { ...DEFAULT_TUNING },
      dummies: placeDummies(world, MAP, { spawn: START, yaw: START_YAW }),
    }
  );
  const { session } = ram;
  const recorder = new RunRecorder({
    mapId: MAP,
    mode: MODE,
    lighting: null,
    collisionParts: `base + mode ${MODE}`,
    chassisId: RAM_CHASSIS,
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
    spawn: {
      index: null,
      label: null,
      location: START,
      yaw: START_YAW,
    },
    dataRoot: '/WRFrontiersDB-Data/current',
    dataVersion: null,
    url: 'scripts/movement/ram_demo.ts',
    userAgent: `node ${process.version}`,
    recordedAt: '2027-01-01T00:00:00.000Z',
  });
  const ramRecorder = new RamRecorder(ram.setup);
  const player = new Player(session);
  let end = LONGEST;
  for (let i = 0; i / FPS < end; i++) {
    const t = i / FPS - spawnDuration - 0.1;
    const keys = player.input(t, 1 / FPS);
    const result = ram.update(1 / FPS, keys);
    recorder.frame((i * 1000) / FPS, 1 / FPS, keys, session, result.stats);
    ramRecorder.frame(ram, result);
    if (t > DIVE && player.landed === null && !session.movement.isFalling())
      player.landed = t + 1 / FPS;
    if (result.hits.length > 0) end = i / FPS + TAIL;
  }
  return { ...recorder.finish(), ram: ramRecorder.finish() };
}
