/** What scripts can do with the ram layer (`window.__wrfDrive.ram()`), for
 * screenshots and checks: headless there is no pointer lock. */
import type { RamState } from '../../../movement/ram/ram_recording';
import type { RamTuning } from '../../../movement/ram/ram_tuning';
import type { Shot } from './cinematic/shot_list';

export interface CinematicReport {
  time: number;
  duration: number;
  shot: Shot['kind'];
  shots: Shot[];
  /** The times of the hits, s. */
  hits: number[];
  paused: boolean;
  ended: boolean;
  /** The camera, UE cm. */
  camera: { x: number; y: number; z: number };
  /** The replay's first difference from the recording (null: none). */
  mismatch: { frame: number; field: string } | null;
}

export interface RamHooks {
  state(): RamState;
  tuning: RamTuning;
  /** The cinematic playing (null: driving). */
  cinematic(): CinematicReport | null;
  playLast(): void;
  playDemo(): Promise<void>;
  pause(on: boolean): void;
  /** Go to a simulated time of the cinematic. */
  seek(time: number): void;
  leave(): void;
}
