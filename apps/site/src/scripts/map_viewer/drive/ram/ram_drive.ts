/**
 * The ram bot prototype's layer on drive mode (`ram=1`): it makes the ram
 * session drive mode steps, draws what the prototype adds, and plays runs
 * back as a cinematic. Everything about Ram is invented; drive mode without
 * `ram=1` never loads any of it.
 */
import * as THREE from 'three';
import type { ExactCollisionWorld } from '../../../movement/collision/exact/world';
import { parseChassisLevel } from '../../../movement/data/chassis_level';
import type { InputState } from '../../../movement/input/input_state';
import type { Vec3 } from '../../../movement/math/vec';
import { placeDummies } from '../../../movement/ram/dummies';
import type { EnemySpec } from '../../../movement/ram/enemy';
import {
  captureRam,
  isRamRun,
  RamRecorder,
  type RamRun,
} from '../../../movement/ram/ram_recording';
import { RamSession, type RamHit } from '../../../movement/ram/ram_session';
import {
  DEFAULT_TUNING,
  loadCapacity,
  RAM_CHASSIS,
  type RamTuning,
} from '../../../movement/ram/ram_tuning';
import type {
  FrameStats,
  MovementSession,
  SessionOptions,
} from '../../../movement/session';
import {
  checkRecording,
  type DriveRecording,
} from '../../../movement/sim/drive_recording';
import type { DriveContext } from '../drive_mode';
import type { RobotModel } from '../robot_model';
import { CinematicControls } from './cinematic/controls';
import demoUrl from './cinematic/demo_run.json?url';
import { CinematicLook } from './cinematic/look';
import { CinematicPlayer, type Legs } from './cinematic/player';
import { captureFrame, type DrawnFrame } from './drawn_frame';
import { loadEnemyModel, type EnemyModel } from './enemy_model';
import { MotionFx } from './fx/motion_fx';
import { createRamVisual } from './model';
import type { RamHooks } from './ram_hooks';
import { RamHud } from './ram_hud';
import { RamScene } from './ram_scene';
import type { RamVisual } from './ram_visual';
import { TorsoMount } from './torso_mount';
import { storedTuning, TuningPanel } from './tuning_panel';

/** The chassis's own meshes, dark under the painted armour. */
const CHASSIS_COLOR = 0x4a4f57;

export interface RamHost {
  ctx: DriveContext;
  dataRoot: string;
  mapId: string;
  mode: string | null;
  /** The session options drive mode built. */
  options: SessionOptions;
  modules: Readonly<Record<string, unknown>>;
  /** Where the dummies' lane starts. */
  lane: { spawn: Vec3; yaw: number };
  robotModel(): RobotModel | null;
  legsFor(session: MovementSession): Legs | null;
  /** Stop a recording under way, keeping it as the last run. */
  stopRecording(): void;
  lastRun(): DriveRecording | null;
  onPlaying(on: boolean): void;
  wake(): void;
}

/** The numbers a chassis starts with: the ram body's, or a stock body
 * whose weight is its LoadCapacity. */
function startingTuning(host: RamHost, chassisId: string): RamTuning {
  if (chassisId === RAM_CHASSIS) return { ...DEFAULT_TUNING };
  const { moduleId } = parseChassisLevel(host.modules, chassisId, null);
  return {
    ...DEFAULT_TUNING,
    weight: loadCapacity(host.modules, moduleId),
  };
}

export class RamDrive {
  readonly hooks: RamHooks;
  private readonly tuning: RamTuning;
  private readonly visual: RamVisual = createRamVisual();
  private readonly fx: MotionFx;
  private readonly torso = new TorsoMount();
  private readonly hud: RamHud;
  private readonly panel: TuningPanel;
  private readonly abort = new AbortController();
  private session: RamSession | null = null;
  private scene: RamScene | null = null;
  private recorder: RamRecorder | null = null;
  private hits: RamHit[] = [];
  private player: CinematicPlayer | null = null;
  private controls: CinematicControls | null = null;

  static async load(host: RamHost, chassisId: string): Promise<RamDrive> {
    const dummies = placeDummies(host.options.collision, host.mapId, host.lane);
    const fury = await loadEnemyModel(host.dataRoot);
    return new RamDrive(host, chassisId, dummies, fury);
  }

  private constructor(
    private readonly host: RamHost,
    private readonly chassisId: string,
    private readonly dummies: EnemySpec[],
    private readonly fury: EnemyModel
  ) {
    const { container } = host.ctx;
    this.fx = new MotionFx(host.options.collision, this.visual.nozzles);
    const defaults = startingTuning(host, chassisId);
    this.tuning = storedTuning(chassisId, defaults);
    this.hud = new RamHud(container);
    this.panel = new TuningPanel(container, chassisId, this.tuning, defaults, {
      resetDummies: () => this.resetDummies(),
      playLast: () => this.playLast(),
      playDemo: () => void this.playDemo(),
      loadFile: (file) => void this.playFile(file),
    });
    document.addEventListener('keydown', (event) => this.onKey(event), {
      signal: this.abort.signal,
    });
    this.hooks = {
      state: () => captureRam(this.live),
      tuning: this.tuning,
      cinematic: () => this.player?.report() ?? null,
      playLast: () => this.playLast(),
      playDemo: () => this.playDemo(),
      pause: (on) => this.pause(on),
      seek: (time) => {
        this.player?.seek(time);
        this.host.wake();
      },
      show: (played) => {
        this.player?.show(played);
        this.host.wake();
      },
      leave: () => this.leave(),
    };
  }

  private get live(): RamSession {
    if (!this.session) throw new Error('the ram session has not begun');
    return this.session;
  }

  // ---- Driving ----

  /** The ram session for these options; drive mode reads its movement
   * session and steps it through `update`. */
  begin(options: SessionOptions): MovementSession {
    this.session = new RamSession(options, {
      tuning: this.tuning,
      dummies: this.dummies,
    });
    this.scene?.dispose();
    this.scene = this.newScene(this.dummies);
    return this.session.session;
  }

  private newScene(dummies: readonly EnemySpec[]): RamScene {
    const { scene, camera } = this.host.ctx;
    return new RamScene(
      scene,
      camera,
      this.visual,
      this.fx,
      this.fury,
      dummies
    );
  }

  /** Put the ram body on its chassis. */
  dress(model: RobotModel): void {
    if (this.chassisId !== RAM_CHASSIS) return;
    for (const mesh of model.meshes) {
      mesh.visible = !this.visual.hideChassis;
      if (mesh.material instanceof THREE.MeshStandardMaterial)
        mesh.material.color.setHex(CHASSIS_COLOR);
    }
    this.torso.turning.add(this.visual.torso);
    model.attach('Torso', this.torso.bone);
    for (const { bone, group } of [
      ...this.visual.plates,
      ...this.fx.jets.parts,
    ])
      if (bone === 'Torso') this.torso.turning.add(group);
      else model.attach(bone, group);
  }

  update(frameSeconds: number, input: InputState): FrameStats {
    const result = this.live.update(frameSeconds, input);
    this.recorder?.frame(this.live, result);
    this.hits = result.hits;
    this.scene?.step(this.live, result.hits, frameSeconds);
    return result.stats;
  }

  draw(frameSeconds: number): void {
    const frame = this.turned(captureFrame(this.live, null));
    this.scene?.draw(frame, this.hits, frameSeconds);
    this.hits = [];
    this.hud.update(this.live);
  }

  /** Turn the torso for a frame whose body is posed. */
  private turned(frame: DrawnFrame): DrawnFrame {
    this.torso.update(frame);
    return this.torso.facesForward
      ? frame
      : { ...frame, thrust: { ...frame.thrust, back: 0 } };
  }

  shake(camera: THREE.Camera): void {
    this.scene?.shake(camera);
  }

  respawnAt(location: Vec3, yaw: number): void {
    this.live.respawnAt(location, yaw);
  }

  private resetDummies(): void {
    this.live.resetDummies();
    this.recorder?.reset();
    this.host.wake();
  }

  private onKey(event: KeyboardEvent): void {
    const typing = event.target instanceof HTMLInputElement;
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const actions: Record<string, () => void> = this.player
      ? {
          Space: () => this.pause(!this.player?.paused),
          KeyX: () => this.restart(),
          KeyP: () => this.leave(),
        }
      : {
          KeyX: () => this.resetDummies(),
          KeyP: () => this.playLast(),
        };
    const action = actions[event.code];
    if (!action || (typing && !this.player)) return;
    event.preventDefault();
    action();
  }

  // ---- Recording ----

  startRecording(): void {
    this.recorder = new RamRecorder(this.live.setup);
    this.panel.lock(true);
  }

  /** `run` with the ram part recorded so far. */
  finish(run: DriveRecording): DriveRecording {
    return this.recorder ? { ...run, ram: this.recorder.finish() } : run;
  }

  stopRecording(): void {
    this.recorder = null;
    this.panel.lock(false);
  }

  // ---- The cinematic ----

  get playing(): boolean {
    return this.player !== null;
  }

  playLast(): void {
    if (this.recorder) this.host.stopRecording();
    const run = this.host.lastRun();
    if (run) this.play(run);
    else this.panel.say('No run yet: C starts and stops a recording.');
  }

  async playDemo(): Promise<void> {
    await this.playFrom('The demo', async () => {
      const res = await fetch(demoUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<unknown>;
    });
  }

  private async playFile(file: File): Promise<void> {
    await this.playFrom(
      file.name,
      async () => JSON.parse(await file.text()) as unknown
    );
  }

  private async playFrom(
    name: string,
    read: () => Promise<unknown>
  ): Promise<void> {
    try {
      this.play(checkRecording(await read()));
    } catch (err) {
      console.error(`[ram] ${name}:`, err);
      this.panel.say(
        `${name} does not play: ${err instanceof Error ? err.message : err}`
      );
    }
  }

  private play(run: DriveRecording): void {
    const problem = this.mismatchedPage(run);
    if (problem || !isRamRun(run)) {
      this.panel.say(problem ?? 'That recording has no ram run in it.');
      return;
    }
    this.leave();
    this.panel.say('');
    this.scene?.dispose();
    this.scene = null;
    const { ctx } = this.host;
    // Before the look takes the scene's lights and meshes over.
    this.host.onPlaying(true);
    this.player = new CinematicPlayer({
      run,
      make: () => this.stageFor(run),
      world: this.host.options.collision as ExactCollisionWorld,
      camera: ctx.camera,
      look: new CinematicLook(ctx.renderer, ctx.scene, ctx.camera, ctx.map),
      drawRobot: (frame) => this.drawRobot(frame),
      onMismatch: (frame, field) => {
        const text = `The replay differs from the recording from frame ${frame} (${field}).`;
        console.warn(`[ram] ${text}`);
        this.controls?.warn(text);
      },
    });
    this.controls = new CinematicControls(ctx.container, {
      togglePause: () => this.pause(!this.player?.paused),
      restart: () => this.restart(),
      leave: () => this.leave(),
    });
  }

  /** The page shows one map and one chassis; a run needs its own. */
  private mismatchedPage(run: DriveRecording): string | null {
    const { mapId, mode, chassisId } = run.setup;
    if (mapId !== this.host.mapId || mode !== this.host.mode)
      return `That run is on ${mapId} ${mode ?? ''}: open that map first.`;
    if (chassisId !== this.chassisId)
      return `That run drives ${chassisId}: open it with that chassis.`;
    return null;
  }

  /** A fresh session, legs and scene, as the run was recorded. */
  private stageFor(run: RamRun) {
    const s = run.setup;
    const ram = new RamSession(
      {
        ...this.host.options,
        level: s.level,
        torsoId: s.torsoId,
        cameraRig: s.cameraRig,
        tierOverride: s.tierOverride,
        stepSeconds: s.hz === null ? null : 1 / s.hz,
        capsule: s.capsule,
        spawn: s.spawn.location,
        spawnYaw: s.spawn.yaw,
      },
      structuredClone(run.ram.setup)
    );
    return {
      ram,
      legs: this.host.legsFor(ram.session),
      scene: this.newScene(run.ram.setup.dummies),
    };
  }

  private drawRobot(frame: DrawnFrame): DrawnFrame {
    const model = this.host.robotModel();
    if (!model || !frame.pose) return frame;
    if (frame.bones) model.setBones(frame.bones);
    model.update(frame.pose);
    return this.turned(frame);
  }

  /** Draws one frame of the cinematic; false once it stands still. */
  playFrame(now: number): boolean {
    const { player } = this;
    if (!player) return false;
    player.frame(now);
    this.controls?.show(player.paused, player.ended);
    return !player.paused && !player.ended;
  }

  private pause(on: boolean): void {
    if (!this.player) return;
    this.player.paused = on;
    this.host.wake();
  }

  private restart(): void {
    this.player?.restart();
    this.host.wake();
  }

  private leave(): void {
    if (!this.player) return;
    this.player.dispose();
    this.player = null;
    this.controls?.dispose();
    this.controls = null;
    this.scene = this.newScene(this.dummies);
    this.host.onPlaying(false);
  }

  dispose(): void {
    this.player?.dispose();
    this.controls?.dispose();
    this.abort.abort();
    this.scene?.dispose();
    this.fx.dispose();
    this.visual.dispose();
    for (const { geometry } of [
      { geometry: this.fury.whole },
      ...this.fury.chunks,
    ])
      geometry.dispose();
    this.hud.dispose();
    this.panel.dispose();
  }
}
