/**
 * What a drive recording keeps of a ram run, beside the movement's own
 * frames (sim/drive_recording.ts): the setup with its tuning, the dummies'
 * resets, the hits and the state after each frame. `RamReplay` feeds it to
 * a new session and compares.
 */
import type { Vec3 } from '../math/vec';
import {
  captureState,
  type DriveRecording,
  type RecordedState,
} from '../sim/drive_recording';
import type { RamFrame, RamHit, RamSession, RamSetup } from './ram_session';

export interface RamState {
  ability: string;
  remaining: number;
  cooldown: number;
  held: number;
  charges: number;
  enemies: { location: Vec3; hp: number }[];
}

export interface RamRecording {
  setup: RamSetup;
  /** The dummies were reset before these frames. */
  resets: number[];
  hits: (RamHit & { frame: number })[];
  /** After each frame, as many as the drive recording's frames. */
  states: RamState[];
}

/** A recording that has a ram run. */
export type RamRun = DriveRecording & { ram: RamRecording };

export const isRamRun = (r: DriveRecording): r is RamRun => !!r.ram;

export function captureRam(ram: RamSession): RamState {
  return {
    ability: ram.ability.state,
    remaining: ram.ability.remaining,
    cooldown: ram.ability.cooldownRemaining,
    held: ram.heldSpeed,
    charges: ram.charges.left,
    enemies: ram.enemies.map(({ location, hp }) => ({
      location: { ...location },
      hp,
    })),
  };
}

/** Collects the ram part while the run recorder records. */
export class RamRecorder {
  private readonly run: RamRecording;

  constructor(setup: RamSetup) {
    this.run = {
      setup: structuredClone(setup),
      resets: [],
      hits: [],
      states: [],
    };
  }

  reset(): void {
    this.run.resets.push(this.run.states.length);
  }

  frame(ram: RamSession, { hits }: RamFrame): void {
    const frame = this.run.states.length;
    this.run.hits.push(...hits.map((hit) => ({ ...hit, frame })));
    this.run.states.push(captureRam(ram));
  }

  finish(): RamRecording {
    return this.run;
  }
}

/** Where two values first differ, as a path, or null. Numbers within `tol`
 * of each other, relative (to at least 1), agree. */
export function firstDifference(
  a: unknown,
  b: unknown,
  tol: number,
  at = ''
): string | null {
  if (Object.is(a, b)) return null;
  if (typeof a === 'number' && typeof b === 'number')
    return Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b))
      ? null
      : at;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return at;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const found = firstDifference(
      (a as Record<string, unknown>)[key],
      (b as Record<string, unknown>)[key],
      tol,
      at ? `${at}.${key}` : key
    );
    if (found !== null) return found;
  }
  return null;
}

export interface ReplayedFrame extends RamFrame {
  index: number;
  dt: number;
  state: RecordedState;
}

/** Steps a new session through a recorded run. */
export class RamReplay {
  /** Frames replayed. */
  next = 0;
  /** The first frame that differed from the recording, and how. */
  mismatch: { frame: number; field: string } | null = null;
  private nextEvent = 0;
  private nextReset = 0;

  constructor(
    /** A fresh session built from the run's setup. */
    readonly ram: RamSession,
    readonly run: RamRun,
    /** Float noise between two browsers' engines is not a difference. */
    private readonly tolerance: number,
    private readonly onRespawn: () => void = () => {}
  ) {}

  get done(): boolean {
    return this.next >= this.run.frames.length;
  }

  step(): ReplayedFrame {
    const { ram, run, next: index } = this;
    const { session } = ram;
    this.applyEvents(index);
    const { dt, input, state: recorded } = run.frames[index];
    if (run.setup.fullFuel)
      session.robot.fuel.value = session.robot.fuel.maxValue;
    const result = ram.update(dt, input);
    const state = captureState(session, result.stats);
    this.mismatch ??= this.compare(
      index,
      [state, captureRam(ram)],
      [recorded, run.ram.states[index]]
    );
    this.next++;
    return { ...result, index, dt, state };
  }

  private applyEvents(frame: number): void {
    const { events, ram } = this.run;
    const { session } = this.ram;
    for (; events[this.nextEvent]?.frame <= frame; this.nextEvent++) {
      const event = events[this.nextEvent];
      switch (event.kind) {
        case 'respawn':
          this.ram.respawnAt(event.location, event.yaw);
          this.onRespawn();
          break;
        case 'tier':
          session.setTierOverride(event.index);
          break;
        case 'shoulder':
          session.swapShoulder();
          break;
        case 'rig':
          session.setCameraRig(event.rig);
      }
    }
    for (; ram.resets[this.nextReset] <= frame; this.nextReset++)
      this.ram.resetDummies();
  }

  private compare(frame: number, mine: unknown[], recorded: unknown[]) {
    const field = firstDifference(mine, recorded, this.tolerance);
    return field === null ? null : { frame, field };
  }
}
