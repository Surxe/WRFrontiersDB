/** The ram bot prototype's replay and cinematic (map_viewer/drive/ram/). */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  CameraDirector,
  clearCamera,
  type CameraPose,
} from '../../../src/scripts/map_viewer/drive/ram/cinematic/cameras';
import {
  Clock,
  FROZEN,
  playbackRate,
  shotList,
  type RunEvents,
} from '../../../src/scripts/map_viewer/drive/ram/cinematic/shot_list';
import { readTimeline } from '../../../src/scripts/map_viewer/drive/ram/cinematic/timeline';
import {
  blendFrames,
  captureFrame,
} from '../../../src/scripts/map_viewer/drive/ram/drawn_frame';
import { RamSession } from '../../../src/scripts/movement/ram/ram_session';
import {
  isRamRun,
  RamReplay,
  type RamRun,
} from '../../../src/scripts/movement/ram/ram_recording';
import { parseSpawnDuration } from '../../../src/scripts/movement/data/character';
import { checkRecording } from '../../../src/scripts/movement/sim/drive_recording';
import {
  dot,
  safeNormal,
  size,
  sub,
  vec,
} from '../../../src/scripts/movement/math/vec';
import { driveSessionOptions } from '../support/drive_session';
import { recordingWorld } from '../support/drive_replay';
import {
  normalizeAxis,
  yawOf,
} from '../../../src/scripts/movement/rules/rotator';
import { demoRun } from '../support/ram_demo';
import { box, readTable } from '../support/rules_fixture';
import {
  dummyAt,
  floorWorld,
  FPS,
  input,
  ramSession,
} from '../support/ram_drive';

const DEMO = path.join(
  __dirname,
  '../../../src/scripts/map_viewer/drive/ram/cinematic/demo_run.json'
);

const run = JSON.parse(JSON.stringify(demoRun())) as RamRun;
const world = recordingWorld(run);

const replayOf = (run: RamRun): RamReplay =>
  new RamReplay(
    new RamSession(
      driveSessionOptions({
        world,
        chassisId: run.setup.chassisId,
        spawn: run.setup.spawn.location,
        spawnYaw: run.setup.spawn.yaw,
        mapId: run.setup.mapId,
        spawnDuration: parseSpawnDuration(readTable('Character')),
      }),
      structuredClone(run.ram.setup)
    ),
    run,
    0
  );

describe('the demo run', () => {
  it('replays to the same state, bit for bit, hits included', () => {
    const replay = replayOf(run);
    const hits = [];
    while (!replay.done) hits.push(...replay.step().hits);
    expect(replay.mismatch).toBeNull();
    expect(hits.length).toBe(run.ram.hits.length);
  });

  it('notices a run that differs', () => {
    const other = structuredClone(run);
    other.ram.setup.tuning.keepOnKill = 0.5;
    const replay = replayOf(other);
    while (!replay.done) replay.step();
    expect(replay.mismatch?.frame).toBe(run.ram.hits[0].frame);
  });

  it('is the one checked in, and destroys its dummy', () => {
    const kept = checkRecording(JSON.parse(fs.readFileSync(DEMO, 'utf-8')));
    if (!isRamRun(kept)) throw new Error('no ram run');
    expect(kept.ram).toEqual(run.ram);
    expect(kept.frames).toEqual(run.frames);
    expect(kept.ram.hits.map((hit) => hit.killed)).toEqual([true]);
  });

  it('touches no wall, and looks back when it fires', () => {
    const replay = replayOf(run);
    const { movement } = replay.ram.session;
    const walls: number[] = [];
    movement.onBlocked = (hit) => {
      if (Math.abs(hit.normal.z) < 0.5) walls.push(replay.next);
    };
    const [blast] = readTimeline(run).blasts;
    while (!replay.done) {
      replay.step();
      if (Math.abs(replay.ram.time - blast) < 1 / 120) {
        // Its torso has come all the way round before the push.
        const way = yawOf(movement.velocity);
        const off = Math.abs(normalizeAxis(replay.ram.torsoYaw - way));
        expect(off).toBeGreaterThan(170);
      }
    }
    expect(walls).toEqual([]);
  });

  it('is a repulsed ramp, a dive and a wave dash into one Fury', () => {
    const { casts, blasts, launches, hits } = readTimeline(run);
    expect(casts).toHaveLength(1);
    expect(blasts).toHaveLength(1);
    const [flight] = launches.filter((l) => l.airborne > 2);
    expect(flight.time).toBeGreaterThan(blasts[0]);
    const landing = flight.time + flight.airborne;
    const dashes = run.frames.filter(
      (f, i) =>
        f.state.dash === 'active' && run.frames[i - 1].state.dash !== 'active'
    );
    expect(dashes).toHaveLength(3);
    expect(hits).toHaveLength(1);
    expect(hits[0].time - landing).toBeGreaterThan(0.3);
    expect(hits[0].time - landing).toBeLessThan(1);
    expect(hits[0].speed * 0.036).toBeGreaterThan(350);
    expect(shotList(readTimeline(run)).map((shot) => shot.kind)).toEqual([
      'hero',
      'windup',
      'launch',
      'chase',
      'impact',
      'after',
    ]);
  });

  describe('its cameras', () => {
    const timeline = readTimeline(run);
    const shots = shotList(timeline);
    const clock = new Clock(
      playbackRate(timeline, shots),
      shots[0].from,
      shots.at(-1)!.to
    );
    const director = new CameraDirector(world, timeline, shots, clock);
    const STEP = 1 / 60;
    const poses = shots.map((shot, i) => {
      const from = clock.played(shot.from);
      const count = Math.floor((clock.played(shot.to) - from) / STEP);
      return Array.from({ length: count }, (_, k) =>
        director.pose(i, from + k * STEP)
      );
    });

    it('are never inside the map', () => {
      const body = { radius: 60, halfHeight: 60 };
      for (const { location } of poses.flat())
        expect(world.overlapCapsule(location, body)).toBe(false);
    });

    it('turn and move without a jerk', () => {
      const angle = (a: CameraPose, b: CameraPose) => {
        const look = (p: CameraPose) => safeNormal(sub(p.target, p.location));
        const cos = Math.min(1, dot(look(a), look(b)));
        return (Math.acos(cos) * 180) / Math.PI;
      };
      for (const shot of poses)
        for (let i = 2; i < shot.length; i++) {
          const [a, b, c] = shot.slice(i - 2, i + 1);
          // Degrees per frame gained from one frame to the next.
          expect(Math.abs(angle(b, c) - angle(a, b))).toBeLessThan(1);
          const moved = (p: CameraPose, q: CameraPose) =>
            size(sub(q.location, p.location));
          expect(Math.abs(moved(b, c) - moved(a, b))).toBeLessThan(25);
        }
    });

    it('run for a watchable time', () => {
      expect(clock.length).toBeGreaterThan(10);
      expect(clock.length).toBeLessThan(20);
      expect(clock.simulated(clock.played(8))).toBeCloseTo(8, 3);
    });
  });
});

it('a camera behind a wall moves in front of it', () => {
  const walls = floorWorld(box([2000, -5000, 0], [2200, 5000, 5000]));
  const at = clearCamera(walls, vec(0, 0, 1000), vec(4000, 0, 1000));
  expect(at.x).toBeLessThan(2000 - 100);
  expect(at.x).toBeGreaterThan(1500);
});

describe('the shot list', () => {
  const list = (events: Partial<RunEvents>) => {
    const shots = shotList({ ...RUN, ...events });
    shots.forEach((shot, i) => {
      expect(shot.to).toBeGreaterThan(shot.from);
      if (i > 0) expect(shot.from).toBe(shots[i - 1].to);
    });
    return shots;
  };
  const RUN: RunEvents = {
    duration: 20,
    casts: [4],
    blasts: [],
    launches: [],
    hits: [],
  };
  const at = (...times: number[]) =>
    times.map((time) => ({ time, speed: 5000 }));
  const kinds = (events: Partial<RunEvents>) =>
    list(events).map((shot) => shot.kind);

  it('without hits: the cast, a chase, after', () => {
    expect(kinds({})).toEqual(['hero', 'chase', 'after']);
    expect(kinds({ casts: [] })).toEqual(['chase', 'after']);
  });

  it('one hit: seen before it lands, and for a while after', () => {
    const shots = list({ hits: at(10) });
    expect(shots.map((shot) => shot.kind)).toEqual([
      'hero',
      'chase',
      'impact',
      'after',
    ]);
    expect(shots[2].from).toBeLessThanOrEqual(9.3);
    expect(shots[2].to).toBeGreaterThanOrEqual(10.5);
  });

  it('a blast and a long flight get shots, a hop does not', () => {
    const events = { blasts: [6], hits: at(12) };
    const flight = (airborne: number) =>
      kinds({ ...events, launches: [{ time: 6.5, airborne }] });
    expect(flight(3)).toContain('launch');
    expect(flight(0.5)).not.toContain('launch');
    expect(flight(0.5)).toContain('windup');
  });

  it('hits close together share a shot, others get their own', () => {
    const impacts = (...times: number[]) =>
      list({ hits: at(...times) }).filter((shot) => shot.kind === 'impact');
    expect(impacts(10, 10.4, 10.9).map((s) => s.hits)).toEqual([[0, 1, 2]]);
    expect(impacts(10, 11.2, 15).map((s) => s.hits)).toEqual([[0], [1], [2]]);
  });

  it('a hit right after the cast, and a run that ends on a hit', () => {
    expect(kinds({ hits: at(4.1) })).toContain('impact');
    expect(list({ hits: at(20) }).at(-1)).toMatchObject({
      kind: 'impact',
      to: 20,
    });
  });

  it('all but stops on a hit and comes back to full speed', () => {
    const run = { ...RUN, hits: at(10) };
    const rate = playbackRate(run, shotList(run));
    expect(rate(8)).toBe(1);
    expect(rate(10.04)).toBeCloseTo(FROZEN);
    expect(rate(10.3)).toBeCloseTo(0.17);
    expect(rate(12)).toBe(1);
  });
});

it('a frame drawn between two lies between them; hits wait for theirs', () => {
  const ram = ramSession({ dummies: [dummyAt(1260)], tuning: { dummyHp: 1 } });
  ram.update(FPS, input());
  ram.update(FPS, input());
  const a = captureFrame(ram, null);
  ram.session.movement.velocity = vec(3000, 0, 0);
  ram.update(FPS, input({ ram: true }));
  ram.session.movement.velocity = vec(3000, 0, 0);
  ram.update(FPS, input());
  const b = captureFrame(ram, null);
  expect(b.enemies[0].alive).toBe(false);
  const half = blendFrames(a, b, 0.5);
  expect(half.centre.x).toBeCloseTo((a.centre.x + b.centre.x) / 2);
  expect(half.enemies[0].alive).toBe(true);
  expect(blendFrames(a, b, 1)).toBe(b);
});
