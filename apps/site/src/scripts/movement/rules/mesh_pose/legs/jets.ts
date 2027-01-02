/**
 * The jets, as the legs read them (`+0x2588`): on or off, set and cleared by
 * the abilities' broadcasts, by the jump's burst and by the end of its entry
 * (findings/legs-jets-2027-01-01.md section 1). While they run, a hanging
 * foot faces away from the push and shakes, and the rigs get their `Spread`.
 */
import { f32 } from '../../../math/vec';

export class LegJets {
  on = false;
  /** Time since the last burst, s (`+0x33b0` is the time of it). */
  sinceBurst = Infinity;
  /** Changes the game queues (`+0x3a0`) and applies after the frame's pose
   * (`0x14539eb40`, from `NativePostEvaluateAnimation`). */
  private queued: boolean[] = [];

  reset(): void {
    this.on = false;
    this.sinceBurst = Infinity;
    this.queued = [];
  }

  /** An ability's broadcast: at once (`0x1453a33d0`, `0x1453a3340`). */
  set(on: boolean): void {
    this.on = on;
  }

  /** A jump's start (`0x14538c2c0`) and its entry's end (`0x14537f290`):
   * seen from the next update. */
  setLater(on: boolean): void {
    this.queued.push(on);
  }

  /** A jump's burst (`0x1453bed60`): at once. */
  burst(): void {
    this.on = true;
    this.sinceBurst = 0;
  }

  advance(dt: number): void {
    this.sinceBurst = f32(this.sinceBurst + dt);
  }

  applyQueued(): void {
    for (const on of this.queued) this.on = on;
    this.queued = [];
  }
}
