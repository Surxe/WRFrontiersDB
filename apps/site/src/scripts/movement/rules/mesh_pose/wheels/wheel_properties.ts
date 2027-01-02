/**
 * `FSMonowheelAnimProperties` (at `+0xa00` of
 * `USMonowheelChassisAnimInstance`): what the monowheel's native code hands
 * to its Control Rig each frame. Transforms are whole places in the mesh
 * component's space, cm, unlike a legged chassis's
 * (../anim_properties.ts). Field names are the game's: the rig names them.
 */
import type { AnimTransform } from '../anim_properties';
import type { Rotator } from '../../../math/ue_rotation';

export interface WheelAnimProperties {
  PelvisOffset: AnimTransform;
  ChassisOffset: AnimTransform;
  WheelRight: AnimTransform;
  WheelLeft: AnimTransform;
  /** The tyres' spin. */
  TyreRight: AnimTransform;
  TyreLeft: AnimTransform;
  TorsoOffset: AnimTransform;
  WingLeftOffset: AnimTransform;
  Wing1LeftOffset: AnimTransform;
  Wing2LeftOffset: AnimTransform;
  WingRightOffset: AnimTransform;
  Wing1RightOffset: AnimTransform;
  Wing2RightOffset: AnimTransform;
  TowerRotation: Rotator;
  Spread: number;
}
