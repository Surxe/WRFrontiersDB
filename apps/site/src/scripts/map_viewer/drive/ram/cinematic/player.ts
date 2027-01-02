/**
 * Plays a recorded run as a film: a new ram session fed the recorded frames,
 * drawn on the playback's own clock. In slow motion the clock falls between
 * two simulated frames and everything drawn is interpolated. The gameplay
 * camera still runs inside the session (the aim is traced from it); only the
 * drawn camera is the director's.
 */
import * as THREE from 'three';
import { ueDirection } from '../../../../viewer3d/stage';
import type { Transform } from '../../../../movement/math/transform';
import type { CollisionWorld } from '../../../../movement/collision/world';
import { size, sub } from '../../../../movement/math/vec';
import { RamReplay, type RamRun } from '../../../../movement/ram/ram_recording';
import type { RamHit, RamSession } from '../../../../movement/ram/ram_session';
import { blendFrames, captureFrame, type DrawnFrame } from '../drawn_frame';
import type { CinematicReport } from '../ram_hooks';
import type { RamScene } from '../ram_scene';
import { CameraDirector, type CameraPose } from './cameras';
import type { CinematicLook } from './look';
import { Clock, playbackRate, shotList, type Shot } from './shot_list';
import { readTimeline, type Timeline } from './timeline';

/** Two browsers' engines differ in the last bits of sin, cos and the like:
 * up to this, relative, is the same run. */
const TOLERANCE = 1e-6;
/** A stalled page does not skip ahead, s. */
const MAX_STEP = 0.1;
/** Seconds of playback. */
const FADE_IN = 0.5;
const FADE_OUT = 0.8;
const JOLT_SECONDS = 0.55;

export interface Legs {
  update(dt: number): readonly Transform[];
  reset(): void;
}

export interface PlayerSetup {
  run: RamRun;
  /** A fresh session for the run, its legs, and its scene. */
  make(): { ram: RamSession; legs: Legs | null; scene: RamScene };
  world: CollisionWorld;
  camera: THREE.PerspectiveCamera;
  look: CinematicLook;
  /** Draw the robot itself; the frame as the rest is to draw it. */
  drawRobot(frame: DrawnFrame): DrawnFrame;
  onMismatch(frame: number, field: string): void;
}

export class CinematicPlayer {
  readonly timeline: Timeline;
  readonly shots: Shot[];
  paused = false;
  private readonly clock: Clock;
  private readonly director: CameraDirector;
  /** What shakes the camera: when (playback, s), where and how hard. */
  private readonly jolts: { at: number; time: number; strength: number }[];
  private stage!: ReturnType<PlayerSetup['make']>;
  private replay!: RamReplay;
  private previous!: DrawnFrame;
  private current!: DrawnFrame;
  /** Hits of simulated frames the drawn clock has not reached. */
  private waiting: { time: number; hit: RamHit }[] = [];
  /** Seconds of playback shown. */
  private played = 0;
  private time = 0;
  private drawnTime = 0;
  private last: number | null = null;
  private warned = false;
  private pose: CameraPose | null = null;

  constructor(private readonly setup: PlayerSetup) {
    this.timeline = readTimeline(setup.run);
    this.shots = shotList(this.timeline);
    const from = this.shots[0]?.from ?? 0;
    const to = this.shots.at(-1)?.to ?? 0;
    this.clock = new Clock(playbackRate(this.timeline, this.shots), from, to);
    this.director = new CameraDirector(
      setup.world,
      this.timeline,
      this.shots,
      this.clock
    );
    const { blasts, launches, hits } = this.timeline;
    this.jolts = [
      ...blasts.map((time) => ({ time, strength: 0.8 })),
      ...launches.map(({ time, airborne }) => ({
        time: time + airborne,
        strength: 0.6,
      })),
      ...hits.map(({ time }) => ({ time, strength: 1.4 })),
    ].map((jolt) => ({ ...jolt, at: this.clock.played(jolt.time) }));
    this.begin(0);
  }

  get ended(): boolean {
    return this.played >= this.clock.length;
  }

  restart(): void {
    this.paused = false;
    this.show(0);
  }

  /** Go to a simulated time. */
  seek(time: number): void {
    this.show(this.clock.played(time));
  }

  /** Go to a moment of the playback, s. */
  show(played: number): void {
    const to = Math.min(this.clock.length, Math.max(0, played));
    if (to < this.played) {
      this.stage.scene.dispose();
      this.begin(to);
    } else this.played = to;
  }

  /** A new session, run up to there without drawing. */
  private begin(played: number): void {
    this.stage = this.setup.make();
    const { ram, legs } = this.stage;
    this.replay = new RamReplay(ram, this.setup.run, TOLERANCE, () =>
      legs?.reset()
    );
    this.previous = this.current = captureFrame(ram, null);
    this.waiting = [];
    this.played = played;
    this.time = this.drawnTime = this.clock.simulated(played);
    this.last = null;
    this.advance();
    // What landed before the start is over.
    this.waiting = this.waiting.filter((w) => w.time > this.time);
  }

  /** Simulate until the clock lies between two frames. */
  private advance(): void {
    const { ram, legs, scene } = this.stage;
    while (this.current.time < this.time && !this.replay.done) {
      const { hits, dt } = this.replay.step();
      if (ram.time === this.current.time) continue;
      this.previous = this.current;
      this.current = captureFrame(ram, legs?.update(dt) ?? null);
      scene.step(ram, hits, dt);
      for (const hit of hits) this.waiting.push({ time: ram.time, hit });
    }
    const { mismatch } = this.replay;
    if (!mismatch || this.warned) return;
    this.warned = true;
    this.setup.onMismatch(mismatch.frame, mismatch.field);
  }

  /** One drawn frame; `now` in ms. */
  frame(now: number): void {
    const real =
      this.last === null ? 0 : Math.min(MAX_STEP, (now - this.last) / 1000);
    this.last = now;
    if (!this.paused)
      this.played = Math.min(this.clock.length, this.played + real);
    this.time = this.clock.simulated(this.played);
    this.advance();
    const span = this.current.time - this.previous.time;
    const k = span > 0 ? (this.time - this.previous.time) / span : 1;
    const drawn = this.setup.drawRobot(
      blendFrames(this.previous, this.current, Math.min(1, Math.max(0, k)))
    );
    const landed = this.waiting.filter((w) => w.time <= this.time);
    this.waiting = this.waiting.filter((w) => w.time > this.time);
    this.pose = this.director.pose(this.shotIndex, this.played);
    this.placeCamera(this.pose);
    this.stage.scene.draw(
      drawn,
      landed.map((w) => w.hit),
      this.time - this.drawnTime
    );
    this.drawnTime = this.time;
    this.render(drawn);
  }

  private render(drawn: DrawnFrame): void {
    const { look } = this.setup;
    const { centre } = drawn;
    const last = this.timeline.hits
      .filter((hit) => hit.time <= this.time)
      .at(-1);
    const since = last ? this.played - this.clock.played(last.time) : Infinity;
    const left = this.clock.length - this.played;
    look.render({
      subject: ueDirection([centre.x, centre.y, centre.z]),
      glow: drawn.ram.active ? 0.6 + 0.4 * Math.min(1.5, drawn.ram.charge) : 0,
      burst: last && {
        at: ueDirection([last.point.x, last.point.y, last.point.z]),
        strength: Math.exp(-since / 0.3),
      },
      time: this.played,
      rush: this.pose?.rush ?? 0,
      flash: 0.4 * Math.exp(-since / 0.05),
      fade:
        1 -
        Math.min(1, this.played / FADE_IN) *
          Math.min(1, Math.max(0, left / FADE_OUT)),
    });
  }

  private placeCamera(pose: CameraPose): void {
    const { camera } = this.setup;
    if (camera.fov !== pose.fov) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
    }
    const { location, target } = pose;
    camera.up.set(0, 1, 0);
    camera.position.copy(ueDirection([location.x, location.y, location.z]));
    camera.lookAt(ueDirection([target.x, target.y, target.z]));
    camera.rotateZ(THREE.MathUtils.degToRad(pose.roll));
    // A hand on the camera, and the jolts that reach it.
    let jolt = 0;
    for (const { at, time, strength } of this.jolts) {
      const since = this.played - at;
      if (since < 0 || since > JOLT_SECONDS) continue;
      const far = size(sub(this.timeline.robotAt(time), location));
      jolt +=
        strength * (1 - since / JOLT_SECONDS) ** 2 * Math.min(1, 3500 / far);
    }
    const t = this.played;
    const sway = (a: number, b: number, c: number): number =>
      Math.sin(t * a) * 0.5 +
      Math.sin(t * b + 1.7) * 0.3 +
      Math.sin(t * c + 4) * 0.2;
    const steady = 0.0022;
    camera.rotateX(
      steady * sway(1.9, 3.1, 5.3) + 0.013 * jolt * Math.sin(t * 61)
    );
    camera.rotateY(
      steady * sway(1.6, 2.7, 4.7) + 0.011 * jolt * Math.sin(t * 53 + 1)
    );
    camera.rotateZ(0.016 * jolt * Math.sin(t * 47 + 2));
  }

  private get shotIndex(): number {
    const at = this.shots.findIndex((s) => this.time < s.to);
    return at < 0 ? this.shots.length - 1 : at;
  }

  report(): CinematicReport {
    return {
      time: this.time,
      played: this.played,
      length: this.clock.length,
      shot: this.shots[this.shotIndex].kind,
      shots: this.shots,
      hits: this.timeline.hits.map((h) => h.time),
      paused: this.paused,
      ended: this.ended,
      camera: { ...(this.pose?.location ?? this.current.centre) },
      mismatch: this.replay.mismatch,
    };
  }

  dispose(): void {
    this.stage.scene.dispose();
    this.setup.look.dispose();
  }
}
