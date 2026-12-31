/**
 * Which Control Rig poses a chassis's legs, and its feet, from the parsed
 * data: `CharacterModule.json` `chassis_animation_ref` to
 * `ChassisAnimation.json` (`rig_id`, `foot_pairs`). The rig itself is
 * `Rigs/<rig_id>.json` (rig_program.ts).
 */
type Raw = Readonly<Record<string, unknown>>;

/** The bones of two feet that take turns, e.g. `FootY_L` and `FootY_R`. */
export interface FootBones {
  left: string;
  right: string;
}

export interface ChassisRigRef {
  rigId: string;
  /** The feet the game steps: one pair, or the front and the back one. */
  feet: readonly FootBones[];
}

const REF_PREFIX = 'OBJID_ChassisAnimation::';

interface RawAnimation {
  rig_id?: string;
  foot_pairs?: { left: { foot_bone: string }; right: { foot_bone: string } }[];
}

/** A legged chassis's rig; throws for any other chassis. */
export function chassisRig(
  chassisId: string,
  characterModules: Raw,
  chassisAnimations: Raw
): ChassisRigRef {
  const module = characterModules[chassisId] as
    | { chassis_animation_ref?: string }
    | undefined;
  const id = module?.chassis_animation_ref?.slice(REF_PREFIX.length) ?? '';
  const animation = chassisAnimations[id] as RawAnimation | undefined;
  const pairs = animation?.foot_pairs ?? [];
  if (!animation?.rig_id || pairs.length === 0)
    throw new Error(`${chassisId}: no Control Rig in the data (rig_id)`);
  return {
    rigId: animation.rig_id,
    feet: pairs.map(({ left, right }) => ({
      left: left.foot_bone,
      right: right.foot_bone,
    })),
  };
}
