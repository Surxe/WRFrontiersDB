/**
 * The robot around its movement component: WRF's `ASCharacter` parts that
 * movement needs. Its `CharacterMovementUpdated` (`0x145586940`) is bound
 * to the CMC's OnCharacterMovementUpdated, so it runs once per movement
 * update at the end of PerformMovement with the update's whole time
 * (`0x14557a060`, findings step 5):
 *
 * 1. the buffs' tick (`0x145407960`; only Free acceleration's has one that
 *    matters here, rules/pilot_talents.ts);
 * 2. fuel regeneration (`0x14568de30`, called at `0x14557a1d3`);
 * 3. each module's tick (nothing movement-related in the MVP);
 * 4. every ability's tick (`+0x320`) in `ASCharacter::Abilities` order:
 *    the chassis module adds its `Abilities` array in index order
 *    (`0x145527370` -> `0x145578b10`), which the data keeps as the
 *    chassis's `abilities_refs` (data/chassis_abilities.ts). Every
 *    two-legged chassis lists Dash Thrusters before the Jump Jet, so the
 *    dash ticks first and the Jump Jet sees its fuel spend and forces (MVP
 *    session 5); four-legged ones list Pneumatic Vault before Glide
 *    Thrusters. The Repulsor gear (when fitted) ticks after them: a gear
 *    module's place in the module order is unread.
 *
 * The robot holds whichever of the ported abilities its chassis has; an
 * ability that is not ported is listed in `unported` and does nothing (no
 * drivable chassis has one).
 */
import { vec, ZERO, type Vec3 } from '../math/vec';
import type { ChassisAbilityData } from '../data/chassis_abilities';
import type { FuelResourceDefaults } from '../data/character';
import type { ChassisLevel } from '../data/chassis_level';
import type { ValueProvenance } from '../placeholders';
import { BaseAbility } from './abilities/base_ability';
import { Jetpack } from './abilities/jetpack';
import { DashAbility } from './abilities/dash';
import { GlideThrusters } from './abilities/multi_jump';
import { ThrottleBurst } from './abilities/burst';
import { PneumaticVault } from './abilities/vault';
import { RepulsorAbility } from './abilities/repulsor';
import type { RepulsorData } from '../data/repulsor_ability';
import { GameplayResource } from './fuel';
import { PilotTalents, type TalentHost } from './pilot_talents';
import { FloatChannel } from './stat_channel';
import type { TalentData } from '../data/pilot_talent';
import type { TunedCharacterMovement } from './tuned_movement';
import { MeshPose } from './mesh_pose/mesh_pose';
import { WheelMeshPose } from './mesh_pose/wheel_response';
import type { ChassisAnimSettings } from '../data/chassis_anim';
import type { WheelAnimSettings } from '../data/wheel_anim';

/** What the mesh pose needs (display only): the chassis animation values
 * (a legged chassis's, or the monowheel's) and the model's `Pelvis`
 * pivot. */
export type MeshPoseSetup = { pivot: Vec3 } & (
  | { settings: ChassisAnimSettings; wheel?: undefined }
  | { wheel: WheelAnimSettings; settings?: undefined }
);

/** Where the fuel maximum comes from: the chassis's `FuelCapacity` at its
 * level (D29). */
export type ChassisFuel = Pick<
  ChassisLevel,
  'moduleId' | 'level' | 'fuelCapacity'
>;

/** A ported chassis ability, as the robot ticks it. */
export type ChassisAbility =
  | Jetpack
  | DashAbility
  | GlideThrusters
  | PneumaticVault
  | ThrottleBurst;

export interface AbilityInput {
  /** The jump input is held (Space: the Jump Jet's activation-held flag,
   * or Glide Thrusters' press). */
  jump: boolean;
  /** The dash input is held (Left Shift: a press sets the dash's
   * activation flag, or Pneumatic Vault's or Throttle Burst's; a release
   * ends those two). */
  dash: boolean;
  /** Aim target minus capsule location: where the dash and the Vault aim. */
  aim: Vec3;
  /** The Repulsor input is held (a press fires it); absent: not held. */
  repulsor?: boolean;
}

export class RobotCharacter implements TalentHost {
  readonly fuel: GameplayResource;
  /** `DashCostChannel` (`+0xa58`): the fuel the dash, the Vault and the
   * burst need and use. */
  readonly dashCostChannel = new FloatChannel();
  /** The abilities pilot talents act on, in tick order. */
  readonly talentAbilities: readonly BaseAbility[];
  /** The chassis's ported abilities in tick order (`abilities_refs`). */
  readonly abilities: readonly ChassisAbility[];
  /** The chassis's Jump Jet (null: none, as on four legs). */
  readonly jetpack: Jetpack | null;
  /** The chassis's Dash Thrusters (null: none). */
  readonly dash: DashAbility | null;
  /** The chassis's Glide Thrusters (null: none, as on two legs). */
  readonly glide: GlideThrusters | null;
  /** The chassis's Pneumatic Vault (null: none, as on two legs). */
  readonly vault: PneumaticVault | null;
  /** The chassis's Throttle Burst (null: none; only the monowheel). */
  readonly burst: ThrottleBurst | null;
  /** The chassis's abilities that are not ported (they do nothing). */
  readonly unported: readonly { id: string; name: string }[];
  /** The Repulsor gear (null: not fitted). */
  readonly repulsor: RepulsorAbility | null;
  /** The visible mesh's pose (null: no model to pose). */
  readonly meshPose: MeshPose | WheelMeshPose | null;
  /** The pilot's talents (none: no pilot, the MVP's robot). */
  readonly talents: PilotTalents;
  /** Runs at the start of `characterMovementUpdated`, before the abilities
   * tick: where the game updates the camera arm and traces the aim
   * (`0x145586940`: the arm, then `0x14569fb20`, then `0x14557a060`;
   * findings/techs-linux-2026-12-04.md section 5). The session sets
   * `aim` here. */
  onBeforeAbilities: ((deltaSeconds: number) => void) | null = null;
  private ownAim: Vec3 = vec(1, 0, 0);
  /** Time since this robot spawned, s (the spawn lock's timer). */
  sinceSpawn = 0;

  constructor(
    readonly movement: TunedCharacterMovement,
    private readonly fuelDefaults: FuelResourceDefaults,
    /** The chassis's abilities in `abilities_refs` order
     * (data/chassis_abilities.ts). */
    abilities: readonly ChassisAbilityData[],
    /** The fuel maximum: the chassis's FuelCapacity at its level, in place
     * of BP_Character's MaxValue (D29, firing range F1). */
    private readonly chassisFuel: ChassisFuel,
    meshPose: MeshPoseSetup | null = null,
    /** The Repulsor gear's values (null: not fitted). */
    repulsor: RepulsorData | null = null,
    /** `SpawnDuration` (`BP_Character` 3.0 s): the spawn lock after each
     * spawn (findings/static-gaps.md section 8). Null: no lock (a robot
     * that spawned long before, as in the firing-range takes). */
    readonly spawnDuration: number | null = null,
    /** The pilot's talents (data/pilot_talent.ts); empty: no pilot. */
    talents: readonly TalentData[] = []
  ) {
    this.fuel = new GameplayResource(
      chassisFuel.fuelCapacity,
      fuelDefaults.RegenPerSecond
    );
    const cost = this.dashCostChannel;
    const built: ChassisAbility[] = [];
    const unported: { id: string; name: string }[] = [];
    let jetpack: Jetpack | null = null;
    let dash: DashAbility | null = null;
    let glide: GlideThrusters | null = null;
    let vault: PneumaticVault | null = null;
    let burst: ThrottleBurst | null = null;
    for (const a of abilities) {
      if (a.kind === 'jetpack')
        built.push((jetpack = new Jetpack(movement, this.fuel, a.data)));
      else if (a.kind === 'dash')
        built.push((dash = new DashAbility(movement, this.fuel, a.data, cost)));
      else if (a.kind === 'glide')
        built.push((glide = new GlideThrusters(movement, this.fuel, a.data)));
      else if (a.kind === 'vault')
        built.push(
          (vault = new PneumaticVault(movement, this.fuel, a.data, cost))
        );
      else if (a.kind === 'burst')
        built.push(
          (burst = new ThrottleBurst(movement, this.fuel, a.data, cost))
        );
      else unported.push({ id: a.id, name: a.name });
    }
    this.abilities = built;
    this.jetpack = jetpack;
    this.dash = dash;
    this.glide = glide;
    this.vault = vault;
    this.burst = burst;
    if (vault) vault.glide = glide;
    this.unported = unported;
    this.repulsor = repulsor ? new RepulsorAbility(movement, repulsor) : null;
    this.talentAbilities = [...built, this.repulsor].filter(
      (a): a is Exclude<ChassisAbility, Jetpack> | RepulsorAbility =>
        a instanceof BaseAbility
    );
    this.talents = new PilotTalents(this, talents);
    for (const a of this.talentAbilities)
      a.onActivated = () => this.talents.abilityActivated(a);
    movement.onMovementUpdated = (dt) => this.characterMovementUpdated(dt);
    this.meshPose = !meshPose
      ? null
      : meshPose.wheel
        ? new WheelMeshPose(movement, meshPose.wheel, meshPose.pivot, burst)
        : new MeshPose(movement, meshPose.settings, meshPose.pivot);
    const pose = this.meshPose;
    if (pose instanceof MeshPose) {
      movement.onPhysicsRotation = (dt) => pose.afterRotation(dt);
      if (this.jetpack) this.jetpack.onJumpStarted = () => pose.jumpStarted();
      if (this.glide)
        this.glide.onJumpStarted = (inAir) => pose.jumpStarted(inAir);
    }
  }

  /** Aim target minus capsule location (`AimTarget`, traced each update):
   * where the dash and the Vault aim and the Repulsor pushes away from. */
  get aim(): Vec3 {
    return this.dash ? this.dash.aim : this.ownAim;
  }

  set aim(value: Vec3) {
    this.ownAim = value;
    if (this.dash) this.dash.aim = value;
    if (this.vault) this.vault.aim = value;
  }

  /** One movement update: the abilities read the input first (the
   * activation request), then the CMC moves and, at its end, calls
   * `characterMovementUpdated`. The mesh pose's reaction runs before the
   * movement tick and its sway and location after it (the movement tick
   * `0x1455a69b0`); its rotation runs inside, from the PhysicsRotation
   * hook. */
  update(deltaSeconds: number, inputVector: Vec3, input: AbilityInput): void {
    const locked = this.spawnLocked;
    this.setSpawnBlockers(locked);
    if (!locked) this.talents.begin();
    if (this.jetpack) this.jetpack.activationHeld = input.jump;
    this.glide?.setInput(input.jump);
    this.dash?.setInput(input.dash);
    this.vault?.setInput(input.dash);
    this.burst?.setInput(input.dash);
    this.aim = input.aim;
    this.repulsor?.setInput(input.repulsor ?? false);
    const dt = Math.fround(deltaSeconds);
    this.meshPose?.beforeMovement(dt);
    // IsMoveInputIgnored: AddMovementInput is dropped (Pawn.cpp:817).
    this.movement.performMovement(deltaSeconds, locked ? ZERO : inputVector);
    this.meshPose?.afterMovement(dt);
    // ASCharacter::Tick and the world's timer manager, after the frame's
    // movement (rules/pilot_talents.ts).
    this.talents.afterMovement(deltaSeconds);
    this.sinceSpawn += deltaSeconds;
  }

  /**
   * The spawn lock (`ASCharacter::BeginPlay` `0x14557dc60` until the
   * one-shot `SpawnDuration` timer runs `0x145587b60`): the character
   * holds its InputBlockers, RotationBlockers and CharacterBlockers and
   * blocks every ability. Move input is ignored (`IsMoveInputIgnored`
   * `0x1455956e0`), so WRF's GetMaxSpeed is 0; the abilities cannot leave
   * Inactive (`0x1452d9a80`: "and not blocked"); the capsule still falls.
   * Ends with the first update that starts `SpawnDuration` after the spawn
   * (the timer's frame within the world tick is not modelled).
   */
  get spawnLocked(): boolean {
    return this.spawnDuration !== null && this.sinceSpawn < this.spawnDuration;
  }

  private setSpawnBlockers(locked: boolean): void {
    this.movement.moveInputIgnored = locked;
    for (const a of this.abilities) a.blocked = locked;
    if (this.repulsor) this.repulsor.blocked = locked;
  }

  /** `ASCharacter::CharacterMovementUpdated` (`0x14557a060`). */
  characterMovementUpdated(deltaSeconds: number): void {
    this.onBeforeAbilities?.(deltaSeconds);
    this.talents.tickBuffs(deltaSeconds);
    this.fuel.regenerate(deltaSeconds);
    for (const a of this.abilities) a.tick(deltaSeconds);
    if (this.repulsor) {
      // GetActorTarget: the same aim point the dash reads, traced this
      // update (onBeforeAbilities).
      this.repulsor.aim = this.aim;
      this.repulsor.tick(deltaSeconds);
    }
  }

  /** A new robot at `location` facing `yaw` (UE degrees): full fuel, the
   * abilities inactive, the Blueprint's gravity scale. The mesh pose
   * starts aligned with the capsule. */
  respawn(location: Vec3, yaw = 0): void {
    for (const a of this.abilities) a.reset();
    this.repulsor?.reset();
    this.talents.reset();
    this.fuel.reset();
    this.movement.teleport(location);
    this.movement.setYaw(yaw);
    this.meshPose?.reset();
    this.sinceSpawn = 0;
    this.setSpawnBlockers(this.spawnLocked);
    if (!this.spawnLocked) this.talents.begin();
  }

  provenance(): ValueProvenance[] {
    const f = this.fuelDefaults;
    const s = this.movement.params;
    const cf = this.chassisFuel;
    return [
      ...(this.meshPose?.provenance() ?? []),
      ...this.abilities.flatMap((a) =>
        a instanceof Jetpack
          ? this.jetpackProvenance(a)
          : a instanceof DashAbility
            ? this.dashProvenance(a)
            : a instanceof GlideThrusters
              ? this.glideProvenance(a)
              : a instanceof PneumaticVault
                ? this.vaultProvenance(a)
                : this.burstProvenance(a)
      ),
      ...this.unported.map(
        (u): ValueProvenance => ({
          name: u.name,
          value: 'not ported: its key does nothing',
          source: 'placeholder',
          note: `Ability.json ${u.id}, one of the chassis's abilities_refs; not in the simulator yet`,
        })
      ),
      ...this.repulsorProvenance(),
      ...this.talents.provenance(),
      {
        name: 'Mass',
        value: `${s.mass} kg`,
        source: 'finding',
        note: 'stock CMC constructor; neither WRF nor BP_Character writes it (step 5); forces and impulses divide by it',
      },
      this.gravityProvenance(),
      {
        name: 'Fuel',
        value: `${this.fuel.value.toFixed(2)} / ${this.fuel.maxValue}, +${this.fuel.regenChannel.apply(f.RegenPerSecond)}/s${this.fuel.regenBlockers.active ? ` (blocked: ${this.fuel.regenBlockers.list().join(', ')})` : ''}`,
        source: 'data',
        note: `Character.json ${f.id}.gameplay_resources[Fuel]; starts full, regenerates unless a blocker holds (step 5)`,
      },
      {
        name: 'Fuel maximum',
        value: `${cf.fuelCapacity} (chassis FuelCapacity at level ${cf.level})`,
        source: 'finding',
        note: `Module.json ${cf.moduleId} module_scalars FuelCapacity at level ${cf.level}, replacing BP_Character's MaxValue ${f.MaxValue}: measured, firing range F1 2026-11-29 (D29); the native writer is unread`,
      },
    ];
  }

  private gravityProvenance(): ValueProvenance {
    const s = this.movement.params;
    const j = this.jetpack;
    if (!j)
      return {
        name: 'Gravity scale now',
        value: `${s.gravityScale} (BP_Character's, for life)`,
        source: 'finding',
        note: 'no Jump Jet: nothing else writes GravityScale (findings/static-4l-2026-12-15.md A); measured on four legs, g 1680 on three Kumo falls after Glide jumps (findings/quad-monowheel-linux-2026-12-15.md Q7)',
      };
    return {
      name: 'Gravity scale now',
      value: `${s.gravityScale} (last write: ${j.gravityWriter})`,
      source: 'finding',
      note:
        j.gravityWriter === 'BP_Character'
          ? "BP_Character's 1.2 until the first Jump's power ends: measured (firing range G1, G1b)"
          : 'the native jetpack writes 0 on Fly entry and 1.0 on the Jump and Fly exits, and nothing resets it: falls after a Jump or Fly fit 1400 cm/s2 (firing range G2, J1)',
    };
  }

  private jetpackProvenance(j: Jetpack): ValueProvenance[] {
    const d = j.data;
    const s = this.movement.params;
    const defaulted =
      d.defaulted.length > 0
        ? `; absent, C++ defaults (0x14530da60): ${d.defaulted.join(', ')}`
        : '';
    return [
      {
        name: 'Jump Jet',
        value: `${j.state}${j.state === 'jump' ? ` (${j.jumpTimeRemaining.toFixed(2)} s left)` : ''}; Jump ${d.jumpTime} s at ${d.jetpackJumpAccelerationForce / s.mass} cm/s2, cost ${d.jumpFuelCost}; Fly from fuel ${d.fuelCostToStartAirborne}, ${d.fuelUsagePerSecond}/s`,
        source: 'data',
        note: `Ability.json ${d.id} (findings step 5 states and thrust)${defaulted}`,
      },
      {
        name: 'Jump cooldown',
        value: 'none',
        source: 'finding',
        note: `in game jumping has no cooldown (Ethan, D16); the data's ${d.cooldown ? `${d.cooldown.seconds} s ${d.cooldown.policy}` : 'none'} is not applied`,
      },
    ];
  }

  private glideProvenance(g: GlideThrusters): ValueProvenance[] {
    const d = g.data;
    const ground = d.groundAction;
    const air = d.inAirAction;
    const penalty = d.inAirJumpFuelCostPenaltyByNum;
    const defaulted =
      d.defaulted.length > 0
        ? `; absent, C++ defaults: ${d.defaulted.join(', ')}`
        : '';
    const running = [g.groundAction, g.inAirAction].find((a) => a.active);
    const ac = d.airControl;
    return [
      {
        name: 'Glide Thrusters',
        value: `${g.state}${running ? ` (${running === g.groundAction ? 'ground' : 'air'} action, ${running.elapsed.toFixed(2)} of ${running.data.duration} s)` : ''}; ${g.airJumps} air jumps since landing; ground jump costs ${ground.fuelUsageOnStart}, air jump ${air.fuelUsageOnStart} x [${penalty.join(', ') || '1'}] by count (next ${g.cost(true)})`,
        source: 'data',
        note: `Ability.json ${d.id} detail.GroundAction / InAirAction (the continuous force by vertical speed for Duration, the start impulse curve; findings/parser-glide-actions-2026-12-15.md, findings/4l-3-glide-2026-12-16.md)${defaulted}`,
      },
      {
        name: 'Glide delays',
        value: `${d.delayBetweenActions} s between actions${g.cooldownRemaining > 0 ? ` (${g.cooldownRemaining.toFixed(2)} s left)` : ''}; regen blocked ${d.afterJumpFuelRegenerationDelay} s after each; walking blocked ${d.walkingModeBlockingTime} s`,
        source: 'data',
        note: 'DelayBetweenActions, AfterJumpFuelRegenerationDelay, WalkingModeBlockingTime against the time since the last action (+0x494, the ability tick 0x145337990); measured: 0.5 s and 2.0 s on Kumo and Anansi (Q9)',
      },
      {
        name: 'Glide air control',
        value: ac.overrideAirControl
          ? `${ac.airControl}, boost x${ac.airControlBoostMultiplier} below ${ac.airControlBoostVelocityThreshold} cm/s`
          : "BP_Character's",
        source: 'data',
        note: "bOverrideAirControl and its three fields, copied into the CMC by the setup (0x145325fc0) as the Jump Jet's are",
      },
      {
        name: 'Jump key',
        value: 'Space',
        source: 'finding',
        note: "the game's default binding; a press sets the activation flag and a release clears it, and the Inactive entry clears it, so a held key jumps once (findings/4l-3-glide-2026-12-16.md 2.1)",
      },
    ];
  }

  private vaultProvenance(v: PneumaticVault): ValueProvenance[] {
    const d = v.data;
    const dir = v.direction;
    return [
      {
        name: 'Pneumatic Vault',
        value: `${v.isActive ? `active ${v.activeTime.toFixed(2)} s, push ${Math.round(v.lastPush)} cm/s2` : v.state === 'idle' ? 'ready' : v.state}; ${d.accelerationForce} cm/s2 x (shortfall / top speed)^${d.compensationPower}, ${d.fuelUsagePerSecond} fuel/s with regeneration running; ends at 0.1 fuel`,
        source: 'data',
        note: `Ability.json ${d.id}; Falling with walking blocked, no hover force (0x145337000, findings/static-4l-2026-12-15.md B, findings/4l-2-vault-2026-12-28.md); absent, C++ defaults (0x14530db90): ${d.defaulted.join(', ')}`,
      },
      {
        name: 'Vault top speed',
        value: `${d.maxVelocityHorizontal} cm/s, horizontal only`,
        source: 'data',
        note: 'MaxVelocityHorizontal, which the push fades toward and ApplyAccumulatedForces caps (0x14557ae90); measured: 126 km/h on Kumo, 137 on Kernel (Q8, Q1)',
      },
      {
        name: 'Vault direction',
        value: v.isActive
          ? `(${dir.x.toFixed(3)}, ${dir.y.toFixed(3)}, ${dir.z.toFixed(3)})`
          : 'set while it runs',
        source: 'finding',
        note: "the dash's (0x1452d7e30) every update, zero without move input; in the air it keeps the aim's downward pitch",
      },
      {
        name: 'Vault cooldown',
        value: `${v.cooldown} s from its end${!v.isActive && v.cooldownRemaining > 0 ? ` (${v.cooldownRemaining.toFixed(2)} s left)` : ''}`,
        source: 'finding',
        note: "measured, not read: the HUD's icon (60 frames, Kumo and Decker; findings/4l-2-vault-2026-12-28.md 2.3); the code and the data give 0, cause unknown",
      },
      {
        name: 'Vault fuel mark',
        value: `${d.minFuelRequired}`,
        source: 'data',
        note: "MinFuelRequired: only the game's HUD reads it (0x1455dc600); a press starts the Vault at any fuel",
      },
      {
        name: 'Vault key',
        value: 'Left Shift, held',
        source: 'finding',
        note: "the game's default binding (the Q8 takes); a release or an empty tank ends it, and it needs a new press to start again",
      },
    ];
  }

  private burstProvenance(b: ThrottleBurst): ValueProvenance[] {
    const d = b.data;
    return [
      {
        name: 'Throttle Burst',
        value: `${b.isActive ? 'active' : b.state === 'idle' ? 'ready' : b.state}; top speed x${d.maxSpeedMultiplier}, acceleration x${d.maxAccelerationMultiplier}, yaw rate x${d.rotationRateYawMultiplier}, ground and air; walks slopes up to ${d.walkableFloorAngle ?? 'its usual'} deg`,
        source: 'data',
        note: `Ability.json ${d.id}: Multiply modifiers on the three channels (0x14530f590), the takeoff enabler and the walkable angle (0x1453189d0; findings/static-mw2-2026-12-15.md B); absent, C++ defaults (0x14530dd70): ${d.defaulted.join(', ')}`,
      },
      {
        name: 'Burst fuel',
        value: `${d.fuelUsagePerSecond}/s, regeneration blocked; needs ${d.minFuelRequired} to start, ends at 0.1`,
        source: 'data',
        note: 'FuelUsagePerSecond, MinFuelRequired (0x145337b00, 0x145317b10); measured: 27.4 % of 15 a second (M10)',
      },
      {
        name: 'Burst cooldown',
        value: `${d.reactivationCooldown} s from its end${!b.isActive && b.cooldownRemaining > 0 ? ` (${b.cooldownRemaining.toFixed(2)} s left)` : ''}`,
        source: 'finding',
        note: 'ReactivationCooldown, C++ default (0x14531a4b0)',
      },
      {
        name: 'Burst key',
        value: 'Left Shift, held',
        source: 'finding',
        note: "the game's default binding (the M10 takes); a release or an empty tank ends it, and it needs a new press to start again",
      },
    ];
  }

  private repulsorProvenance(): ValueProvenance[] {
    const r = this.repulsor;
    if (!r) return [];
    const d = r.data;
    const per = (v: number) => (v / this.movement.params.mass).toFixed(1);
    const last = r.lastImpulse;
    return [
      {
        name: 'Repulsor',
        value: `level ${d.level}: ${per(d.impulsePower)} cm/s away from the aim point, level, + ${per(d.minVerticalImpulsePower)} cm/s up${last ? `; last (${per(last.x)}, ${per(last.y)}, ${per(last.z)}) cm/s, ${r.fired} fired` : ''}`,
        source: 'data',
        note: `Ability.json ${d.id} ImpulsePower ${d.base.impulsePower}, MinVerticalImpulsePower ${d.base.minVerticalImpulsePower}, x ${d.scale.toFixed(6)} (Module.json ${d.moduleId} PrimaryParameter ${d.primaryParameter} / ${d.primaryParameterLevel1} at level 1, bSyncOwnerKickbackFromProjectileAndScaler); SetMovementMode(Falling) + AddImpulse / Mass (findings/repulsor-2026-12-07.md)`,
      },
      {
        name: 'Repulsor charges',
        value: 'always ready (E)',
        source: 'placeholder',
        note: `the game has ${d.maxCharges ?? '?'} charges and a ${d.cooldown} s cooldown at level ${d.level}; not applied (Ethan, 2026-12-07)`,
      },
    ];
  }

  private dashProvenance(dash: DashAbility): ValueProvenance[] {
    const d = dash.data;
    const m = this.movement;
    const defaulted =
      d.defaulted.length > 0
        ? `; absent, C++ defaults (0x1452cdc80): ${d.defaulted.join(', ')}`
        : '';
    const running = dash.actions
      .filter((a) => a.started && !a.finished)
      .map((a) => a.data.index);
    const modifiers = m.maxSpeedChannel.modifiers();
    const dir = dash.direction;
    return [
      {
        name: 'Dash Thrusters',
        value: `${dash.state}${dash.isActive ? ` (${dash.elapsed().toFixed(2)} of ${d.initialDuration} s, actions ${running.join(', ') || 'none'} running)` : ''}; cost ${d.usageFuelCost} over ${d.fuelConsumptionDuration} s, needs ${dash.startFuel} to start; ${d.actions.length} actions`,
        source: 'data',
        note: `Ability.json ${d.id} (actions merged over BP_Ability_DashDefault; findings step 6, session 5's state machine)${defaulted}`,
      },
      {
        name: 'Dash cooldown',
        value: `${dash.cooldown} s from activation${dash.cooldownRemaining > 0 ? ` (${dash.cooldownRemaining.toFixed(2)} s left)` : ''}`,
        source: 'finding',
        note: `the HUD's 1.2 s (72 frames, Loki and Tyr, Gearhead on or off, so its channel is not applied); Ability.json says ${d.cooldown} s, cause unknown (known gap). USAbility's CooldownPolicy default 0 starts it when the active state starts (0x1452cefe0)`,
      },
      {
        name: 'Dash direction',
        value: dash.isActive
          ? `(${dir.x.toFixed(3)}, ${dir.y.toFixed(3)}, ${dir.z.toFixed(3)})`
          : 'set when a dash starts',
        source: 'finding',
        note: "0x1452d7e30's player path from AimTarget - capsule (the traced crosshair point, camera/aim_trace.ts); firing range D1 (ground W, D, S and none along the camera yaw, never upward in the air) and D1b (downward air dashes land within 5 frames)",
      },
      {
        name: 'Dash top speed',
        value:
          modifiers.length > 0
            ? `MaxSpeedChannel: ${m.maxSpeedChannel.describe()} now`
            : 'MaxSpeedChannel unmodified now',
        source: 'finding',
        note: "the first action's MaxSpeedModifier (Add) adds to the channel after any Multiply and Grow (stat_channel.ts, findings/talent-buffs-2026-12-08.md); measured (firing range D2, Loki: 116 km/h to a 200-201 km/h peak)",
      },
      {
        name: 'Dash key',
        value: 'Left Shift',
        source: 'finding',
        note: "the game's default binding (firing-range item K1, Ethan 2026-11-22); Enhanced Input's Started sets the activation flag, Completed clears it (0x1455786e0, 0x145589ea0; findings/static-gaps.md section 6)",
      },
    ];
  }
}
