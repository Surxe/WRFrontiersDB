/** Mesh classification, for scene building. */
import type { ModelMesh } from '../../../types/model';

/** Cosmetic FX/effect mesh components (SK_*_Effect / *_FX) are separate
 * "Effect" components in the module BP, not the visible body: in-game they
 * show only as VFX, so they are excluded from the rendered model. */
export function isFxMesh(mesh: ModelMesh): boolean {
  const asset = mesh.asset.toLowerCase();
  return asset.includes('effect') || asset.includes('fx');
}
