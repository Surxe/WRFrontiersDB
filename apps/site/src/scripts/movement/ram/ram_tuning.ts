/**
 * The ram bot prototype's numbers. All invented (source 'placeholder'), none
 * set by Ethan: every one is a live slider in drive mode
 * (map_viewer/drive/ram/tuning_panel.ts). The object is shared and read
 * live; a recording keeps a copy.
 */
import type { ValueProvenance } from '../placeholders';

export interface RamTuning {
  activeSeconds: number;
  /** From the end of the active time. */
  cooldownSeconds: number;
  /** Multiplies the top speed while active. */
  speedCap: number;
  weight: number;
  damageScale: number;
  damageExponent: number;
  dummyHp: number;
  /** Share of the speed kept after a kill, and after a survivor. */
  keepOnKill: number;
  keepOnHit: number;
  /** The best speed of this long counts. */
  holdSeconds: number;
  /** Share of the speed a glancing wall took that is given back. */
  wallRefund: number;
  /** The ground braking above the cap while active, 1 = the game's. */
  overSpeedBraking: number;
  /** The robot's contact radius against enemies, cm. */
  contactRadius: number;
  /** Limit the Repulsor to its charges (off: unlimited, as drive mode). */
  repulsorCharges: boolean;
  /** Seconds to get one charge back. */
  repulsorRecharge: number;
}

/** Stock Helios's LoadCapacity: the weight the damage is measured against. */
export const REFERENCE_WEIGHT = 49;
/** The chassis under the ram body (a CharacterModule id) and the body's
 * invented weight. */
export const RAM_CHASSIS = 'BP_Module_Tyr_Chassis.0';
export const RAM_BODY_WEIGHT = 60;
/** The game's MaxCharges for the Repulsor. */
export const REPULSOR_CHARGES = 3;

const KMH_PER_CMS = 0.036;

export const DEFAULT_TUNING: RamTuning = {
  activeSeconds: 8,
  cooldownSeconds: 16,
  speedCap: 1.35,
  weight: RAM_BODY_WEIGHT,
  damageScale: 25,
  damageExponent: 1.6,
  dummyHp: 100,
  keepOnKill: 0.95,
  keepOnHit: 0.8,
  holdSeconds: 0.5,
  wallRefund: 0.5,
  overSpeedBraking: 1,
  contactRadius: 600,
  repulsorCharges: false,
  repulsorRecharge: 12,
};

/** `scale x (W / W0) x (v / 100 km/h)^exponent`, `speed` in cm/s. */
export function ramDamage(
  t: Pick<RamTuning, 'weight' | 'damageScale' | 'damageExponent'>,
  speed: number
): number {
  const v = (Math.max(0, speed) * KMH_PER_CMS) / 100;
  return t.damageScale * (t.weight / REFERENCE_WEIGHT) * v ** t.damageExponent;
}

type Raw = Record<string, unknown>;

/** A chassis module's `LoadCapacity` (`Module.json`), the stand-in for its
 * weight: the data has none (`WeightDrain` is 0). */
export function loadCapacity(
  modules: Readonly<Record<string, unknown>>,
  moduleId: string
): number {
  const scalars = (modules[moduleId] as Raw | undefined)?.module_scalars as
    | { levels?: { constants?: Raw } }
    | undefined;
  const value = scalars?.levels?.constants?.LoadCapacity;
  if (typeof value !== 'number')
    throw new Error(`${moduleId}: no LoadCapacity`);
  return value;
}

export function tuningProvenance(t: RamTuning): ValueProvenance[] {
  const invented = (name: string, value: string): ValueProvenance => ({
    name,
    value,
    source: 'placeholder',
    note: 'invented for the ram bot prototype; the game has no such ability',
  });
  return [
    invented(
      'Ram',
      `${t.activeSeconds} s active, ${t.cooldownSeconds} s cooldown from its end; top speed x${t.speedCap}; braking above it x${t.overSpeedBraking}`
    ),
    invented(
      'Ram damage',
      `${t.damageScale} x (${t.weight} / ${REFERENCE_WEIGHT}) x (v / 100 km/h)^${t.damageExponent}, v the best of ${t.holdSeconds} s; dummies have ${t.dummyHp} HP`
    ),
    invented(
      'Ram contact',
      `radius ${Math.round(t.contactRadius)} cm; keeps ${t.keepOnKill} of the speed on a kill, ${t.keepOnHit} on a survivor; a glancing wall gives back ${t.wallRefund}`
    ),
    invented(
      'Repulsor limit',
      t.repulsorCharges
        ? `${REPULSOR_CHARGES} charges, one back every ${t.repulsorRecharge} s`
        : 'none'
    ),
  ];
}
