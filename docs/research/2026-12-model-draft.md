# G-0010-6: draft models from the published data (2026-12-30)

**Status.** Decided by the maintainer on 2026-12-30 as recommended below. Generated from Data version
2026-12-22 by [`2026-12-model-draft/generate.py`](2026-12-model-draft/generate.py).

**Answer.** `packages/models` has a model for each of the 50 object types, and every published
object passes. Of the strict fields, 41 are absent from some objects. All of them
are optional; seven are required of `Ready` modules and queued maps.

## How the draft works

- **Strict:** the 167 fields from the [inventory](2026-12-field-inventory.md). Replacing each
  with a wrong value is reported, except inside the two open maps of Module, whose values are
  untyped on purpose (`docs/schema.md`, 1.6).
- **A little more than the 167:** `id` on every type, since it is the database key, and both
  parts of a colour (`RGBA`, `Hex`) wherever one part is strict.
- **Not checked:** every other field is declared as `Any`, so any value or none passes. The 291
  drive-mode fields are among them.
- **Absent is not null:** an optional field is `T | MISSING = MISSING`, which rejects null. No
  strict field is null anywhere today.
- **References** name their type: `Annotated[str, Ref("Module")]` rejects a reference to a Pilot.
- **An optional field can vanish from every object without an error.** Only a comparison with
  the previous release can see that, not a model.

Older versions were checked too. 2026-10-20, 2026-11-03 and 2026-12-01 fail only on
`Map.files.collision`, which the Parser did not write yet, and lack the files of the types
Character and ChassisAnimation. 2026-09-29 also lacks Map and ArmorZone.

## Decided: strict fields that some objects lack

All 41 are optional. "Rule" marks the seven that are required under a condition, added to the
draft by hand. It held in each of the ten versions checked, back to 2026-08-05 (maps since
2026-10-20):

- a module whose `production_status` is `Ready` has a name, levels that vary and a stats table;
- a map that is `queued` has a name, and each of its modes a name and a file.

| Field | Present | Why the others lack it | |
| --- | --- | --- | --- |
| `Module.production_status` | 236 of 277 | the game leaves it out of tutorial and test modules; the Parser removes it from `3dVar` ones |  |
| `Module.module_scalars.primary_stat_ref` | 32 of 277 | only gear (Ability2 to 4) has one; always together with the secondary |  |
| `Module.module_scalars.secondary_stat_ref` | 32 of 277 | as the primary |  |
| `Module.module_scalars.levels` | 265 of 277 | 12 modules that are not `Ready`; every `Ready` one has it | Rule |
| `Module.module_scalars.levels.variables` | 257 of 265 | 8 tutorial and test modules with one set of values; every `Ready` one has it | Rule |
| `Module.abilities_scalars` | 124 of 277 | only modules with built-in abilities |  |
| `Module.abilities_scalars[].primary_stat_ref` | 69 of 179 | an entry can be `{}`; there exactly when `levels.variables` is |  |
| `Module.abilities_scalars[].secondary_stat_ref` | 69 of 179 | as the primary |  |
| `Module.abilities_scalars[].levels` | 78 of 179 | an entry can be `{}`, to keep its place beside `abilities_refs` |  |
| `Module.abilities_scalars[].levels.variables` | 69 of 78 | 9 abilities do not change by level |  |
| `Module.name` | 276 of 277 | `Weapon_RetributionAutoAim`, not `Ready` | Rule |
| `Module.module_stats_table_ref` | 276 of 277 | `Weapon_TitanAuto`, not `Ready` | Rule |
| `Module.sockets` | 173 of 277 | gear and weapons hold no other modules |  |
| `Module.virtual_bot_ref` | 159 of 277 | only the core modules of a robot |  |
| `Module.shoulder_side` | 20 of 277 | only shoulders of robots whose two differ |  |
| `Module.module_tags_refs` | 139 of 277 | gear, weapons and most torsos have tags |  |
| `Module.description` | 93 of 277 | gear and weapons have one |  |
| `ModuleGroup.description` | 2 of 11 | only the gear groups |  |
| `ModuleSocketType.b_can_be_changed_by_user` | 15 of 27 | only ever `false`; absent is the default, true |  |
| `ModuleSocketType.required` | 18 of 27 | only ever `true`; absent is the default, false |  |
| `ModuleStat.stat_name` | 93 of 106 | exactly the 13 synthetic stats, which the Site names itself |  |
| `ModuleStat.unit_name` | 54 of 106 | stats without a unit |  |
| `ModuleStat.unit_pattern` | 56 of 106 | stats without a unit |  |
| `ModuleStat.unit_scaler` | 36 of 106 | absent is 1 |  |
| `ModuleStat.unit_exponent` | 6 of 106 | absent is 1 |  |
| `ModuleStat.decimal_places` | 14 of 106 | absent is the default |  |
| `ModuleType.exclusive_module_socket_type_ref` | 26 of 34 | chassis, Ability2 and `TitanWeapon` have no single socket |  |
| `ModuleType.is_root_module` | 6 of 34 | only ever `true` (chassis); absent is false |  |
| `ModuleType.character_type` | 26 of 34 | only ever `Titan`; absent is a normal robot |  |
| `CharacterModule.meshes[].armor_zone` | 319 of 409 | weapons and decorative meshes have no armor |  |
| `CharacterModule.abilities_refs` | 141 of 313 | only modules with abilities |  |
| `CharacterPreset.icon` | 78 of 187 | bot presets have none |  |
| `CharacterPreset.pilot` | 164 of 187 | exactly the 23 titans have none |  |
| `CharacterPreset.pilot.level` | 99 of 164 | factory presets and 12 others; the Parser also leaves out level 0 |  |
| `Pilot.second_name` | 8 of 83 | most pilots have one name |  |
| `Pilot.levels[].reputation_cost` | 332 of 415 | exactly the first level of each pilot |  |
| `Map.name` | 11 of 12 | the Firing Range has no name in the game | Rule |
| `Map.files.foliage` | 6 of 12 | maps without plants |  |
| `Map.modes[].name` | 66 of 68 | the Firing Range's and Tutorial's own mode | Rule |
| `Map.modes[].file` | 66 of 68 | the Firing Range's and Tutorial's own mode | Rule |
| `Powerup.capture_message` | 6 of 10 | 4 power-ups announce nothing |  |

## The rest: not checked, so nothing was decided

These are optional whatever is decided, because an unchecked field may always be absent. The
counts matter when one is made strict. Fields deeper inside them are not listed here; the
drive-mode ones are in the inventory's `fields.md`.

| Type | Read by drive mode only | Read by nothing |
| --- | --- | --- |
| Ability | `cooldown` 167/192 | `targeting` 25/192, `projectile_types` 21/192, `ai` 61/192, `weapon_char_module_ref` 5/192, `resource` 1/192 |
| BotAIPreset |  | `skill_rate` 7/9, `league_refs` 4/9 |
| CharacterModule | `movement_type_ref` 50/313, `chassis_animation_ref` 49/313, `module_scaler` 284/313, `camera_parameters` 49/313 | `fire_modes` 68/313, `adapters` 63/313, `misc` 44/313 |
| ChassisAnimation | `rig_id` 34/42, `walking_pelvis_spring` 39/42, `flying_pelvis_spring` 39/42, `max_foot_speed` 34/42, `trace_capsule_radius` 38/42, `pelvis_additional_trajectory_value` 34/42, `walking_pelvis_trajectory` 36/42, `walking_pelvis_rotation` 36/42, `pelvis_surface_angle` 40/42, `max_walking_speed` 41/42, `running_pelvis_trajectory` 41/42, `distance_to_ground_trace_length` 34/42, `flying_foot_simulation_stiffness` 39/42, `flying_foot_simulation_critical_damping` 39/42, `ground_jump` 39/42, `in_air_jump` 39/42, `jetpack_engine_forces_burst_time` 34/42, `jetpack_engine_forces_power` 39/42, `impact_duration` 34/42, `step_end_impact` 39/42, `idle_step_len_multiplier` 34/42, `step_height` 33/42, `running_pelvis_rotation` 39/42, `fly_state_blend_time` 2/42, `walk_step_length_max` 34/42, `pelvis_additional_rotation_value` 1/42, `drag_down_to_foots_clamp` 1/42, `from_foots_pelvis_stiffness_damping` 8/42, `flying_foot_target_xy_scale` 1/42 | `max_allowed_foot_acceleration` 34/42, `running_foot_pitch_range` 34/42, `flying_max_speed` 34/42, `landing_velocity_multiplier` 34/42, `leg_length_multiplier` 6/42, `big_movement_speed` 1/42, `running_step_width_multiplier` 30/42, `running_pelvis_pitch` 2/42, `default_step_width_multiplier` 2/42, `can_run` 1/42 |
| ContentUnlock |  | `image_path` 16/24, `description` 23/24, `type_name` 23/24, `visible_in_ui` 15/24, `group_reward_ref` 8/24 |
| Currency |  | `background_color` 2/3, `background_image_path` 2/3, `shop_display_priority` 2/3 |
| CustomizationType |  | `type_tip` 1/3 |
| Faction |  | `badge.color` 1/4 |
| GameMode |  | `ability_charge_settings` 1/4 |
| HonorReward |  | `description` 53/117, `condition` 113/117, `processing_time` 56/117, `b_incremental` 61/117, `honor_points` 45/117, `honor_points_experimental` 30/117, `titan_charge` 49/117, `abilities_charge` 49/117 |
| Map |  | `modes[].game_mode_ref` 40/68 |
| Module | `module_scalars.default_scalars` 228/277 | `module_scalars.module_name` 264/277, `abilities_scalars[].default_scalars` 100/179, `abilities_scalars[].module_name` 69/179, `module_socket_type_refs` 173/277, `text_tags` 38/277 |
| ModuleCategory |  | `sort_order` 4/5, `is_visual` 1/5, `module_type_ui_stats` 1/5, `ui_stats_refs` 4/5 |
| ModuleSocketType |  | `tag_background_color` 17/27 |
| ModuleStat | `unit_baseline` 1/106 | `max_stat_value_ui` 8/106, `max_stat_titan_value_ui` 6/106, `more_is_better` 20/106 |
| ModuleType |  | `description` 2/34, `tag_color` 8/34, `tag_background_color` 8/34 |
| MovementType | `chassis_type` 3/4, `perch_radius_threshold` 1/4 | `flying_z_friction` 1/4 |
| Pilot |  | `levels[].upgrade_cost` 332/415 |
| PilotTalent | `reactivation_policy` 1/61, `default_properties` 18/61 | `ui_description` 60/61, `short_ui_description` 60/61, `buffs` 42/61, `target_buffs` 1/61, `cooldown` 1/61, `buff_class` 1/61, `effect_offset` 1/61 |
| PilotType |  | `has_extended_bio` 1/2, `can_change_talents` 1/2, `sort_order` 1/2 |
| Powerup |  | `attached_buff` 8/10, `buff_duration` 7/10, `score` 1/10 |

## Decided: the rename of `misc` to `detail`

`misc` is written for Ability, CharacterModule and GameMode, and only drive mode reads it, on
Ability. If the Site first accepts both names, nothing has to be published at the same moment:

1. **Site:** drive mode reads `detail`, else `misc`, through one helper in place of the lookups
   in `chassis_abilities`, `dash_ability`, `jump_ability`, `multi_jump_ability` and
   `repulsor_ability`. Merge and deploy; it works with today's Data.
2. **Parser and models:** both write and declare `detail`, for all three types, in one pull
   request. Its checks pass before and after publishing, because an undeclared `misc` is
   accepted.
3. **Publish** with `/republish`, or let the next patch day do it.
4. **Site:** remove the fallback once the published Data has `detail`.

Each step can be undone alone until step 4. Between steps 2 and 3 nothing changes for users.
