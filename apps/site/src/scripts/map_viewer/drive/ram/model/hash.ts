/** A fixed pseudo-random number in [0, 1) for a pair of numbers: the model
 * varies its parts and sparks with it, and draws the same every time. */
export function hash(seed: number, index: number): number {
  let h = Math.imul(seed | 0, 0x27d4eb2f) ^ Math.imul(index | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}
