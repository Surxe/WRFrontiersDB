/**
 * Where the cinematic's camera is at any moment of the playback. Every
 * shot's whole move is planned before it plays: placed from the run, kept
 * out of the map, then smoothed over playback time, so nothing pops or
 * jitters. UE cm.
 */
import type { CollisionWorld } from '../../../../movement/collision/world';
import {
  add,
  addScaled,
  dot,
  lerp,
  safeNormal,
  scale,
  size,
  sub,
  UP,
  vec,
  withZ,
  ZERO,
  type Vec3,
} from '../../../../movement/math/vec';
import { Clock, type Shot } from './shot_list';
import { offset, rightOf, type Timeline } from './timeline';

export interface CameraPose {
  location: Vec3;
  target: Vec3;
  /** Vertical field of view, degrees. */
  fov: number;
  /** The horizon's tilt, degrees. */
  roll: number;
  /** Blur towards the edges, 0 to 1. */
  rush: number;
}

/** Kept between the camera and the map, cm. */
const PROBE = { radius: 130, halfHeight: 130 };
/** From the capsule's centre to the feet. */
const FEET = -700;
/** A dummy this close to the line of sight blocks it, cm. */
const CLEAR_OF_ENEMY = 900;
/** A standing camera this close to the robot's path would be run over. */
const CLEAR_OF_PATH = 850;

/** The camera at `wanted`, or in front of what stands between it and its
 * subject. */
export function clearCamera(
  world: CollisionWorld,
  subject: Vec3,
  wanted: Vec3
): Vec3 {
  const hit = world.sweepCapsule(subject, wanted, PROBE);
  world.takeStats();
  return !hit || hit.startPenetrating ? wanted : hit.location;
}

const smooth = (t: number): number => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

/** A weighted mean over the neighbours within three `spread`s (steps). */
function blur<T>(
  values: readonly T[],
  spread: number,
  sum: (items: readonly { value: T; weight: number }[]) => T
): T[] {
  const reach = Math.ceil(spread * 3);
  return values.map((_, i) => {
    // As far to one side as to the other, so that the ends stay put.
    const side = Math.min(reach, i, values.length - 1 - i);
    const items: { value: T; weight: number }[] = [];
    let total = 0;
    for (let j = -side; j <= side; j++) {
      const weight = Math.exp(-0.5 * (j / spread) ** 2);
      total += weight;
      items.push({ value: values[i + j], weight });
    }
    return sum(
      items.map(({ value, weight }) => ({ value, weight: weight / total }))
    );
  });
}
const blurVec = (values: readonly Vec3[], spread: number): Vec3[] =>
  blur(values, spread, (items) =>
    items.reduce(
      (sum, { value, weight }) => addScaled(sum, value, weight),
      ZERO
    )
  );
const blurNumber = (values: readonly number[], spread: number): number[] =>
  blur(values, spread, (items) =>
    items.reduce((sum, { value, weight }) => sum + value * weight, 0)
  );

/** Where an impact can be seen from: which side of the path, how far round
 * towards the front (degrees), and how far off. */
interface Stand {
  side: number;
  angle: number;
  far: number;
}
const STANDS: readonly Stand[] = [30, 52, 68, 8, -30].flatMap((angle) =>
  [3100, 2500].flatMap((far) => [1, -1].map((side) => ({ side, angle, far })))
);
/** The cosine of the angle two bodies need between them to be told apart:
 * 15 degrees. */
const APART = Math.cos(Math.PI / 12);
/** It swings by this to each side of its stand, degrees. */
const SWING = 13;

interface Plan {
  /** At a simulated time, `through` the shot's playback (0 to 1). */
  pose(time: number, through: number): CameraPose;
  /** Seconds of playback the move and the aim are smoothed over. */
  settle: number;
  aim: number;
  /** It moves with the robot: kept clear of the map at every step. */
  travels: boolean;
}

export class CameraDirector {
  private readonly tracks: { from: number; poses: CameraPose[] }[];

  constructor(
    private readonly world: CollisionWorld,
    private readonly timeline: Timeline,
    shots: readonly Shot[],
    private readonly clock: Clock
  ) {
    this.tracks = shots.map((shot) => this.track(shot, shots));
  }

  /** The pose at `played` seconds of playback, in the shot of that index. */
  pose(shot: number, played: number): CameraPose {
    const { from, poses } = this.tracks[shot];
    const at = Math.min(
      poses.length - 1,
      Math.max(0, (played - from) / Clock.STEP)
    );
    const i = Math.min(poses.length - 1, Math.floor(at));
    const a = poses[i];
    const b = poses[Math.min(poses.length - 1, i + 1)];
    const k = at - i;
    return {
      location: lerp(a.location, b.location, k),
      target: lerp(a.target, b.target, k),
      fov: mix(a.fov, b.fov, k),
      roll: mix(a.roll, b.roll, k),
      rush: mix(a.rush, b.rush, k),
    };
  }

  private track(shot: Shot, shots: readonly Shot[]) {
    const plan = this.plan(shot, shots);
    const from = this.clock.played(shot.from);
    const to = this.clock.played(shot.to);
    const count = Math.max(2, Math.ceil((to - from) / Clock.STEP) + 1);
    const raw = Array.from({ length: count }, (_, i) => {
      const time = this.clock.simulated(from + i * Clock.STEP);
      return { time, ...plan.pose(time, i / (count - 1)) };
    });
    const settle = plan.settle / Clock.STEP;
    let locations = blurVec(
      raw.map((p) => p.location),
      settle
    );
    if (plan.travels) {
      // How much of the way out stays free, its dips widened, then smoothed.
      const subjects = raw.map((p) => this.timeline.robotAt(p.time));
      const free = locations.map((at, i) => {
        const clear = clearCamera(this.world, subjects[i], at);
        return (
          size(sub(clear, subjects[i])) /
          Math.max(1, size(sub(at, subjects[i])))
        );
      });
      const widened = free.map((_, i) =>
        Math.min(...free.slice(Math.max(0, i - 14), i + 15))
      );
      const eased = blurNumber(widened, 7);
      locations = locations.map((at, i) =>
        lerp(subjects[i], at, Math.min(eased[i], free[i]))
      );
    }
    const targets = blurVec(
      raw.map((p) => p.target),
      plan.aim / Clock.STEP
    );
    return {
      from,
      poses: raw.map(({ fov, roll, rush }, i) => ({
        location: locations[i],
        target: targets[i],
        fov,
        roll,
        rush,
      })),
    };
  }

  private plan(shot: Shot, shots: readonly Shot[]): Plan {
    switch (shot.kind) {
      case 'hero':
        return this.hero(shot);
      case 'windup':
        return this.windup(shot, this.sideBefore(shot, shots));
      case 'launch':
        return this.launch(shot, this.sideBefore(shot, shots));
      case 'chase':
        return this.chase(shot, this.roomierSide(shot));
      case 'impact':
        return this.impact(shot);
      case 'after':
        return this.after(shot);
    }
  }

  // ---- The shots ----

  /** From the ground in front of it, a long lens, creeping closer as the
   * glow comes on and it sets off. */
  private hero(shot: Shot): Plan {
    const { timeline } = this;
    const at = timeline.robotAt(shot.beat - 0.1);
    const way = timeline.headingAt(shot.beat + 0.5);
    const side = this.freeSide(shot, (s) =>
      offset(at, way, 2700, s * 950, -400)
    );
    const ground = at.z + FEET;
    return {
      settle: 0.1,
      aim: 0.2,
      travels: false,
      pose: (time, through) => {
        const robot = timeline.robotAt(time);
        const ahead = mix(2900, 2950, smooth(through));
        const across = side * mix(1250, 800, through);
        return {
          location: withZ(
            offset(at, way, ahead, across, 0),
            ground + mix(330, 560, through)
          ),
          target: offset(
            robot,
            way,
            180,
            side * 160,
            mix(330, 300, smooth(through))
          ),
          fov: mix(27, 31, through),
          roll: side * -1.5,
          rush: 0,
        };
      },
    };
  }

  /** Behind it, a long lens: it turns round to face the camera, fires at
   * it, and is thrown away backwards. */
  private windup(shot: Shot, wanted: number): Plan {
    const { timeline } = this;
    const way = timeline.headingAt(shot.beat + 0.1);
    const start = timeline.robotAt(shot.from);
    const blast = timeline.robotAt(shot.beat);
    const spot = (s: number): Vec3 =>
      this.onGround(offset(start, way, -900, s * 900, 0), 300);
    const location = spot(this.freeSide(shot, spot, wanted));
    return {
      settle: 0.1,
      aim: 0.12,
      travels: false,
      pose: (time, through) => {
        const after = smooth((time - shot.beat) / 0.3);
        const robot = timeline.robotAt(time);
        return {
          location: addScaled(location, way, 260 * through),
          // It leaves the frame's middle before the pan catches up.
          target: addScaled(
            lerp(robot, lerp(blast, robot, 0.75), after),
            UP,
            120
          ),
          fov: mix(mix(44, 25, smooth(through * 1.5)), 32, after),
          roll: 0,
          rush: 0,
        };
      },
    };
  }

  /** Behind the crest, low: it breaks over the edge against the sky and
   * goes overhead. */
  private launch(shot: Shot, wanted: number): Plan {
    const { timeline } = this;
    const crest = timeline.robotAt(shot.beat);
    const way = timeline.headingAt(shot.beat + 0.2);
    const spot = (s: number): Vec3 =>
      this.onGround(offset(crest, way, 3900, s * 1250, 0), 160);
    const location = spot(this.freeSide(shot, spot, wanted));
    return {
      settle: 0.1,
      aim: 0.12,
      travels: false,
      pose: (time, through) => ({
        location: addScaled(location, UP, 90 * through),
        target: addScaled(
          timeline.robotAt(time + 0.02),
          UP,
          mix(120, -60, through)
        ),
        fov: mix(38, 56, smooth(through)),
        roll: 2.5 * (1 - through),
        rush: 0.3 * through,
      }),
    };
  }

  /** Behind it and a little to the side, all the way down to the landing
   * and along the ground, with the next dummy ahead in the frame. */
  private chase(shot: Shot, side: number): Plan {
    const { timeline } = this;
    const next = timeline.hits.find((hit) => hit.time >= shot.from);
    return {
      settle: 0.16,
      aim: 0.16,
      travels: true,
      pose: (time, through) => {
        const robot = timeline.robotAt(time);
        // Falls behind as it speeds up; looks ahead of the turn of the arc.
        const velocity = timeline.velocityAt(time + 0.06);
        const speed = size(velocity);
        const level = timeline.headingAt(time);
        const way = safeNormal(vec(velocity.x, velocity.y, velocity.z * 0.55));
        const back = speed > 500 ? way : level;
        const quick = Math.min(1, speed / 11000);
        const location = add(
          addScaled(robot, back, -mix(1900, 2350, quick)),
          add(
            scale(rightOf(level), side * mix(620, 380, smooth(through))),
            scale(UP, mix(520, 360, through))
          )
        );
        const ahead = addScaled(robot, back, 2600);
        const target = next
          ? lerp(
              ahead,
              timeline.enemyAt(next.enemy, time),
              0.3 * smooth(through * 1.4)
            )
          : ahead;
        return {
          location,
          target,
          fov: mix(50, 68, quick),
          roll: side * 3 * (1 - through),
          rush: 0.75 * quick,
        };
      },
    };
  }

  /** Low by the dummy: the robot comes in, time all but stops on the
   * contact while the camera keeps swinging round, and it ploughs through. */
  private impact(shot: Shot): Plan {
    const { timeline } = this;
    const hit = timeline.hits[shot.hits[0]];
    const way = timeline.headingAt(hit.time - 0.2);
    const enemy = timeline.enemyAt(hit.enemy, hit.time);
    const ground = enemy.z + FEET;
    const middle = lerp(hit.point, enemy, 0.4);
    /** Around the contact: 0 square to the path, towards 90 ahead of it. */
    const around = (stand: Stand, turn: number, up: number): Vec3 => {
      const angle = ((stand.angle + turn) * Math.PI) / 180;
      return withZ(
        offset(
          middle,
          way,
          Math.sin(angle) * stand.far,
          stand.side * Math.cos(angle) * stand.far,
          0
        ),
        ground + up
      );
    };
    const stand = this.bestStand(shot, (s, k) =>
      around(s, mix(SWING, -SWING, k), 330)
    );
    const contact = this.clock.played(hit.time) - this.clock.played(shot.from);
    const length = this.clock.played(shot.to) - this.clock.played(shot.from);
    return {
      settle: 0.12,
      aim: 0.1,
      travels: false,
      pose: (time, through) => {
        const played = through * length;
        const swing = smooth(
          (played - contact + 0.6) / (length - contact + 0.6)
        );
        const robot = timeline.robotAt(time);
        const since = time - hit.time;
        const coming = lerp(robot, enemy, 0.55);
        const leaving = lerp(middle, robot, 0.6);
        return {
          location: around(
            stand,
            mix(SWING, -SWING, swing),
            mix(250, 420, swing)
          ),
          target: addScaled(
            lerp(coming, leaving, smooth((since + 0.1) / 0.3)),
            UP,
            mix(190, 200, swing)
          ),
          fov: mix(51, 44, smooth((played - contact + 0.4) / 0.9)),
          roll: stand.side * mix(-3, 2, swing),
          rush: 0.12,
        };
      },
    };
  }

  /** The stand that sees both bodies best from the first approach to after
   * the contact; the earlier of equals. */
  private bestStand(
    shot: Shot,
    place: (stand: Stand, through: number) => Vec3
  ): Stand {
    const { timeline, world } = this;
    const hit = timeline.hits[shot.hits[0]];
    const SAMPLES = 8;
    const score = (stand: Stand): number => {
      let clear = 0;
      for (let i = 0; i <= SAMPLES; i++) {
        const k = i / SAMPLES;
        const time = mix(shot.from, hit.time + 0.25, k);
        const at = place(stand, k);
        if (world.overlapCapsule(at, PROBE)) clear -= 4;
        const robot = timeline.robotAt(time);
        const enemy = timeline.enemyAt(hit.enemy, Math.min(time, hit.time));
        for (const body of [robot, enemy])
          for (const up of [-450, 400])
            if (!world.lineTrace(at, addScaled(body, UP, up))) clear++;
        if (size(sub(robot, at)) < CLEAR_OF_PATH) clear -= 3;
        // Coming in, they stand apart in the frame: one does not hide the
        // other.
        if (time < hit.time - 0.06) {
          const between = dot(
            safeNormal(sub(robot, at)),
            safeNormal(sub(enemy, at))
          );
          if (between < APART) clear += 3;
        }
      }
      return clear;
    };
    const scores = STANDS.map(score);
    world.takeStats();
    return STANDS[scores.indexOf(Math.max(...scores))];
  }

  /** Left behind where it hit: a long lens after it as it flies on into
   * the light and the wreck comes down. */
  private after(shot: Shot): Plan {
    const { timeline } = this;
    const at = timeline.robotAt(shot.from);
    const way = timeline.headingAt(shot.from + 0.3);
    const hit = timeline.hits.filter((h) => h.time <= shot.from).at(-1);
    const from = hit ? hit.point : at;
    const spot = (s: number): Vec3 =>
      this.onGround(offset(from, way, -2400, s * 900, 0), 230);
    const location = spot(this.freeSide(shot, spot));
    return {
      settle: 0.1,
      aim: 0.3,
      travels: false,
      pose: (time, through) => ({
        location: addScaled(location, UP, 160 * through),
        target: addScaled(timeline.robotAt(time), UP, -100),
        fov: mix(44, 30, smooth(through)),
        roll: 0,
        rush: 0,
      }),
    };
  }

  // ---- Placing ----

  /** `up` over the ground under `at`. */
  private onGround(at: Vec3, up: number): Vec3 {
    const hit = this.world.lineTrace(
      addScaled(at, UP, 300),
      addScaled(at, UP, -12000)
    );
    this.world.takeStats();
    return hit && !hit.startPenetrating
      ? addScaled(hit.impactPoint, UP, up)
      : at;
  }

  /** The side the next impact is seen from: the shots before it stay on
   * it, so that the robot keeps going the same way across the screen. */
  private sideBefore(shot: Shot, shots: readonly Shot[]): number {
    const next = shots.find((s) => s.kind === 'impact' && s.from >= shot.from);
    if (!next) return 1;
    const hit = this.timeline.hits[next.hits[0]];
    const way = this.timeline.headingAt(hit.time - 0.2);
    return this.freeSide(next, (s) =>
      offset(hit.point, way, 900, s * 2100, -300)
    );
  }

  /** The side (+1 right, -1 left) whose spot sees the robot for more of
   * the shot, clear of the map, the dummies and the robot's path; `wanted`
   * when they are equal. */
  private freeSide(
    shot: Shot,
    spot: (side: number) => Vec3,
    wanted = 1
  ): number {
    const SAMPLES = 10;
    const { timeline, world } = this;
    const score = (side: number): number => {
      const at = spot(side);
      let clear = world.overlapCapsule(at, PROBE) ? -SAMPLES : 0;
      for (let i = 0; i <= SAMPLES; i++) {
        const time = mix(shot.from, shot.to, i / SAMPLES);
        const robot = timeline.robotAt(time);
        if (!world.lineTrace(robot, at)) clear++;
        if (size(sub(robot, at)) < CLEAR_OF_PATH) clear -= 3;
        if (this.enemyBetween(robot, at, time)) clear--;
      }
      return clear;
    };
    const mine = score(wanted);
    const other = score(-wanted);
    world.takeStats();
    return other > mine ? -wanted : wanted;
  }

  /** The side with more open space along the robot's way. */
  private roomierSide(shot: Shot): number {
    const FAR = 9000;
    const room = (side: number): number => {
      let sum = 0;
      for (let i = 0; i <= 8; i++) {
        const time = mix(shot.from, shot.to, i / 8);
        const robot = this.timeline.robotAt(time);
        const way = this.timeline.headingAt(time);
        const end = offset(robot, way, -1500, side * FAR, 0);
        sum += this.world.lineTrace(robot, end)?.time ?? 1;
      }
      return sum;
    };
    const side = room(1) >= room(-1) ? 1 : -1;
    this.world.takeStats();
    return side;
  }

  /** A standing dummy near the line of sight, on the camera's half of it. */
  private enemyBetween(robot: Vec3, camera: Vec3, time: number): boolean {
    const middle = lerp(robot, camera, 0.5);
    const line = sub(camera, middle);
    for (let i = 0; i < this.timeline.enemies; i++) {
      if (!this.timeline.aliveAt(i, time)) continue;
      const to = sub(this.timeline.enemyAt(i, time), middle);
      const k = Math.min(1, Math.max(0, dot(to, line) / dot(line, line)));
      if (size(sub(to, scale(line, k))) < CLEAR_OF_ENEMY) return true;
    }
    return false;
  }
}
