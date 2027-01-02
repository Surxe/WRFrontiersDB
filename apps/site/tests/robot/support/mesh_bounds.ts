import { Box3 } from 'three';
import { isFxMesh } from '../../../src/scripts/robot/model/mesh';
import type { ModuleModel } from '../../../src/types/model';

/** Bounds of the model's (non-FX) mesh vertices in component space, computed
 * from the vertices rather than the stored bounds (which can disagree). Empty
 * when the model has no geometry. */
export function meshBounds(model: ModuleModel): Box3 {
  const bounds = new Box3();
  for (const mesh of model.meshes) {
    if (!isFxMesh(mesh)) bounds.union(new Box3().setFromArray(mesh.verts));
  }
  return bounds;
}
