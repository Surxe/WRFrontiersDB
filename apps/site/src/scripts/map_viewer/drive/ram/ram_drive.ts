/**
 * The ram bot prototype's layer on drive mode (`ram=1`): it makes the ram
 * session drive mode steps, draws what the prototype adds, and plays runs
 * back as a cinematic. Everything about Ram is invented; drive mode without
 * `ram=1` never loads any of it.
 */
import type * as THREE from 'three';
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
import {
  RamSession,
  type RamHit,
  type RamSetup,
} from '../../../movement/ram/ram_session';
import {
  DEFAULT_TUNING,
  loadCapacity,
  RAM_BODY_SCALE,
  type RamTuning,
} from '../../../movement/ram/ram_tuning';
import type {
  FrameStats,
  MovementSession,
  SessionOptions,
} from '../../../movement/session';
import { ROBOT_CAPSULE } from '../../../movement/rules/tuned_movement';
import {
  checkRecording,
  type DriveRecording,
} from '../../../movement/sim/drive_recording';
import type { DriveContext } from '../drive_mode';
import type { RobotModel } from '../robot_model';
import { CinematicControls } from './cinematic/controls';
import demoUrl from './cinematic/demo_run.json?url';
import { CinematicPlayer, type Legs } from './cinematic/player';
import { captureFrame, type DrawnFrame } from './drawn_frame';
import { loadEnemyModels, type EnemyModel } from './enemy_model';
import { createRamVisual } from './model';
import type { RamHooks } from './ram_hooks';
import { RamHud } from './ram_hud';
import { RamScene } from './ram_scene';
import type { RamVisual } from './ram_visual';
import { storedTuning, TuningPanel } from './tuning_panel';

/** The chassis that gets the larger ram body. */
const RAM_BODY_CHASSIS = 'BP_Module_Helios_Chassis.0';
/** Its chassis, dark under the painted body. */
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

/** The numbers a chassis starts with: the larger Helios, or a stock body
 * whose weight is its LoadCapacity. */
function startingTuning(host: RamHost, chassisId: string): RamTuning {
  if (chassisId === RAM_BODY_CHASSIS) return { ...DEFAULT_TUNING };
  const { moduleId } = parseChassisLevel(host.modules, chassisId, null);
  return {
    ...DEFAULT_TUNING,
    weight: loadCapacity(host.modules, moduleId),
    contactRadius: ROBOT_CAPSULE.radius,
  };
}

export class RamDrive {
  readonly hooks: RamHooks;
  private readonly tuning: RamTuning;
  private readonly bodyScale: number;
  private readonly visual: RamVisual = createRamVisual();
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
    const dummies = placeDummies(
      host.options.collision,
      host.lane.spawn,
      host.lane.yaw
    );
    const models = await loadEnemyModels(
      host.dataRoot,
      dummies.map((d) => d.chassisId)
    );
    return new RamDrive(host, chassisId, dummies, models);
  }

  private constructor(
    private readonly host: RamHost,
    private readonly chassisId: string,
    private readonly dummies: EnemySpec[],
    private readonly models: Map<string, EnemyModel>
  ) {
    const { container } = host.ctx;
    const defaults = startingTuning(host, chassisId);
    this.tuning = storedTuning(chassisId, defaults);
    this.bodyScale = chassisId === RAM_BODY_CHASSIS ? RAM_BODY_SCALE : 1;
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
      bodyScale: this.bodyScale,
      dummies: this.dummies,
    });
    this.scene?.dispose();
    this.scene = this.newScene(this.dummies);
    return this.session.session;
  }

  private newScene(dummies: readonly EnemySpec[]): RamScene {
    const { scene, camera } = this.host.ctx;
    return new RamScene(scene, camera, this.visual, this.models, dummies);
  }

  /** Put the ram body on the larger chassis. */
  dress(model: RobotModel): void {
    if (this.bodyScale === 1) return;
    model.tint(CHASSIS_COLOR);
    model.attach('Torso', this.visual.torso);
    for (const { bone, group } of this.visual.plates) model.attach(bone, group);
  }

  /** How much larger the robot is drawn, standing on `foot`. */
  bodySize(foot: Vec3): { scale: number; about: Vec3 } | undefined {
    return this.bodyScale === 1
      ? undefined
      : { scale: this.bodyScale, about: foot };
  }

  update(frameSeconds: number, input: InputState): FrameStats {
    const result = this.live.update(frameSeconds, input);
    this.recorder?.frame(this.live, result);
    this.hits = result.hits;
    return result.stats;
  }

  draw(frameSeconds: number): void {
    this.scene?.draw(captureFrame(this.live, null), this.hits, frameSeconds);
    this.hits = [];
    this.hud.update(this.live);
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
    this.player = new CinematicPlayer({
      run,
      make: () => this.stageFor(run),
      world: this.host.options.collision as ExactCollisionWorld,
      camera: ctx.camera,
      drawRobot: (frame) => this.drawRobot(frame, run.ram.setup),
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
    this.host.onPlaying(true);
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

  private drawRobot(frame: DrawnFrame, { bodyScale }: RamSetup): void {
    const model = this.host.robotModel();
    if (!model || !frame.pose) return;
    if (frame.bones) model.setBones(frame.bones);
    model.update(frame.pose, undefined, {
      scale: bodyScale,
      about: frame.foot,
    });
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
    this.visual.dispose();
    for (const { whole, chunks } of this.models.values())
      for (const geometry of [whole, ...chunks.map((c) => c.geometry)])
        geometry.dispose();
    this.hud.dispose();
    this.panel.dispose();
  }
}
