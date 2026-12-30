# How weapons mount on robots

The rule, as implemented in `src/scripts/robot/model/mount.ts`:

- **A mount never rotates a weapon.** On every socket it is upright and points
  straight ahead, like a torso weapon.
- **The shoulder socket's `mount_way` decides the place.** `Standard` puts the
  weapon on top of the shoulder. `Left`, `Right` and `Inherited` (the shoulder's
  own side) hold it out beside the shoulder.
- **The place is the offset of the weapon's adapter for that way:** the `Adapter`
  socket of the adapter's static mesh. A weapon with no adapter for the way
  (centered titan weapons) uses its `Standard` one.
- **The adapter part is drawn too,** unrotated on the hardpoint, in the weapon's
  color. Its mesh is in the weapon's model file (`adapters[].mesh`); data parsed
  before 2026-12-29 lacks it and shows a gap there.
- **A weapon with a model per side** (Hive, Scrubber) renders the one labeled for
  its shoulder's side.

There are no per-weapon or per-robot corrections.

## Evidence (in game, 2026-12-29)

Screenshots from the garage and Firing Range, compared by eye with the old
rendering and this rule. Small offsets, or a small equal turn on both sides,
would not be seen.

| Build                                      | Socket       | In game                                        |
| ------------------------------------------ | ------------ | ---------------------------------------------- |
| Relic Thunder, Hitcher right shoulder      | `Standard`   | Upright, on top                                |
| Relic Thunder, Decker right shoulder       | `Inherited`  | Upright, held out beside                       |
| Apollo in all four slots, Crix shoulders   | both         | All upright; one on top, one beside; mirrored  |
| Apollo in both slots, Garuda left shoulder | both         | Both upright; one on top, one beside           |
| Volta (Spire), launchers on both shoulders | `Standard`   | Right mirrors left; no outward turn            |
| Norna, launchers on both shoulders         | `Standard`   | Right mirrors left; no outward turn            |
| Hive on both Matriarch shoulders           | `Left/Right` | Upright, high above the arm, side tube outside |

## Hive and Scrubber

`BP_Weapon_Hive_L`/`_R` and `BP_Weapon_Scrubber_L`/`_R` are the only weapons with a
model per side, and only Matriarch mounts them. Its two shoulder sockets are the
only ones that declare `Left` and `Right` outright.

- **Their adapters point inward.** Every other `Left` adapter's offset is toward the
  robot's left (-Y); `Hive_L`'s is `(4.561, +34.911, 120)`, toward the center. The
  labels are still right: Matriarch's mounting arm ends inward of the hardpoint,
  so the offset puts the gun's rear clamp on top of the arm.
- **The game confirms the labels.** Hive's curved side tube is on the outer lower
  side. On the left shoulder only `Hive_L` has it there (`Tube` bone at Y -91, Z -74).
- **The adapter mesh fills the space between arm and gun.**
  Around the left hardpoint the arm ends at Z 57, `SM_HiveL_Adapter_L` spans Z -55
  to 94, and the gun's clamp starts at Z 90.
- **Scrubber follows from the data, not from a screenshot.** Its models use Hive's
  own adapter Blueprints (`BP_Hive_Adapter_L`/`_R`) on the same shoulders.

## What was wrong before

Until 2026-12 the Site rolled every shoulder weapon 90 degrees outward by side,
ignored side adapter offsets, swapped Hive's and Scrubber's models, and overrode
three hardpoints. These were calibrated by eye against renders that had other
errors at the time:

- **The roll** (`WEAPON_MOUNT_ROTATION`) stood in for the missing side offset.
- **The swap** most likely compensated for the roll: with the guns turned on their
  side, the opposite model looked closer.
- **The overrides** (`WEAPON_ROTATION_OVERRIDES`: Garuda left, Norna right, Spire
  right) compensated for wrong bone poses, which the Parser has since fixed by
  reading the mesh's own skeleton (WRFrontiersDB-Parser#119). None of the 166
  weapon hardpoints in the 2026-12-01 data carries a rotation.

If a weapon looks wrong again, check the parsed bones and adapters before adding
a constant.

---

# Original investigation (superseded)

> Kept for the asset research. **Its conclusion is wrong:** it assumed a runtime
> rotation that is not serialized. There is none, which is why no asset carries
> one. It also predates the move of model composition into the Site: the Python
> names (`combine.module_worlds`, `config.MOUNT_ORIENTATION`, ...) are from the
> removed `WRFrontiersDB-Models` repo, and the constants it mentions are gone.

_Goal: determine whether the exported source assets carry a mounted weapon's relative
rotation/position to its shoulder hardpoint, so the combined model can place titan weapons
(Alpha) as well as light weapons (Typhon). Supersedes the open items in
`mount_transform_resolution.md` in the external `wrf-model-analysis` workspace
(`/mnt/.windows-c/os-shared/dev/wrf-model-analysis/`)._

Raw exports read from `/srv/dev/wrf/data/exports/WRFrontiers/Content/Sparrow`.

## TL;DR

- **Light weapons (Punisher, Shocktrain) mount as a mirrored Left/Right pair;
  titan weapons (Callisto, Bayonet) mount as a single `Standard` unit.** The pipeline
  currently forces Left/Right from the socket-name suffix and applies the light-weapon
  roll to everything -> wrong convention for titan weapons.
- **The weapon->shoulder relative ROTATION is still not serialized in any asset** (confirmed
  again for the titan chain). It is applied by compiled runtime attach code.
- **Neither is a usable relative POSITION for titan weapons.** The only serialized position
  hook, the adapter static-mesh `Adapter` socket, is ~zero for titan weapons
  (Callisto `(0,0,0)`, Bayonet `(0,0,30)`), so it cannot account for Alpha's offset.
- => For titan weapons the mount transform must be a **per-mount-way / per-weapon constant
  correction** (rotation AND a position offset), calibrated once against an in-game
  screenshot, exactly like the light-weapon roll but with its own values. The light-weapon
  calibration does not transfer.

## What the mount graph looks like (both Alpha presets)

```
Chassis -> Torso @ "Root" -> ShoulderR @ "Shoulder_R" -> Weapon @ "Shoulder_Weapon_0"
```

`DA_Preset_Titan_Alpha` mounts `DA_Module_Weapon_Callisto`; `DA_Preset_Titan_Alpha_Bayonet`
mounts `DA_Module_Weapon_Bayonet`. Both mount ONE weapon at `Shoulder_Weapon_0` on the right
shoulder (no mirrored pair). Typhon mounts a Punisher/Shocktrain at BOTH `Shoulder_Weapon_0`
and `_1` on each of `Shoulder_L`/`Shoulder_R`.

## The decisive difference: mount way + adapters

| Weapon           | class | `CharacterModules` mount way | Adapters present | `Adapter` socket offset                                       |
| ---------------- | ----- | ---------------------------- | ---------------- | ------------------------------------------------------------- |
| Punisher         | light | Left / Right / Standard      | L, R, Standard   | L `(0,-90.98,-65.39)`, R `(19.3,133.3,-65.2)`, Std `(0,0,15)` |
| Shocktrain       | light | Left / Right / Standard      | L, R, Standard   | L `(0,-90.9,-62.29)`, R `(0,90.9,-62.29)`, Std `(0,0,15)`     |
| Callisto (Alpha) | titan | **Standard only**            | Standard only    | `(0,0,0)`                                                     |
| Bayonet (Alpha)  | titan | **Standard only**            | Standard only    | `(0,0,30)`                                                    |

Light weapons expose a per-side adapter, so the game mirrors them L/R. Titan weapons expose
only `ESCharacterModuleMountWay::Standard` — a single centered mount. The socket suffix
`_R`/`_L` on `Shoulder_Weapon_0` is the _hardpoint_ name, NOT the weapon's mount way.

## Weapon-local geometry convention also differs

Reference-pose `Base` bone (child of `Root`) and imported bounds origin:

| Weapon     | Base bone (local) | bounds origin     | bounds extent X |
| ---------- | ----------------- | ----------------- | --------------- |
| Punisher   | `(0,0,+77.1)`     | `(127,-8,70)`     | 294             |
| Shocktrain | `(0,0,+100.9)`    | `(126,0,87)`      | 281             |
| Bayonet    | `(0,0,-75.2)`     | `(70,21,-229)`    | 498             |
| Callisto   | `(0,0,-100.0)`    | `(153,-1.5,-172)` | 714             |

Light-weapon bodies sit ABOVE the root (+Z); titan-weapon bodies hang BELOW the root (-Z)
and are ~2-3x larger. So even the "root at hardpoint + roll" rule that is correct for light
weapons drops the titan body on the wrong side of the hardpoint.

## Hardpoint world (reference pose), right shoulder

- Typhon `Shoulder_Weapon_0` = `(93, 229, 216)`, `_1` = `(163, 207, -96)`
- Alpha `Shoulder_Weapon_0` = `(61, 236, -93)`

Comparable outboard Y (~230). The weapon root is dropped here in both cases; light weapons
land correctly, titan weapons do not, which localizes the error to the weapon-side
convention + the (unserialized) runtime attach transform, not the hardpoint.

## What was ruled out for titan weapons (nothing carries the transform)

- `BP_Weapon_Callisto` / `BP_Weapon_Bayonet`: RootComponent is the skeletal-mesh component
  with DEFAULT (identity) transform; no `RelativeLocation`/`RelativeRotation` anywhere. The
  adapter is NOT a child component in the BP default object -> it is spawned and attached by
  runtime code.
- `BP_TitanAlpha_Adapter` / `BP_Bayonet_Adapter`: only a `StaticMesh` ref, no transform.
- Adapter static-mesh `Adapter` socket: location only (~0), no rotation.
- Weapon skeleton sockets: `Widget`/`Muzzle`/`BatteryPos`/`ArmorCenter_Weapon` (UI/FX/muzzle),
  no attach socket.
- `SWeaponModuleScaler`/`STitanWeaponModuleScaler`: gameplay stats only (damage, spread, reload).
- grep for `RelativeLocation|RelativeRotation|RelativeScale3D|Offset*|MountTransform|
AttachSocketName|SocketOverride` across all four BPs: **zero hits.**

## Recommended pipeline changes

_(Implemented in 2026-09, since removed.)_

1. **Drive mount way from the weapon's `CharacterModules` key, not the hardpoint suffix.**
   Standard-only weapons are titan/centered; L/R weapons are light/mirrored. Store the mount
   way the parser already sees on `DA_Module_Weapon_*.CharacterModules` and use it in mount
   resolution / adapter-offset lookup (a lookup by `Left`/`Right` alone silently misses titan
   `Standard` adapters). Now `adapterMountWay` in `mount.ts`.
2. **Make `MOUNT_ORIENTATION` keyed by (socket type, mount way)** — light `Weapon`+L/R keeps
   the calibrated `-90` roll (+90 left mirror); titan `Standard` gets its own rotation AND a
   position offset, both calibrated against an in-game screenshot (the transform is not in the
   assets, so this is unavoidable). Now `WEAPON_MOUNT_ROTATION` in
   `src/utils/constants.ts`, keyed by mount way alone: the calibrated values
   turned out identical for light and heavy sockets.
3. Apply the serialized `Standard` adapter socket offset for titan weapons (small but real:
   Bayonet `(0,0,30)`). Now `weaponMount` in `mount.ts`, for `Standard` only.
4. Revert the experimental global `roll_deg=180` back to the light-weapon `-90` before
   shipping; it un-calibrates Typhon. Done — see `WEAPON_MOUNT_ROTATION`.

## Only exhaustive alternative to a constant

Decompile the weapon/adapter Blueprint construction-script + the `SWeaponModule` attach
logic (Kismet/C++), which the current CUE4Parse JSON export does not include. Heavy; only
worth it if per-weapon exceptions multiply beyond a small constant table.
