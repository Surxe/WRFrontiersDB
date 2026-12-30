/**
 * Mount resolution: the world transform of every module in a module list (a
 * preset's, or a flattened build's; see build/graph.ts `toPresetModules`):
 *
 *   world(module) = world(parent) · socketFrame(parent, socketName)
 *                   · T(adapterOffset)
 *
 * No weapon is rotated by its mount, and no hardpoint needs a correction (see
 * docs/weapon_mount_findings.md and the model-correction skill).
 */
import { Matrix4, Vector3 } from 'three';
import { boneWorlds, multiply, rotatorMatrix, translationMatrix } from './math';
import { meshBounds } from './mesh';
import { kindOfModule } from '../build/classify';
import { refToId } from '../../../utils/object_reference';
import {
  LEFT_SOCKET_SUFFIX,
  RIGHT_SOCKET_SUFFIX,
  TORSO_MOUNT_BONE,
  TORSO_SOCKET,
} from '../../../utils/constants';
import type { RobotTables } from '../data';
import type { CharacterPresetModule } from '../../../types/character_preset';
import type {
  Adapter,
  AdapterMountWay,
  ModelMesh,
  ModuleModel,
} from '../../../types/model';

/** The tables mount resolution reads. */
export type MountTables = Pick<
  RobotTables,
  'modules' | 'moduleTypes' | 'characterModules'
>;

/** Loaded models by CharacterModule id. */
export type ModelLookup = ReadonlyMap<string, ModuleModel>;

export type Side = 'left' | 'right';

/** Where one entry of a module list sits in the world. */
export interface ModulePlacement {
  moduleId: string;
  /** CharacterModule id of the model drawn for it (null: none exported). */
  modelId: string | null;
  socketName: string;
  /** Index of the parent entry, or -1 for the chassis. */
  parentIndex: number;
  world: Matrix4;
  /** The part joining a weapon to its hardpoint (null: no weapon, or its mesh
   * is not in the data). */
  adapter: PlacedMesh | null;
}

export interface PlacedMesh {
  mesh: ModelMesh;
  world: Matrix4;
}

/** The side a per-side socket name (`Shoulder_L` / `Shoulder_R`) implies. */
export function socketSide(socketName: string): Side | null {
  if (socketName.endsWith(LEFT_SOCKET_SUFFIX)) return 'left';
  if (socketName.endsWith(RIGHT_SOCKET_SUFFIX)) return 'right';
  return null;
}

const SIDE_MOUNT_WAY = { left: 'Left', right: 'Right' } as const;

/** A module's exported CharacterModules (models), with their mount ways. */
function exportedModels(
  moduleId: string,
  tables: Pick<MountTables, 'modules' | 'characterModules'>
): { way: string; id: string }[] {
  const mounts = tables.modules[moduleId]?.character_module_mounts ?? [];
  return mounts
    .map((mount) => ({
      way: mount.mount,
      id: refToId(mount.character_module_ref),
    }))
    .filter(({ id }) => id in tables.characterModules);
}

/**
 * The CharacterModule (model) a module renders as: the one for `side` when
 * the module has per-side models (shoulders; a few weapons), else its first
 * exported one. Null when none was exported.
 */
export function modelIdForModule(
  moduleId: string,
  tables: Pick<MountTables, 'modules' | 'characterModules'>,
  side: Side | null
): string | null {
  const exported = exportedModels(moduleId, tables);
  const wanted = side ? SIDE_MOUNT_WAY[side] : null;
  return (
    (exported.find(({ way }) => way === wanted) ?? exported[0])?.id ?? null
  );
}

/** A weapon's mount side: its parent shoulder's socket side. */
function parentSide(
  list: readonly CharacterPresetModule[],
  entry: CharacterPresetModule
): Side | null {
  const parent = list[entry.parent_socket_index];
  return parent ? socketSide(parent.socket_name) : null;
}

/** The model an entry of `list` renders as: a weapon's by its shoulder's
 * side, any other module's by the side its own socket implies. */
function renderModelId(
  list: readonly CharacterPresetModule[],
  entry: CharacterPresetModule,
  tables: MountTables
): string | null {
  const moduleId = refToId(entry.module_ref);
  const side =
    kindOfModule(moduleId, tables) === 'weapon'
      ? parentSide(list, entry)
      : socketSide(entry.socket_name);
  return modelIdForModule(moduleId, tables, side);
}

/** World matrix of a mount bone in the parent's MESH (component) space. Some
 * exported skeletons bake the module's mount height into the root bone while
 * the mesh stays root-relative; using the baked (full) bone world for a child
 * mount then re-adds that height at every chain level (shoulders 2x, weapons
 * 3x). Pick whichever of the full or root-at-origin bone world lands inside
 * the parent mesh -- the space the child must align with. */
function mountBoneFrame(model: ModuleModel, boneName: string): Matrix4 | null {
  const index = model.bones.findIndex((bone) => bone.name === boneName);
  if (index < 0) return null;
  const full = boneWorlds(model.bones)[index];
  const bounds = meshBounds(model);
  if (bounds.isEmpty()) return full;
  const atOrigin = boneWorlds(model.bones, true)[index];
  const distance = (m: Matrix4): number =>
    bounds.distanceToPoint(new Vector3().setFromMatrixPosition(m));
  return distance(atOrigin) < distance(full) ? atOrigin : full;
}

/** Frame of the socket a child mounts into, in the parent model's space. */
function socketFrame(model: ModuleModel, socketName: string): Matrix4 | null {
  // The torso mounts at the chassis's `Root` socket, but attaches to its
  // `Torso` bone (see TORSO_MOUNT_BONE).
  const boneName = socketName === TORSO_SOCKET ? TORSO_MOUNT_BONE : socketName;
  const socket = model.sockets.find((s) => s.name === boneName);
  if (socket) return rotatorMatrix(socket.rot, socket.loc);
  return mountBoneFrame(model, boneName);
}

/** The mount way of the socket `entry` sits in: the socket's own, with
 * `Inherited` (or none declared) resolving to its shoulder's side. */
function socketMountWay(
  list: readonly CharacterPresetModule[],
  entry: CharacterPresetModule,
  tables: MountTables
): AdapterMountWay {
  const parent = list[entry.parent_socket_index];
  const declared = parent
    ? tables.modules[refToId(parent.module_ref)]?.sockets?.find(
        ({ name }) => name === entry.socket_name
      )?.mount_way
    : undefined;
  if (declared === 'Left' || declared === 'Right' || declared === 'Standard') {
    return declared;
  }
  const side = parentSide(list, entry);
  return side ? SIDE_MOUNT_WAY[side] : 'Standard';
}

/**
 * The adapter a weapon mounts with in a socket of mount way `way`: its own for
 * that way, else the Standard one. The adapter sits on the hardpoint, and the
 * weapon at the adapter's offset from there, upright on every mount; a side
 * adapter holds it out beside the shoulder.
 */
function weaponAdapter(
  model: ModuleModel | undefined,
  way: AdapterMountWay
): Adapter | undefined {
  const adapterFor = (wanted: AdapterMountWay) =>
    model?.adapters.find(
      ({ mount_way, offset }) => mount_way === wanted && offset
    );
  return adapterFor(way) ?? adapterFor('Standard');
}

/** The model id of every entry of `list`: load these before
 * {@link placeModules}. */
export function requiredModelIds(
  list: readonly CharacterPresetModule[],
  tables: MountTables
): Set<string> {
  const ids = list.map((entry) => renderModelId(list, entry, tables));
  return new Set(ids.filter((id) => id !== null));
}

/**
 * Place every entry of a module list (parents before children). Socket frames
 * come from the parent's model, so load {@link requiredModelIds} first; an
 * entry whose parent model is missing sits at its parent's origin.
 */
export function placeModules(
  list: readonly CharacterPresetModule[],
  tables: MountTables,
  models: ModelLookup
): ModulePlacement[] {
  const renderModel = list.map((entry) => renderModelId(list, entry, tables));
  const worlds: Matrix4[] = [];
  const adapters: (PlacedMesh | null)[] = list.map(() => null);
  for (const [i, entry] of list.entries()) {
    const parent = entry.parent_socket_index;
    if (parent < 0) {
      worlds.push(new Matrix4());
      continue;
    }
    const parentModelId = renderModel[parent];
    const parentModel = parentModelId ? models.get(parentModelId) : undefined;
    const socket =
      (parentModel && socketFrame(parentModel, entry.socket_name)) ??
      new Matrix4();
    let world = multiply(worlds[parent], socket);
    if (kindOfModule(refToId(entry.module_ref), tables) === 'weapon') {
      const modelId = renderModel[i];
      const adapter = weaponAdapter(
        modelId ? models.get(modelId) : undefined,
        socketMountWay(list, entry, tables)
      );
      if (adapter?.mesh) adapters[i] = { mesh: adapter.mesh, world };
      if (adapter?.offset) {
        world = multiply(world, translationMatrix(adapter.offset));
      }
    }
    worlds.push(world);
  }

  return list.map((entry, i) => ({
    moduleId: refToId(entry.module_ref),
    modelId: renderModel[i],
    socketName: entry.socket_name,
    parentIndex: entry.parent_socket_index,
    world: worlds[i],
    adapter: adapters[i],
  }));
}
