/** The ram bot prototype's replay and cinematic (map_viewer/drive/ram/). */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  CameraDirector,
  clearCamera,
} from '../../../src/scripts/map_viewer/drive/ram/cinematic/cameras';
import {
  playbackRate,
  shotList,
  SLOW,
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
import { vec } from '../../../src/scripts/movement/math/vec';
import { driveSessionOptions } from '../support/drive_session';
import { firingRangeStart } from '../support/map_world';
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

const { world } = firingRangeStart();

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
  const run = JSON.parse(JSON.stringify(demoRun())) as RamRun;

  it('replays to the same state, bit for bit, hits included', () => {
    const replay = replayOf(run);
    const hits = [];
    while (!replay.done) hits.push(...replay.step().hits);
    expect(replay.mismatch).toBeNull();
    expect(hits.length).toBe(run.ram.hits.length);
  });

  it('notices a run that differs', () => {
    const other = structuredClone(run);
    other.ram.setup.tuning.keepOnHit = 0.5;
    const replay = replayOf(other);
    while (!replay.done) replay.step();
    expect(replay.mismatch?.frame).toBe(run.ram.hits[0].frame);
  });

  it('is the one checked in: one dummy lives, others are destroyed', () => {
    const kept = checkRecording(JSON.parse(fs.readFileSync(DEMO, 'utf-8')));
    if (!isRamRun(kept)) throw new Error('no ram run');
    expect(kept.ram).toEqual(run.ram);
    expect(kept.frames).toEqual(run.frames);
    expect(kept.ram.hits[0].killed).toBe(false);
    expect(kept.ram.hits.some((hit) => hit.killed)).toBe(true);
  });

  it('never puts a camera inside the map', () => {
    const timeline = readTimeline(run);
    const shots = shotList(timeline);
    const director = new CameraDirector(world, timeline, shots);
    const body = { radius: 60, halfHeight: 60 };
    for (const shot of shots)
      for (let t = shot.from; t < shot.to; t += 0.1) {
        const { location } = director.pose(shot, t, timeline.robotAt(t));
        expect(world.overlapCapsule(location, body)).toBe(false);
      }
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
    const run = { duration: 20, casts: [4], hits: [], ...events };
    const shots = shotList(run);
    shots.forEach((shot, i) => {
      expect(shot.to).toBeGreaterThan(shot.from);
      if (i > 0) expect(shot.from).toBe(shots[i - 1].to);
    });
    return shots;
  };
  const at = (...times: number[]) => times.map((time) => ({ time }));
  const kinds = (events: Partial<RunEvents>) =>
    list(events).map((shot) => shot.kind);

  it('without hits: cast, run-up, after', () => {
    expect(kinds({})).toEqual(['cast', 'trackside', 'chase', 'after']);
    expect(kinds({ casts: [] })).toEqual(['trackside', 'chase', 'after']);
  });

  it('one hit: seen before it lands, and for a while after', () => {
    const shots = list({ hits: at(10) });
    expect(shots.map((shot) => shot.kind)).toEqual([
      'cast',
      'trackside',
      'chase',
      'impact',
      'after',
    ]);
    const impact = shots[3];
    expect(impact.from).toBeLessThanOrEqual(9.3);
    expect(impact.to).toBeGreaterThanOrEqual(11);
  });

  it('hits close together share a shot, others get their own', () => {
    const impacts = (...times: number[]) =>
      list({ hits: at(...times) }).filter((shot) => shot.kind === 'impact');
    expect(impacts(10, 10.4, 10.9).map((s) => s.hits)).toEqual([[0, 1, 2]]);
    expect(impacts(10, 11, 15).map((s) => s.hits)).toEqual([[0], [1], [2]]);
  });

  it('a hit right after the cast, and a run that ends on a hit', () => {
    expect(kinds({ hits: at(4.1) })).toContain('impact');
    expect(list({ hits: at(20) }).at(-1)).toMatchObject({
      kind: 'impact',
      to: 20,
    });
  });

  it('slows to a quarter through a hit and comes back', () => {
    const hits = at(10);
    expect(playbackRate(hits, 9.5)).toBe(1);
    expect(playbackRate(hits, 10)).toBe(SLOW);
    expect(playbackRate(hits, 10.4)).toBe(SLOW);
    expect(playbackRate(hits, 11)).toBe(1);
    expect(playbackRate([], 3)).toBe(1);
  });
});

it('a frame drawn between two lies between them; hits wait for theirs', () => {
  const ram = ramSession({ dummies: [dummyAt(1500)], tuning: { dummyHp: 1 } });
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
