from typing import Annotated, Any

from pydantic import MISSING

from wrfdb_models.base import ColorBadge, GameObject, Ref, Text, WrfModel


class Ability(GameObject):
    name: Text
    description: Text

    # Not checked
    targeting: Any = MISSING
    projectile_types: Any = MISSING
    ai: Any = MISSING
    detail: dict[str, Any] | MISSING = MISSING
    cooldown: Any = MISSING
    icon_path: Any = MISSING
    weapon_char_module_ref: Any = MISSING
    resource: Any = MISSING


class Character(GameObject):
    # Not checked
    spawn_duration: Any = MISSING
    titan_spawn_duration: Any = MISSING
    mech_collision_speed_threshold: Any = MISSING
    minimal_vertical_impact_angle: Any = MISSING
    landed_camera_shake: Any = MISSING
    object_impact_camera_shake: Any = MISSING
    min_impact_height: Any = MISSING
    aoe_damage_to_destructibles_on_hit: Any = MISSING
    gameplay_resources: Any = MISSING
    camera_velocity_max_delta_time: Any = MISSING
    camera_damping_x: Any = MISSING
    camera_damping_y: Any = MISSING
    camera_damping_z: Any = MISSING
    camera_restitution_x: Any = MISSING
    camera_restitution_y: Any = MISSING
    camera_restitution_z: Any = MISSING
    locking_system: Any = MISSING
    aim_ref_armor_zone_ref: Any = MISSING
    movement_component: Any = MISSING
    b_use_controller_rotation_yaw: Any = MISSING


class CharacterClass(GameObject):
    name: Text
    description: Text
    badge: ColorBadge
    image_big_path: str

    # Not checked
    image_small_path: Any = MISSING


class ModuleMesh(WrfModel):
    armor_zone: str | MISSING = MISSING  # 319 of 409

    # Not checked
    component_class: Any = MISSING
    mesh_path: Any = MISSING


class CharacterModule(GameObject):
    meshes: list[ModuleMesh]
    abilities_refs: list[Annotated[str, Ref("Ability")]] | MISSING = MISSING  # 141 of 313

    # Not checked
    movement_type_ref: Any = MISSING
    chassis_animation_ref: Any = MISSING
    module_scaler: Any = MISSING
    fire_modes: Any = MISSING
    adapters: Any = MISSING
    detail: dict[str, Any] | MISSING = MISSING
    camera_parameters: Any = MISSING


class PresetModule(WrfModel):
    module_ref: Annotated[str, Ref("Module")]
    socket_name: str
    parent_socket_index: int
    level: int


class PresetPilot(WrfModel):
    pilot_ref: Annotated[str, Ref("Pilot")]
    level: int | MISSING = MISSING  # 99 of 164


class CharacterPreset(GameObject):
    icon: str | MISSING = MISSING  # 78 of 187
    name: Text
    modules: list[PresetModule]
    pilot: PresetPilot | MISSING = MISSING  # 164 of 187
    is_factory_preset: bool
    character_type: str
    weapon_module_ref: Annotated[str, Ref("Module")]


class ChassisAnimation(GameObject):
    # Not checked
    rig_id: Any = MISSING
    foot_pairs: Any = MISSING
    max_allowed_foot_acceleration: Any = MISSING
    min_max_pelvis_movement_counter_offset: Any = MISSING
    from_foots_pelvis_translation_scale: Any = MISSING
    from_foots_pelvis_rotation_scale: Any = MISSING
    walking_pelvis_spring: Any = MISSING
    flying_pelvis_spring: Any = MISSING
    max_foot_speed: Any = MISSING
    trace_capsule_radius: Any = MISSING
    walking_current_foot_trajectory: Any = MISSING
    spread_over_step_phase: Any = MISSING
    drifting: Any = MISSING
    pelvis_additional_trajectory_value: Any = MISSING
    walking_pelvis_trajectory: Any = MISSING
    walking_pelvis_rotation: Any = MISSING
    pelvis_surface_angle: Any = MISSING
    step_length_by_surface_angle: Any = MISSING
    max_walking_speed: Any = MISSING
    running_distance_multiplier: Any = MISSING
    running_distance_curve: Any = MISSING
    walking_distance_curve: Any = MISSING
    running_current_foot_trajectory: Any = MISSING
    running_other_foot_trajectory: Any = MISSING
    running_foot_pitch_range: Any = MISSING
    running_pelvis_trajectory: Any = MISSING
    flying_max_speed: Any = MISSING
    distance_to_ground_trace_length: Any = MISSING
    landing_velocity_multiplier: Any = MISSING
    flying_foot_simulation_stiffness: Any = MISSING
    flying_foot_simulation_critical_damping: Any = MISSING
    ground_jump: Any = MISSING
    in_air_jump: Any = MISSING
    jetpack_engine_forces_burst_time: Any = MISSING
    jetpack_engine_forces_power: Any = MISSING
    impact_duration: Any = MISSING
    step_end_impact: Any = MISSING
    idle_step_len_multiplier: Any = MISSING
    leg_length_multiplier: Any = MISSING
    big_movement_speed: Any = MISSING
    step_height: Any = MISSING
    running_pelvis_rotation: Any = MISSING
    fly_state_blend_time: Any = MISSING
    walk_step_length_max: Any = MISSING
    running_step_width_multiplier: Any = MISSING
    pelvis_additional_rotation_value: Any = MISSING
    running_pelvis_pitch: Any = MISSING
    drag_down_to_foots_clamp: Any = MISSING
    from_foots_pelvis_stiffness_damping: Any = MISSING
    default_step_width_multiplier: Any = MISSING
    flying_foot_target_xy_scale: Any = MISSING
    can_run: Any = MISSING


class MovementType(GameObject):
    # Not checked
    chassis_type: Any = MISSING
    max_mobility: Any = MISSING
    flying_z_friction: Any = MISSING
    movement_properties: Any = MISSING
    perch_radius_threshold: Any = MISSING


class VirtualBot(GameObject):
    name: Text
    character_type: str
    core_module_refs: list[Annotated[str, Ref("Module")]]
    factory_preset_refs: list[Annotated[str, Ref("CharacterPreset")]]
    icon_path: str

    # Not checked
    has_distinct_shoulders: Any = MISSING
