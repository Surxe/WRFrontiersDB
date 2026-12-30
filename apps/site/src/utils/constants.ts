/**
 * Constants for WRFrontiersDB-Site
 * Contains object references and other constant values used throughout the application
 */

// Pilot type references
export const PILOT_TYPE_LEGENDARY_REF =
  'OBJID_PilotType::DA_PilotType_Legendary.0';

// Template limits
export const PILOT_TALENT_TEMPLATE_LIMIT = 5;

// Core module category IDs
export const CORE_MODULE_CATEGORIES = [
  'DA_ModuleCategory_Chassis.0',
  'DA_ModuleCategory_Torso.0',
  'DA_ModuleCategory_Shoulder.0',
] as const;

// ---------------------------------------------------------------------------
// Robot builds and 3D models (src/scripts/robot, the /models page)
// ---------------------------------------------------------------------------

/** ModuleCategory id of each broad module kind a build distinguishes. */
export const MODULE_CATEGORY_IDS = {
  chassis: 'DA_ModuleCategory_Chassis.0',
  torso: 'DA_ModuleCategory_Torso.0',
  shoulder: 'DA_ModuleCategory_Shoulder.0',
  weapon: 'DA_ModuleCategory_Weapon.0',
  ability: 'DA_ModuleCategory_Ability.0',
} as const;

/** Chassis armor zones (health pools). The chassis splits into the pelvis
 * and one pool per leg side (a spider's two left legs share one). */
export const ARMOR_ZONE_PELVIS = 'DA_ArmorZone_Pelvis.0';
export const ARMOR_ZONE_LEFT_LEG = 'DA_ArmorZone_LeftLeg.0';
export const ARMOR_ZONE_RIGHT_LEG = 'DA_ArmorZone_RightLeg.0';

/** `socket_name` of the chassis entry in a preset's module list. */
export const CHASSIS_SOCKET = 'None';
/** Chassis socket the torso mounts into. */
export const TORSO_SOCKET = 'Root';
/** Chassis bone the torso actually attaches to: the `Root` socket names the
 * chassis origin bone, which would sink the whole upper body (see
 * docs/weapon_mount_findings.md). */
export const TORSO_MOUNT_BONE = 'Torso';
/** Socket name suffixes of per-side mounts (`Shoulder_L` / `Shoulder_R`). */
export const LEFT_SOCKET_SUFFIX = '_L';
export const RIGHT_SOCKET_SUFFIX = '_R';
