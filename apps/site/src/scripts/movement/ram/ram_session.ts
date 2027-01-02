/**
 * The ram bot prototype's session: a movement session, the dummies and the
 * contact between them. Drive mode, the tests and the replay all step this
 * one class, so a run with hits replays exactly. The robot is stock but for
 * what the Ram ability does while active.
 *
 * Per frame: the robot moves (the stock update), the wall refund, the speed
 * sampled for the hold, the dummies move, and the robot's path over the
 * frame is swept against each of them.
 */
import type { Capsule } from '../collision/world';
import { fixupDeltaSeconds } from '../engine/world_tick';
import type { InputState } from '../input/input_state';
import {
  add,
  addScaled,
  cross,
  dot,
  safeNormal2D,
  scale,
  size,
  sub,
  UP,
  vec,
  type Vec3,
} from '../math/vec';
import {
  MovementSession,
  type FrameStats,
  type SessionOptions,
} from '../session';
import { normalizeAxis } from '../rules/rotator';
import {
  along,
  contactPoint,
  firstContact,
  overlapDepth,
  type Path,
} from './contact';
import { Enemy, ENEMY_CAPSULE, RESPAWN_SECONDS, type EnemySpec } from './enemy';
import { refundWall, SpeedHold } from './momentum';
import type { RamAbility } from './ram_ability';
import { ramDamage, type RamTuning } from './ram_tuning';
import { RepulsorCharges } from './repulsor_charges';

/** A surface this steep counts as a wall. */
const WALL_NORMAL_Z = 0.5;
/** Two bodies this far apart have separated, cm. */
const SEPARATED = 10;
/** How fast an enemy in the way is moved aside, cm/s. */
const PUSH_SPEED = 2500;
/** A survivor's throw: shares of the speed it was hit with, forwards and
 * to the side, between two speeds (cm/s), and upwards. */
const THROW = { forward: 0.5, side: 0.6, min: 2000, max: 9000, up: 700 };

/** How fast the torso turns after the view, degrees per second. Drawn only:
 * the push goes by the aim, as in the game. */
const TORSO_TURN_RATE = 420;

/** What a run needs besides the movement's own setup. */
export interface RamSetup {
  tuning: RamTuning;
  dummies: EnemySpec[];
}

export interface RamHit {
  /** Index into `enemies`. */
  enemy: number;
  /** The share of full HP it took, at most 1. */
  strength: number;
  killed: boolean;
  point: Vec3;
  /** The speed that counted, cm/s. */
  speed: number;
}

export interface RamFrame {
  stats: FrameStats;
  hits: RamHit[];
}

export class RamSession {
  readonly session: MovementSession;
  readonly enemies: readonly Enemy[];
  readonly charges: RepulsorCharges;
  /** Simulated time since the start, s. */
  time = 0;
  /** Where the torso faces, UE degrees: it follows the view. */
  torsoYaw: number;
  private readonly hold = new SpeedHold();
  private hitWall = false;

  constructor(
    private readonly options: SessionOptions,
    readonly setup: RamSetup
  ) {
    const { tuning, dummies } = setup;
    this.session = new MovementSession({
      ...options,
      ram: tuning,
    });
    this.charges = new RepulsorCharges(tuning);
    this.torsoYaw = options.spawnYaw ?? 0;
    const { movement, robot } = this.session;
    if (robot.repulsor) robot.repulsor.limit = this.charges;
    movement.onBlocked = (hit) => {
      if (Math.abs(hit.normal.z) < WALL_NORMAL_Z) this.hitWall = true;
    };
    this.enemies = dummies.map(
      (spec) => new Enemy(spec, options.collision, tuning.dummyHp)
    );
  }

  get tuning(): RamTuning {
    return this.setup.tuning;
  }

  get ability(): RamAbility {
    const { ram } = this.session.robot;
    if (!ram) throw new Error('a ram session always has the ability');
    return ram;
  }

  /** The speed a hit would count now, cm/s (0 while inactive). */
  get heldSpeed(): number {
    return this.hold.best(this.time, this.tuning.holdSeconds);
  }

  /** The held speed over the highest speed the robot can drive at. */
  get charge(): number {
    const { movement, robot } = this.session;
    const cap =
      movement.properties.maxWalkingSpeed *
      this.tuning.speedCap *
      (robot.burst?.data.maxSpeedMultiplier ?? 1);
    return this.heldSpeed / cap;
  }

  /** The body that hits enemies: the map still meets the stock capsule. It
   * stands on the same ground, so a larger one reaches higher. */
  get contactCapsule(): Capsule {
    const { radius, halfHeight } = this.session.movement.capsule;
    const reach = this.tuning.contactRadius;
    return { radius: reach, halfHeight: (halfHeight * reach) / radius };
  }

  private contactCentre(location: Vec3): Vec3 {
    const rise =
      this.contactCapsule.halfHeight - this.session.movement.capsule.halfHeight;
    return addScaled(location, UP, rise);
  }

  update(frameSeconds: number, input: InputState): RamFrame {
    const { movement } = this.session;
    const from = movement.location;
    const velocity = movement.velocity;
    this.hitWall = false;
    const stats = this.session.update(frameSeconds, input);
    if (stats.steps === 0) return { stats, hits: [] };
    const dt = fixupDeltaSeconds(frameSeconds);
    this.time += dt;
    this.charges.tick(dt);
    const most = TORSO_TURN_RATE * dt;
    const turn = normalizeAxis(input.viewYaw - this.torsoYaw);
    this.torsoYaw = normalizeAxis(
      this.torsoYaw + Math.max(-most, Math.min(most, turn))
    );
    const active = this.ability.isActive;
    if (stats.fellOutOfWorld || !active) this.hold.clear();
    if (active) {
      if (this.hitWall)
        movement.velocity = refundWall(
          velocity,
          movement.velocity,
          this.tuning.wallRefund
        );
      this.hold.add(this.time, size(movement.velocity));
    }
    const robot: Path = {
      from: this.contactCentre(stats.fellOutOfWorld ? movement.location : from),
      to: this.contactCentre(movement.location),
    };
    const hits = this.contacts(dt, robot, active);
    // The dummies' sweeps are not the movement's.
    this.options.collision.takeStats();
    return { stats, hits };
  }

  /** A new robot there; the dummies stay as they are. */
  respawnAt(location: Vec3, yaw: number): void {
    this.session.respawnAt(location, yaw);
    this.torsoYaw = yaw;
    this.hold.clear();
  }

  resetDummies(): void {
    for (const enemy of this.enemies)
      enemy.spawn(this.tuning.dummyHp, this.time);
  }

  private contacts(dt: number, robot: Path, active: boolean): RamHit[] {
    const shape = this.contactCapsule;
    const met: { index: number; time: number; path: Path }[] = [];
    this.enemies.forEach((enemy, index) => {
      if (enemy.diedAt !== null) {
        this.maybeRespawn(enemy, enemy.diedAt, robot.to, shape);
        return;
      }
      const path = { from: enemy.location, to: enemy.location };
      enemy.step(dt, this.time);
      path.to = enemy.location;
      const time = firstContact(robot, shape, path, ENEMY_CAPSULE);
      if (time !== null) met.push({ index, time, path });
      else if (
        overlapDepth(robot.to, shape, enemy.location, ENEMY_CAPSULE) <
        -SEPARATED
      )
        enemy.spent = false;
    });
    met.sort((a, b) => a.time - b.time || a.index - b.index);
    const hits: RamHit[] = [];
    for (const { index, time, path } of met) {
      const enemy = this.enemies[index];
      const at = along(robot, time);
      const there = along(path, time);
      const towards = dot(sub(robot.to, robot.from), sub(there, at)) > 0;
      if (active && !enemy.spent && towards)
        hits.push(this.hit(index, at, there, robot));
      if (enemy.alive) this.pushAside(enemy, robot, dt);
    }
    return hits;
  }

  private maybeRespawn(
    enemy: Enemy,
    diedAt: number,
    robot: Vec3,
    shape: Capsule
  ): void {
    if (this.time - diedAt < RESPAWN_SECONDS) return;
    // Not on top of the robot.
    const gap = -overlapDepth(robot, shape, enemy.spec.home, ENEMY_CAPSULE);
    if (gap > SEPARATED) enemy.spawn(this.tuning.dummyHp, this.time);
  }

  private hit(index: number, at: Vec3, there: Vec3, robot: Path): RamHit {
    const { movement } = this.session;
    const enemy = this.enemies[index];
    const { tuning } = this;
    const speed = this.heldSpeed;
    const damage = ramDamage(tuning, speed);
    const way = safeNormal2D(sub(robot.to, robot.from));
    const thrown = Math.min(THROW.max, Math.max(THROW.min, speed));
    const side = sideOf(way, sub(there, at));
    const point = contactPoint(at, this.contactCapsule, there, ENEMY_CAPSULE);
    const { killed } = enemy.takeHit(
      damage,
      { time: this.time, point, velocity: scale(way, speed) },
      add(
        scale(way, THROW.forward * thrown),
        addScaled(vec(0, 0, THROW.up), side, THROW.side * thrown)
      )
    );
    movement.velocity = scale(
      movement.velocity,
      killed ? tuning.keepOnKill : tuning.keepOnHit
    );
    return {
      enemy: index,
      strength: Math.min(1, damage / enemy.maxHp),
      killed,
      point,
      speed,
    };
  }

  /** Nothing blocks the robot: an enemy it overlaps is moved out of its
   * way, to the side it is already on. */
  private pushAside(enemy: Enemy, robot: Path, dt: number): void {
    const depth = overlapDepth(
      robot.to,
      this.contactCapsule,
      enemy.location,
      ENEMY_CAPSULE
    );
    if (depth <= 0) return;
    const apart = sub(enemy.location, robot.to);
    const way = safeNormal2D(sub(robot.to, robot.from));
    const out = safeNormal2D(
      addScaled(safeNormal2D(apart), sideOf(way, apart), 2)
    );
    enemy.push(scale(out, Math.min(depth, PUSH_SPEED * dt)), robot.to);
  }
}

/** The level direction across `way` towards the side `offset` is on (its
 * right when dead ahead); zero when not moving. */
function sideOf(way: Vec3, offset: Vec3): Vec3 {
  const right = cross(UP, way);
  return scale(right, dot(offset, right) < 0 ? -1 : 1);
}
