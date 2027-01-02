/**
 * What the robot's movement does to the world around it: dust under fast
 * feet, in its wake when it skims the ground and where it lands, thrust from
 * its nozzles, light trails while Ram is active, the Repulsor's blast, and
 * the smoke and embers of a destroyed dummy. Fed once per simulated frame,
 * drawn at any time up to it. Drawing only, and the same for the same run.
 */
import * as THREE from 'three';
import type { CollisionWorld } from '../../../../movement/collision/world';
import {
  add,
  addScaled,
  cross,
  safeNormal2D,
  scale,
  size,
  size2D,
  UP,
  vec,
  ZERO,
  type Vec3,
} from '../../../../movement/math/vec';
import type { RamHit, RamSession } from '../../../../movement/ram/ram_session';
import type { DrawnFrame } from '../drawn_frame';
import { hash } from '../debris';
import type { Nozzle } from '../ram_visual';
import { Jets } from './jets';
import { Particles } from './particles';
import { Shocks } from './shock';
import { Trail } from './trail';

const DUST = new THREE.Color(0.34, 0.27, 0.235);
const SMOKE = new THREE.Color(0.075, 0.068, 0.072);
const EMBER = new THREE.Color(2.6, 0.75, 0.16);
const FLASH = new THREE.Color(1.5, 0.75, 0.32);

/** Skimming lower than this stirs the ground up, cm. */
const WAKE_HEIGHT = 900;
const FAST = 1500;
/** The trails leave the body here: across it and over its centre, cm. */
const TRAIL_AT = { side: 330, up: 330 };

const three = (v: Vec3): THREE.Vector3 => new THREE.Vector3(v.x, v.y, v.z);

export class MotionFx {
  /** In UE space, world. */
  readonly group = new THREE.Group();
  readonly jets: Jets;
  private readonly dust = new Particles(2600, false);
  private readonly embers = new Particles(1600, true);
  private readonly shocks = new Shocks();
  private readonly trails = [new Trail(), new Trail()];
  private seed = 0;
  private fired = 0;
  private falling = false;
  private fallSpeed = 0;

  constructor(
    private readonly world: CollisionWorld,
    nozzles: readonly Nozzle[]
  ) {
    this.jets = new Jets(nozzles);
    this.group.add(
      this.dust.mesh,
      this.embers.mesh,
      this.shocks.group,
      ...this.trails.map((t) => t.mesh)
    );
  }

  private random(): number {
    return hash(++this.seed);
  }

  /** -1 to 1. */
  private spread(): number {
    return 2 * this.random() - 1;
  }

  /** After a simulated frame. */
  step(ram: RamSession, hits: readonly RamHit[], dt: number): void {
    if (!(dt > 0)) return;
    const { movement, robot } = ram.session;
    const { velocity, location } = movement;
    const foot = vec(
      location.x,
      location.y,
      location.z - movement.capsule.halfHeight
    );
    const way = safeNormal2D(velocity);
    const speed = size(velocity);
    const now = ram.time;
    const falling = movement.isFalling();

    const fired = robot.repulsor?.fired ?? 0;
    if (fired > this.fired) {
      const aim = (ram.torsoYaw * Math.PI) / 180;
      this.blast(now, location, vec(Math.cos(aim), Math.sin(aim), 0));
    }
    this.fired = fired;

    if (this.falling && !falling) this.landing(now, foot, velocity);
    if (!this.falling && falling)
      this.ring(now, foot, scale(way, speed * 0.1), 14, 500);
    this.falling = falling;
    if (falling) this.fallSpeed = velocity.z;

    const level = size2D(velocity);
    if (level > FAST) {
      const ground = falling ? this.groundUnder(foot) : foot;
      if (ground) {
        const closeness = 1 - (foot.z - ground.z) / WAKE_HEIGHT;
        this.wake(now, ground, way, level, closeness, dt);
      }
    }
    const active = ram.ability.isActive;
    const strength = active ? Math.min(1, level / 9000) ** 2 : 0;
    this.trails.forEach((trail, i) =>
      trail.add(now, this.trailHead(location, way, i), strength)
    );
    for (const hit of hits) this.impact(now, hit, way);
    this.world.takeStats();
  }

  private trailHead(centre: Vec3, way: Vec3, i: number): THREE.Vector3 {
    const right = cross(UP, way);
    return three(
      addScaled(
        addScaled(centre, right, i === 0 ? -TRAIL_AT.side : TRAIL_AT.side),
        UP,
        TRAIL_AT.up
      )
    );
  }

  private groundUnder(foot: Vec3): Vec3 | null {
    const hit = this.world.lineTrace(
      addScaled(foot, UP, 50),
      addScaled(foot, UP, -WAKE_HEIGHT)
    );
    return hit && !hit.startPenetrating ? hit.impactPoint : null;
  }

  /** Dust pulled up behind it. */
  private wake(
    now: number,
    ground: Vec3,
    way: Vec3,
    speed: number,
    closeness: number,
    dt: number
  ): void {
    const right = cross(UP, way);
    const k = Math.min(1, speed / 9000) * closeness;
    const count = Math.round(k * 420 * dt + this.random() * 0.8);
    for (let i = 0; i < count; i++) {
      const side = this.spread();
      this.dust.add({
        born: now - dt * this.random(),
        life: 0.9 + 1.3 * this.random(),
        at: addScaled(
          addScaled(ground, right, side * 320),
          way,
          -speed * dt * this.random()
        ),
        velocity: add(
          add(
            scale(way, speed * 0.16 * this.random()),
            scale(right, side * 900 * k)
          ),
          vec(0, 0, 150 + 620 * k * this.random())
        ),
        drag: 2.2,
        gravity: 60,
        from: 70,
        to: 330 + 420 * k * this.random(),
        color: DUST,
        opacity: 0.34 * k,
      });
    }
  }

  /** A ring of dust along the ground. */
  private ring(
    now: number,
    at: Vec3,
    drift: Vec3,
    count: number,
    speed: number
  ): void {
    for (let i = 0; i < count; i++) {
      const angle = ((i + this.random()) / count) * 2 * Math.PI;
      const out = vec(Math.cos(angle), Math.sin(angle), 0);
      this.dust.add({
        born: now,
        life: 1 + 1.4 * this.random(),
        at: addScaled(at, out, 200),
        velocity: add(
          add(scale(out, speed * (0.6 + 0.7 * this.random())), drift),
          vec(0, 0, speed * 0.28 * this.random())
        ),
        drag: 2.6,
        gravity: 40,
        from: 90,
        to: 260 + speed * 0.22 * (0.6 + this.random()),
        color: DUST,
        opacity: 0.42,
      });
    }
  }

  private landing(now: number, foot: Vec3, velocity: Vec3): void {
    const force = Math.min(1, Math.abs(this.fallSpeed) / 6000);
    if (force < 0.08) return;
    this.ring(
      now,
      foot,
      scale(vec(velocity.x, velocity.y, 0), 0.16),
      Math.round(20 + 90 * force),
      700 + 2400 * force
    );
    this.sparks(now, foot, scale(velocity, 0.35), Math.round(70 * force), 1500);
  }

  /** The Repulsor: a pulse thrown from its front along `aim`, and what the
   * push does where it stands. */
  private blast(now: number, at: Vec3, aim: Vec3): void {
    const muzzle = addScaled(at, aim, 800);
    for (let i = 0; i < 5; i++)
      this.shocks.add({
        time: now + 0.035 * i,
        at: three(muzzle),
        reach: 650 + 260 * i,
        velocity: three(scale(aim, 7500 - 900 * i)),
        seconds: 0.5,
      });
    this.shocks.add({ time: now, at: three(muzzle), reach: 1700 });
    this.flash(now, muzzle, 800, 0.13);
    const ground = this.groundUnder(addScaled(muzzle, UP, -700));
    if (ground) this.ring(now, ground, scale(aim, 1900), 90, 3000);
    this.sparks(now, muzzle, scale(aim, 5200), 130, 1500);
  }

  private flash(now: number, at: Vec3, radius: number, life: number): void {
    for (let i = 0; i < 3; i++)
      this.embers.add({
        born: now,
        life: life * (1 + 0.4 * i),
        at,
        velocity: ZERO,
        drag: 1,
        gravity: 0,
        from: radius * 0.5,
        to: radius * (1 + 0.5 * i),
        color: FLASH,
        opacity: 0.55,
      });
  }

  private sparks(
    now: number,
    at: Vec3,
    drift: Vec3,
    count: number,
    speed: number
  ): void {
    for (let i = 0; i < count; i++)
      this.embers.add({
        born: now,
        life: 0.35 + 1.1 * this.random() ** 2,
        at,
        velocity: add(
          scale(drift, 0.4 + 0.9 * this.random()),
          scale(vec(this.spread(), this.spread(), 0.2 + this.random()), speed)
        ),
        drag: 0.9,
        gravity: 1500,
        from: 16 + 14 * this.random(),
        to: 3,
        color: EMBER,
        opacity: 1,
      });
  }

  private impact(now: number, hit: RamHit, way: Vec3): void {
    const { point, strength, killed, speed } = hit;
    this.shocks.add({
      time: now,
      at: three(point),
      reach: 1400 + 2400 * strength,
    });
    this.flash(now, point, 300 + 350 * strength, 0.09);
    this.sparks(
      now,
      point,
      scale(way, speed * 0.55),
      Math.round(60 + 260 * strength),
      2600
    );
    if (!killed) return;
    for (let i = 0; i < 120; i++) {
      const out = vec(this.spread(), this.spread(), this.spread() * 0.7 + 0.25);
      const fast = this.random();
      this.dust.add({
        born: now,
        life: 0.7 + 1.3 * this.random(),
        at: addScaled(point, out, 350),
        velocity: add(scale(way, speed * 0.75 * fast), scale(out, 1500)),
        drag: 1.5,
        gravity: -40,
        from: 110,
        to: 420 + 620 * this.random(),
        color: i % 3 === 0 ? DUST : SMOKE,
        opacity: 0.34,
      });
    }
  }

  /** `seconds` of drawn time since the last draw. */
  draw(frame: DrawnFrame, seconds: number): void {
    const { time, centre, velocity, thrust } = frame;
    this.dust.draw(time);
    this.embers.draw(time);
    this.shocks.draw(time);
    const way = safeNormal2D(velocity);
    this.trails.forEach((trail, i) =>
      trail.draw(time, this.trailHead(centre, way, i))
    );
    this.jets.draw(time, thrust, seconds);
  }

  clear(): void {
    this.dust.clear();
    this.embers.clear();
    this.shocks.clear();
    for (const trail of this.trails) trail.clear();
    this.fired = 0;
    this.falling = false;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.dust.dispose();
    this.embers.dispose();
    this.shocks.dispose();
    for (const trail of this.trails) trail.dispose();
    this.jets.dispose();
  }
}
