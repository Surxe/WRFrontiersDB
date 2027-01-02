/** `0x1453d0570`: the six wing plates, by the body's lean, its turning and
 * whether the jets run. */
import { quatRotator, type Quat } from '../../../math/quat';
import type { Posture } from './posture';
import { clamp01, softClamp, softClampTo } from './wheel_math';

/** One side's three plates from the body out, degrees. */
export type WingAngles = readonly [number, number, number];

export class Wings {
  left: WingAngles = [0, 0, 0];
  right: WingAngles = [0, 0, 0];

  constructor(private readonly p: Posture) {}

  reset(): void {
    this.left = [0, 0, 0];
    this.right = [0, 0, 0];
  }

  update(pelvis: Quat, jets: boolean, dt: number): void {
    const { p } = this;
    const v = p.settings.values;
    const lean = quatRotator(pelvis);
    const [byLean, byRate] = v.WingFullInput;
    const pitch = Math.tanh(lean.pitch / byLean);
    const roll = Math.tanh(lean.roll / byLean);
    const turn = Math.tanh(
      p.entry * clamp01(v.WingTurnEntryInfluence) + p.yawRate / byRate
    );
    const open = Math.max(jets ? 1 : 0, clamp01(p.flight));
    const rising = clamp01(-softClamp(p.heave, 1, 0.25));
    const [deploy, lift] = v.WingDeployDegrees;
    const show = clamp01(v.WingPresentationAlpha);
    const plate = (i: number, side: 1 | -1): number => {
      const both =
        pitch * v.WingPitchResponseDegrees[i] +
        (i === 0 ? open * deploy + rising * lift : 0);
      const one =
        turn * v.WingTurnResponseDegrees[i] -
        roll * v.WingRollResponseDegrees[i];
      const soft = v.WingLimitSoftZoneFraction;
      const angle = (both + side * one) * show;
      if (i === 0) return softClampTo(angle, 10, 30, soft);
      return softClamp(angle, i === 1 ? 20 : 10, soft);
    };
    const move = (now: number, to: number): number => {
      const [opening, closing] = v.WingResponseSpeeds;
      const rate =
        now * to < 0
          ? Math.min(opening, closing)
          : Math.abs(to) > Math.abs(now)
            ? opening
            : closing;
      return to + (now - to) * Math.exp(-rate * dt);
    };
    const side = (now: WingAngles, s: 1 | -1): WingAngles => [
      move(now[0], plate(0, s)),
      move(now[1], plate(1, s)),
      move(now[2], plate(2, s)),
    ];
    this.left = side(this.left, 1);
    this.right = side(this.right, -1);
  }
}
