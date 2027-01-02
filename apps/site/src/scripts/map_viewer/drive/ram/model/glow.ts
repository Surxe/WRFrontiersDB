/**
 * The ram bot's light: eases on with the ability, heats from orange toward
 * white with the charge, flashes on hits, and gives one dim pulse when the
 * ability is ready again.
 */
import * as THREE from 'three';
import type { RamVisualState } from '../ram_visual';

/** Time constants, seconds. */
const LIT_TAU = 0.11;
const CHARGE_TAU = 0.12;
const FLASH_TAU = 0.16;
const READY_PULSE = 0.8;
const READY_LEVEL = 0.2;
const MAX_FLASH = 2.5;

/** Linear RGB by heat: 0 at rest, 1 at full charge, 2 past it. */
const RAMP: readonly THREE.Color[] = [
  new THREE.Color(1, 0.13, 0.008),
  new THREE.Color(1, 0.33, 0.045),
  new THREE.Color(1, 0.78, 0.45),
  new THREE.Color(1, 0.95, 0.85),
];

function rampColor(heat: number, out: THREE.Color): THREE.Color {
  const at = THREE.MathUtils.clamp(heat, 0, RAMP.length - 1);
  const i = Math.min(Math.floor(at), RAMP.length - 2);
  return out.lerpColors(RAMP[i], RAMP[i + 1], at - i);
}

/** `value` eased toward `target` over `seconds`. */
const ease = (
  value: number,
  target: number,
  tau: number,
  seconds: number
): number => target + (value - target) * Math.exp(-seconds / tau);

const core = (): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({
    color: 0x1a1512,
    roughness: 0.5,
    side: THREE.DoubleSide,
  });

const additive = (): THREE.MeshBasicMaterial =>
  new THREE.MeshBasicMaterial({
    color: 0x000000,
    vertexColors: true,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });

export class Glow {
  readonly seamCore = core();
  readonly seamHalo = additive();
  readonly edgeCore = core();
  readonly edgeHalo = additive();
  /** Laid over the steel, not added to it: hot metal loses its own color. */
  readonly heat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private lit = 0;
  private charge = 0;
  private flash = 0;
  /** Seconds into the ready pulse; past its length when there is none. */
  private ready = READY_PULSE;
  private coolingDown = false;
  private readonly color = new THREE.Color();

  update(state: RamVisualState, seconds: number): void {
    this.lit = ease(this.lit, state.active ? 1 : 0, LIT_TAU, seconds);
    this.charge = ease(
      this.charge,
      state.active ? state.charge : 0,
      CHARGE_TAU,
      seconds
    );
    this.flash = ease(this.flash, 0, FLASH_TAU, seconds);
    for (const { strength, killed } of state.hits) {
      this.flash = Math.min(
        MAX_FLASH,
        this.flash + 0.7 + strength * 1.2 + (killed ? 0.8 : 0)
      );
    }
    if (state.cooldownLeft > 0) this.coolingDown = true;
    else if (this.coolingDown) {
      this.coolingDown = false;
      this.ready = 0;
    }
    this.ready = Math.min(READY_PULSE, this.ready + seconds);
    this.paint();
  }

  private paint(): void {
    const pulse =
      Math.sin((this.ready / READY_PULSE) * Math.PI) ** 2 * READY_LEVEL;
    const level = Math.max(this.lit, pulse);
    const { charge, flash } = this;
    rampColor(charge * 0.8 + flash * 0.5, this.color);
    const bright = level * (0.8 + charge * 0.35) + flash * 0.6;
    this.seamCore.emissive.copy(this.color).multiplyScalar(bright);
    this.seamHalo.color
      .copy(this.color)
      .multiplyScalar(level * (0.3 + charge * 0.3) + flash * 0.35);
    // The prow runs hotter than the seams.
    rampColor(charge * 1.15 + flash * 0.7, this.color);
    this.edgeCore.emissive.copy(this.color).multiplyScalar(bright * 1.15);
    this.edgeHalo.color
      .copy(this.color)
      .multiplyScalar(level * (0.35 + charge * 0.35) + flash * 0.45);
    // Steel glows red long before it glows orange.
    rampColor(charge * 0.85 - 0.45 + flash * 0.5, this.heat.color);
    this.heat.opacity = Math.min(
      1,
      this.lit * charge ** 1.3 * 0.8 + flash * 0.3
    );
  }

  dispose(): void {
    for (const material of [
      this.seamCore,
      this.seamHalo,
      this.edgeCore,
      this.edgeHalo,
      this.heat,
    ]) {
      material.dispose();
    }
  }
}
