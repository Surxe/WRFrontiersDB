/** The Repulsor's charges, for judging the ram combo fairly: the game has
 * 3, drive mode has no limit. Off unless the tuning says so. */
import type { ShotLimit } from '../rules/abilities/repulsor';
import { REPULSOR_CHARGES, type RamTuning } from './ram_tuning';

export class RepulsorCharges implements ShotLimit {
  left = REPULSOR_CHARGES;
  /** Seconds towards the next charge. */
  private waited = 0;

  constructor(private readonly tuning: RamTuning) {}

  get ready(): boolean {
    return !this.tuning.repulsorCharges || this.left > 0;
  }

  spend(): void {
    if (this.tuning.repulsorCharges) this.left--;
  }

  tick(dt: number): void {
    if (!this.tuning.repulsorCharges || this.left >= REPULSOR_CHARGES) {
      this.waited = 0;
      if (!this.tuning.repulsorCharges) this.left = REPULSOR_CHARGES;
      return;
    }
    this.waited += dt;
    if (this.waited < this.tuning.repulsorRecharge) return;
    this.waited = 0;
    this.left++;
  }

  reset(): void {
    this.left = REPULSOR_CHARGES;
    this.waited = 0;
  }
}
