/**
 * Ram, the invented core gear of the ram bot prototype: while active it
 * raises the top speed and the robot's contact damages enemies
 * (ram_session.ts). It pushes nothing and adds no acceleration. It sits on
 * WRF's base ability so that the spawn lock and respawns treat it like the
 * others; it belongs to the torso, so any chassis can carry it.
 */
import { f32 } from '../math/vec';
import type { ValueProvenance } from '../placeholders';
import { BaseAbility } from '../rules/abilities/base_ability';
import type { TunedCharacterMovement } from '../rules/tuned_movement';
import { tuningProvenance, type RamTuning } from './ram_tuning';

const HOLDER = 'Ram';

export class RamAbility extends BaseAbility {
  constructor(
    private readonly movement: TunedCharacterMovement,
    readonly tuning: RamTuning
  ) {
    // The durations are read live, in the hooks; this 1 only keeps the base
    // from ending the ability at once.
    super(1, 0);
  }

  tick(deltaSeconds: number): void {
    this.baseTick(f32(deltaSeconds));
    if (this.isActive) this.apply();
  }

  reset(): void {
    this.resetStates();
    this.release();
  }

  /** 0 to 1, for the HUD and the glow. */
  get activeLeft(): number {
    return share(this.remaining, this.tuning.activeSeconds);
  }

  get cooldownLeft(): number {
    return share(this.cooldownRemaining, this.tuning.cooldownSeconds);
  }

  provenance(): ValueProvenance[] {
    return tuningProvenance(this.tuning);
  }

  protected customCanActivate(): boolean {
    return true;
  }

  protected doActivate(): void {}
  protected doDeactivate(): void {}

  protected onActiveStateStarted(): void {
    this.remaining = f32(this.tuning.activeSeconds);
    this.apply();
  }

  protected override onActiveStateEnded(): void {
    super.onActiveStateEnded();
    this.release();
    this.cooldownRemaining = f32(this.tuning.cooldownSeconds);
  }

  private apply(): void {
    const { speedCap, overSpeedBraking } = this.tuning;
    this.movement.maxSpeedChannel.set(HOLDER, {
      type: 'Multiply',
      value: speedCap,
    });
    this.movement.overSpeedBraking = overSpeedBraking;
  }

  private release(): void {
    this.movement.maxSpeedChannel.delete(HOLDER);
    this.movement.overSpeedBraking = 1;
  }
}

const share = (left: number, full: number): number =>
  full > 0 ? Math.min(1, Math.max(0, left / full)) : 0;
