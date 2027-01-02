/**
 * Where the cinematic's camera is in each shot, from the run's timeline: a
 * pure function of the shot and the time, in UE cm. Cameras that stand still
 * are placed once, at the best of a few spots: the one that sees the robot
 * for longest. None ends up inside the map: each is pulled in front of
 * whatever a probe from its subject meets.
 */
import type { CollisionWorld } from '../../../../movement/collision/world';
import {
  addScaled,
  dot,
  lerp,
  safeNormal,
  scale,
  size,
  sub,
  vec,
  type Vec3,
} from '../../../../movement/math/vec';
import type { Shot } from './shot_list';
import { offset, rightOf, type Timeline } from './timeline';

export interface CameraPose {
  location: Vec3;
  target: Vec3;
  /** Vertical field of view, degrees. */
  fov: number;
}

/** Kept between the camera and the map, cm. */
const PROBE = { radius: 120, halfHeight: 120 };
/** From the capsule's centre: the body's middle, and the ground. */
const BODY = -50;
const GROUND = -700;
/** An impact's camera stands this far off, by the bodies' distance. */
const SIDE_MIN = 3200;
const SIDE_MAX = 5200;
/** At most this far ahead of the robot is an impact's camera aimed, cm. */
const LEAD_ROOM = 1500;
/** A dummy this close to the camera or its line of sight blocks it, cm. */
const CLEAR_OF_ENEMY = 1100;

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

export class CameraDirector {
  private readonly stands = new Map<Shot, Vec3>();
  private readonly sides = new Map<Shot, number>();

  constructor(
    private readonly world: CollisionWorld,
    private readonly timeline: Timeline,
    private readonly shots: readonly Shot[]
  ) {}

  /** `robot`: where the robot is drawn now. */
  pose(shot: Shot, time: number, robot: Vec3): CameraPose {
    const way = this.timeline.headingAt(time);
    const body = offset(robot, way, 0, 0, BODY);
    const through = (time - shot.from) / Math.max(1e-3, shot.to - shot.from);
    const moving = (wanted: Vec3, target: Vec3, fov: number): CameraPose => ({
      location: clearCamera(this.world, body, wanted),
      target,
      fov,
    });
    switch (shot.kind) {
      case 'cast': {
        // Low and close ahead, drifting around the prow.
        const swing = this.sideBefore(shot) * (1900 - 900 * smooth(through));
        return moving(
          offset(robot, way, 3100, swing, GROUND + 280),
          offset(robot, way, 250, 0, 200),
          46
        );
      }
      case 'chase':
        return moving(
          offset(robot, way, -4300 + 500 * smooth(through), 700, GROUND + 650),
          offset(robot, way, 900, 0, 180),
          56
        );
      case 'after': {
        const spots = this.afterSpots(time, robot);
        let side = this.sides.get(shot);
        if (side === undefined) {
          side = this.best(
            shot,
            spots.length,
            (i, t) => this.afterSpots(t, this.timeline.robotAt(t))[i]
          );
          this.sides.set(shot, side);
        }
        return moving(spots[side], offset(robot, way, 0, 0, 120), 48);
      }
      case 'trackside': {
        const location = this.stand(shot, () => this.tracksideSpots(shot));
        return { location, target: offset(body, way, 0, 0, 250), fov: 46 };
      }
      case 'impact':
        return this.impact(shot, time, robot);
    }
  }

  /** Ahead of it, looking back at it and what it leaves behind, or behind
   * it and above. */
  private afterSpots(time: number, robot: Vec3): Vec3[] {
    const way = this.timeline.headingAt(time);
    return [
      offset(robot, way, 3600, -1900, GROUND + 520),
      offset(robot, way, 3600, 1900, GROUND + 520),
      offset(robot, way, -4200, -1500, 900),
    ];
  }

  /** A side view with both bodies in frame, moving along with the hits. */
  private impact(shot: Shot, time: number, robot: Vec3): CameraPose {
    const { hits } = this.timeline;
    const mine = shot.hits.map((i) => hits[i]);
    const next = mine.findIndex((hit) => hit.time > time);
    const to = mine[next < 0 ? mine.length - 1 : next];
    const from = mine[Math.max(0, (next < 0 ? mine.length : next) - 1)];
    const k =
      to === from
        ? 1
        : smooth(
            (time - from.time - 0.4) / Math.max(0.2, to.time - from.time - 0.6)
          );
    const spot = (hit: (typeof mine)[number]) =>
      this.impactSpot(shot, hit.time, hit.point);
    const location = lerp(spot(from), spot(to), k);
    // Between the two before the hit; then a little after the robot.
    const enemy = this.timeline.enemyAt(to.enemy, Math.min(time, to.time));
    const apart = Math.max(1, size(sub(enemy, robot)));
    const before = lerp(robot, enemy, Math.min(0.5, LEAD_ROOM / apart));
    const after = lerp(to.point, robot, 0.45);
    const target = lerp(before, after, smooth((time - to.time + 0.15) / 0.5));
    return {
      location: clearCamera(this.world, target, location),
      target: offset(target, vec(1, 0, 0), 0, 0, 80),
      fov: 52,
    };
  }

  private impactSpot(shot: Shot, time: number, point: Vec3): Vec3 {
    return this.sideSpot(shot, time, point, this.impactSide(shot));
  }

  private sideSpot(shot: Shot, time: number, point: Vec3, side: number): Vec3 {
    const way = this.timeline.headingAt(time - 0.3);
    const ground = this.timeline.robotAt(time).z + GROUND;
    const apart = size(sub(this.timeline.robotAt(shot.from), point));
    const far = Math.min(SIDE_MAX, Math.max(SIDE_MIN, apart * 0.7));
    return offset(vec(point.x, point.y, ground), way, 500, side * far, 620);
  }

  /** Which side (+1 right, -1 left) an impact is seen from: across from
   * where its dummy goes, if the view is clear. */
  private impactSide(shot: Shot): number {
    let side = this.sides.get(shot);
    if (side === undefined) {
      const { enemy, time, point } = this.timeline.hits[shot.hits[0]];
      const way = this.timeline.headingAt(time - 0.3);
      const thrown = sub(this.timeline.enemyAt(enemy, time + 0.4), point);
      const away = dot(thrown, rightOf(way)) > 0 ? -1 : 1;
      const sides = [away, -away];
      side =
        sides[
          this.best(shot, 2, (i) => this.sideSpot(shot, time, point, sides[i]))
        ];
      this.sides.set(shot, side);
    }
    return side;
  }

  /** The side the next impact is seen from: the shots before it stay on it,
   * so the robot keeps going the same way across the screen. */
  private sideBefore(shot: Shot): number {
    const next = this.shots.find(
      (s) => s.kind === 'impact' && s.from >= shot.from
    );
    return next ? this.impactSide(next) : 1;
  }

  private tracksideSpots(shot: Shot): Vec3[] {
    const time = shot.from + (shot.to - shot.from) * 0.6;
    const at = this.timeline.robotAt(time);
    const way = this.timeline.headingAt(time);
    const first = this.sideBefore(shot);
    return [3900, 2800, -3900, -2800].map((side) =>
      offset(at, way, 300, first * side, GROUND + 330)
    );
  }

  private stand(shot: Shot, spots: () => Vec3[]): Vec3 {
    let at = this.stands.get(shot);
    if (!at) {
      const choices = spots();
      at = choices[this.best(shot, choices.length, (i) => choices[i])];
      const mid = this.timeline.robotAt((shot.from + shot.to) / 2);
      at = clearCamera(this.world, mid, at);
      this.stands.set(shot, at);
    }
    return at;
  }

  /** The index of the spot that sees the robot for most of the shot, clear
   * of the map and the dummies; the first of equals. */
  private best(
    shot: Shot,
    count: number,
    spot: (index: number, time: number) => Vec3
  ): number {
    const SAMPLES = 8;
    const scores = Array.from({ length: count }, (_, index) => {
      let score = 0;
      for (let i = 0; i <= SAMPLES; i++) {
        const time = shot.from + ((shot.to - shot.from) * i) / SAMPLES;
        const robot = this.timeline.robotAt(time);
        const at = spot(index, time);
        if (!this.world.lineTrace(robot, at)) score++;
        if (this.enemyBetween(robot, at, time)) score--;
      }
      return score;
    });
    this.world.takeStats();
    return scores.indexOf(Math.max(...scores));
  }

  /** A standing dummy near the line of sight, on the camera's half of it. */
  private enemyBetween(robot: Vec3, camera: Vec3, time: number): boolean {
    const middle = lerp(robot, camera, 0.4);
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

/** `target` seen from `location`, 10 m out: what a camera looks at. */
export const lookPoint = ({ location, target }: CameraPose): Vec3 =>
  addScaled(location, safeNormal(sub(target, location)), 1000);
