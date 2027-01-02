/**
 * The ram bot prototype's dummies: capsules with HP that stand, or strafe
 * along a path, get thrown by a hit and come back 3 s after dying. They move
 * with the collision world's sweeps, so walls stop them, but they are not in
 * it: the robot's movement, aim and camera never see them. Everything
 * depends only on simulated time, so a replay moves them the same way.
 */
import type { Capsule, CollisionWorld } from '../collision/world';
import {
  add,
  addScaled,
  dot,
  planeProject,
  scale,
  size,
  size2D,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../math/vec';
import { ROBOT_CAPSULE } from '../rules/tuned_movement';

export const ENEMY_CAPSULE: Capsule = ROBOT_CAPSULE;
export const RESPAWN_SECONDS = 3;
/** The lost part of an HP bar stays lit, then drains (s since the hit). */
export const BAR_LIT_SECONDS = 0.7;
export const BAR_DRAIN_SECONDS = 0.5;

const GRAVITY = -1680;
/** Share of the thrown speed lost per second, sliding and flying. */
const SLIDE_DECAY = 2.2;
const AIR_DECAY = 0.3;
const WALKABLE_Z = 0.7;
/** How far the ground is followed down, cm. */
const GROUND_SNAP = 60;
/** Kept between the capsule and a surface, cm. */
const SKIN = 0.2;
const SLIDES = 4;

export interface EnemySpec {
  /** The chassis it is drawn as (a CharacterModule id). */
  chassisId: string;
  /** The capsule's centre, and the way it faces, degrees. */
  home: Vec3;
  yaw: number;
  /** Strafe from `home - reach` to `home + reach` and back; null: stand. */
  patrol: { reach: Vec3; speed: number } | null;
}

/** What the drawing needs of the last hit it took. */
export interface EnemyHit {
  /** Simulated time, s. */
  time: number;
  /** HP the bar still showed as lit when it landed. */
  litFrom: number;
  killed: boolean;
  /** Where the enemy was, the contact point and the robot's velocity. */
  location: Vec3;
  point: Vec3;
  velocity: Vec3;
}

/** A back-and-forth path's place at a time, and its direction (+1, -1). */
export function patrolAt(
  { home, patrol }: EnemySpec,
  time: number
): { location: Vec3; direction: number } {
  if (!patrol) return { location: home, direction: 1 };
  const length = 2 * size(patrol.reach);
  // Starts in the middle, moving towards +reach.
  const phase = ((time * patrol.speed) / length + 0.5) % 2;
  const back = phase > 1;
  const t = back ? 2 - phase : phase;
  return {
    location: addScaled(home, patrol.reach, 2 * t - 1),
    direction: back ? -1 : 1,
  };
}

/** The share of full HP the bar still shows at `time`, the part just lost
 * included: lit for a moment, then draining. */
export function litShare(
  enemy: Pick<Enemy, 'hp' | 'maxHp' | 'lastHit'>,
  time: number
): number {
  const { hp, maxHp, lastHit } = enemy;
  if (!lastHit) return hp / maxHp;
  const t = (time - lastHit.time - BAR_LIT_SECONDS) / BAR_DRAIN_SECONDS;
  const left = 1 - Math.min(1, Math.max(0, t));
  return (hp + (lastHit.litFrom - hp) * left) / maxHp;
}

export class Enemy {
  hp: number;
  maxHp: number;
  location: Vec3;
  /** What is left of the throw, cm/s. */
  velocity: Vec3 = ZERO;
  /** Simulated time of death; null: alive. */
  diedAt: number | null = null;
  lastHit: EnemyHit | null = null;
  /** Hit in this pass: no second hit until the bodies have separated. */
  spent = false;
  private grounded = true;

  constructor(
    readonly spec: EnemySpec,
    private readonly world: CollisionWorld,
    hp: number
  ) {
    this.hp = this.maxHp = hp;
    this.location = spec.home;
  }

  get alive(): boolean {
    return this.diedAt === null;
  }

  spawn(hp: number, time: number): void {
    this.hp = this.maxHp = hp;
    this.location = patrolAt(this.spec, time).location;
    this.velocity = ZERO;
    this.diedAt = null;
    this.lastHit = null;
    this.spent = false;
    this.grounded = true;
  }

  takeHit(
    damage: number,
    hit: Pick<EnemyHit, 'time' | 'point' | 'velocity'>,
    thrown: Vec3
  ): EnemyHit {
    const litFrom = litShare(this, hit.time) * this.maxHp;
    this.hp = Math.max(0, this.hp - damage);
    this.spent = true;
    const killed = this.hp === 0;
    if (killed) this.diedAt = hit.time;
    else {
      this.velocity = thrown;
      this.grounded = false;
    }
    this.lastHit = { ...hit, litFrom, killed, location: this.location };
    return this.lastHit;
  }

  /** One frame of its own movement, ending at simulated time `time`. */
  step(dt: number, time: number): void {
    if (!this.alive) return;
    if (!this.grounded || size2D(this.velocity) > 50) {
      this.slideAndFall(dt);
      return;
    }
    this.velocity = ZERO;
    const { patrol } = this.spec;
    if (!patrol) return;
    const to = sub(patrolAt(this.spec, time).location, this.location);
    const level = vec(to.x, to.y, 0);
    const distance = size2D(level);
    // On its path it keeps up with it; thrown off, it hurries back.
    const most = patrol.speed * 1.5 * dt;
    if (distance > 0) this.move(scale(level, Math.min(1, most / distance)));
    this.followGround();
  }

  /** Push it out of the robot's way by `delta` (level). Pinned against a
   * wall it goes sideways along it, away from `from`. */
  push(delta: Vec3, from: Vec3): void {
    const start = this.location;
    const wall = this.move(delta);
    const wanted = size(delta);
    const done = size(sub(this.location, start));
    if (wall && done < wanted / 2) {
      const tangent = vec(-wall.y, wall.x, 0);
      const side = dot(tangent, sub(this.location, from)) < 0 ? -1 : 1;
      this.move(scale(tangent, side * (wanted - done)));
    }
    if (this.grounded) this.followGround();
  }

  private slideAndFall(dt: number): void {
    const keep = Math.exp(-(this.grounded ? SLIDE_DECAY : AIR_DECAY) * dt);
    const v = this.velocity;
    this.velocity = vec(v.x * keep, v.y * keep, v.z + GRAVITY * dt);
    this.grounded = false;
    this.move(scale(this.velocity, dt));
    if (this.grounded) this.followGround();
  }

  /** Move by `delta`, sliding along what is in the way; the last wall's
   * normal (null: none). Never ends inside or behind a surface: every
   * step is a sweep. */
  private move(delta: Vec3): Vec3 | null {
    let left = delta;
    let wall: Vec3 | null = null;
    for (let i = 0; i < SLIDES && size(left) > 1e-3; i++) {
      const to = add(this.location, left);
      const hit = this.world.sweepCapsule(this.location, to, ENEMY_CAPSULE, {
        ignoreOverlapsMovingOut: true,
      });
      if (!hit) {
        this.location = to;
        return wall;
      }
      if (hit.startPenetrating) {
        this.location = addScaled(
          this.location,
          hit.normal,
          hit.penetrationDepth + SKIN
        );
      } else {
        this.location = addScaled(hit.location, hit.normal, SKIN);
        left = scale(left, 1 - hit.time);
      }
      if (hit.normal.z > WALKABLE_Z) {
        this.grounded = true;
        this.velocity = vec(this.velocity.x, this.velocity.y, 0);
      } else {
        wall = hit.normal;
        if (dot(this.velocity, wall) < 0)
          this.velocity = planeProject(this.velocity, wall);
      }
      if (dot(left, hit.normal) < 0) left = planeProject(left, hit.normal);
    }
    return wall;
  }

  private followGround(): void {
    const down = addScaled(this.location, vec(0, 0, -1), GROUND_SNAP);
    const hit = this.world.sweepCapsule(this.location, down, ENEMY_CAPSULE);
    if (!hit) this.grounded = false;
    else if (!hit.startPenetrating && hit.normal.z > WALKABLE_Z)
      this.location = addScaled(hit.location, hit.normal, SKIN);
  }
}
