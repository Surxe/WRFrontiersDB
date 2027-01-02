/** The ram bot's finishes. One material wears them all: the color, metalness
 * and roughness are per vertex (surface_material.ts). */
export interface Finish {
  color: number;
  metalness: number;
  roughness: number;
  /** What shows where the finish has worn off an edge. */
  worn?: number;
}

const BARE = 0xb9b2a8;

export const PAINT = {
  /** Oxide red armour. */
  red: { color: 0x7d2817, metalness: 0.35, roughness: 0.48, worn: BARE },
  /** The same paint, older: second skins and undersides. */
  oxblood: { color: 0x4f1c13, metalness: 0.35, roughness: 0.6, worn: 0x8a6a5a },
  /** Blue-grey structural armour. */
  slate: { color: 0x535d66, metalness: 0.5, roughness: 0.5, worn: BARE },
  /** Bare steel: horns, hooves, the lip of the plough. */
  steel: { color: 0xaaa9a6, metalness: 0.85, roughness: 0.36, worn: 0xe2dfd8 },
  /** Burnt steel, near the heat. */
  burnt: { color: 0x6b6159, metalness: 0.85, roughness: 0.42, worn: 0x9a8f84 },
  /** Frame, joints, hoses: what shows between plates. */
  frame: { color: 0x191b1f, metalness: 0.5, roughness: 0.62, worn: 0x3c3f45 },
  /** Piston rods and bolts. */
  chrome: { color: 0xc3c6ca, metalness: 0.9, roughness: 0.3 },
} as const satisfies Record<string, Finish>;
