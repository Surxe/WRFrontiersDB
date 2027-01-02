/** What one rigid part of the ram bot is built into. */
import type { Vec3 } from '../../../../../types/model';
import { Lights, Solids, Strips } from './kit';

export interface Build {
  solids: Solids;
  /** Seams over the body. */
  seams: Strips;
  /** The prow's lines, hotter than the seams. */
  edges: Strips;
  /** Steel heating up with the charge. */
  heat: Lights;
}

export const newBuild = (inside: Vec3): Build => ({
  solids: new Solids(inside),
  seams: new Strips(),
  edges: new Strips(),
  heat: new Lights(),
});
