/**
 * The fuel gameplay resource: one `FSGameplayResource` entry of type Fuel in
 * WRF's `USResourceComponent` (`ASCharacter+0x1040`; findings step 5).
 *
 * - Its maximum is the chassis's `FuelCapacity` at its level, not
 *   BP_Character's `MaxValue` (D29: measured in the firing range, F1; the
 *   native writer is unread).
 * - Starts full (`BeginPlay` `0x14567fe20`: `Value = MaxValue`).
 * - Regenerates a flat `RegenPerSecond` per second through its
 *   `RegenPerSecondChannel` (the entry's `+0x10`; the talent Gas Guzzler)
 *   unless a regen blocker is held (`0x14568de30`). The Jump Jet holds one in Jump and Fly;
 *   the dash (session 5) holds one too.
 * - Every add clamps to [0, MaxValue] (`0x14567cd90`); the native adds never
 *   change the maximum (`bAdjustMax` false at all 15 call sites); the talent
 *   Superefficiency does.
 *
 * `FSGameplayResource`'s values are `float`s, so the arithmetic is float32.
 */
import { f32 } from '../math/vec';
import { Blockers } from './blockers';
import { FloatChannel } from './stat_channel';

const clamp = (x: number, lo: number, hi: number): number =>
  x < lo ? lo : x < hi ? x : hi;

export class GameplayResource {
  value: number;
  maxValue: number;
  readonly regenPerSecond: number;
  readonly regenBlockers = new Blockers();
  /** `RegenPerSecondChannel`. */
  readonly regenChannel = new FloatChannel();
  /** The maximum a new robot starts with. */
  private readonly capacity: number;

  constructor(maxValue: number, regenPerSecond: number) {
    this.capacity = f32(maxValue);
    this.maxValue = this.capacity;
    this.regenPerSecond = f32(regenPerSecond);
    this.value = this.maxValue;
  }

  /** Entry add (`0x14567cd90`): optionally move the maximum, then clamp
   * the value into [0, MaxValue]. */
  add(amount: number, adjustMax = false): void {
    const a = f32(amount);
    if (adjustMax) this.maxValue = f32(Math.max(0, f32(this.maxValue + a)));
    this.value = f32(clamp(f32(this.value + a), 0, this.maxValue));
  }

  /** The regeneration tick (`0x14568de30`), once per movement update with
   * the update's time. */
  regenerate(deltaSeconds: number): void {
    if (this.regenBlockers.active) return;
    const rate = this.regenChannel.apply(this.regenPerSecond);
    const gain = f32(rate * f32(deltaSeconds));
    this.value = f32(clamp(f32(this.value + gain), 0, this.maxValue));
  }

  /** A new robot: its own maximum, full, no blockers. */
  reset(): void {
    this.regenBlockers.clear();
    this.maxValue = this.capacity;
    this.value = this.maxValue;
  }

  get ratio(): number {
    return this.maxValue > 0 ? this.value / this.maxValue : 0;
  }
}
