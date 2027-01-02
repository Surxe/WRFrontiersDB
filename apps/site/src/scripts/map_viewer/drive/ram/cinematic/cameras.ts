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
  lerp,
  safeNormal,
  size,
  sub,
  vec,
  type Vec3,
} from '../../../../movement/math/vec';
import type { Shot } from './shot_list';
import { offset, type Timeline } from './timeline';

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
/** Spots closer to a dummy than this are blocked by it, cm. */
const CLEAR_OF_ENEMY = 1300;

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
    private readonly timeline: Timeline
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
        const swing = 1500 - 900 * smooth(through);
        return moving(
          offset(robot, way, 1900, swing, GROUND + 260),
          offset(robot, way, 0, 0, 150),
          48
        );
      }
      case 'chase':
        return moving(
          offset(robot, way, -2500 + 300 * smooth(through), 420, GROUND + 520),
          offset(robot, way, 2200, 0, -150),
          64
        );
      case 'after':
        // Ahead of it, looking back at it and what it leaves behind.
        return moving(
          offset(robot, way, 2700, -1250, GROUND + 420),
          offset(robot, way, -200, 0, 0),
          50
        );
      case 'trackside': {
        const location = this.stand(shot, () => this.tracksideSpots(shot));
        return { location, target: body, fov: 46 };
      }
      case 'impact':
        return this.impact(shot, time, robot);
    }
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
    const before = lerp(robot, enemy, 0.5);
    const after = lerp(to.point, robot, 0.45);
    const target = lerp(before, after, smooth((time - to.time + 0.15) / 0.5));
    return {
      location: clearCamera(this.world, target, location),
      target: offset(target, vec(1, 0, 0), 0, 0, 80),
      fov: 52,
    };
  }

  private impactSpot(shot: Shot, time: number, point: Vec3): Vec3 {
    const way = this.timeline.headingAt(time - 0.3);
    const ground = this.timeline.robotAt(time).z + GROUND;
    const spotOn = (side: number): Vec3 => {
      const apart = size(sub(this.timeline.robotAt(shot.from), point));
      const far = Math.min(SIDE_MAX, Math.max(SIDE_MIN, apart * 0.7));
      const at = vec(point.x, point.y, ground);
      return offset(at, way, 500, side * far, 620);
    };
    let side = this.sides.get(shot);
    if (side === undefined) {
      side = this.best(shot, [1, -1].map(spotOn)) === 0 ? 1 : -1;
      this.sides.set(shot, side);
    }
    return spotOn(side);
  }

  private tracksideSpots(shot: Shot): Vec3[] {
    const time = shot.from + (shot.to - shot.from) * 0.6;
    const at = this.timeline.robotAt(time);
    const way = this.timeline.headingAt(time);
    return [1700, -1700, 2600, -2600].map((side) =>
      offset(at, way, 0, side, GROUND + 330)
    );
  }

  private stand(shot: Shot, spots: () => Vec3[]): Vec3 {
    let at = this.stands.get(shot);
    if (!at) {
      const choices = spots();
      at = choices[this.best(shot, choices)];
      const mid = this.timeline.robotAt((shot.from + shot.to) / 2);
      at = clearCamera(this.world, mid, at);
      this.stands.set(shot, at);
    }
    return at;
  }

  /** The index of the spot that sees the robot for most of the shot, clear
   * of the dummies; the first of equals. */
  private best(shot: Shot, spots: readonly Vec3[]): number {
    const SAMPLES = 8;
    const scores = spots.map((spot) => {
      let score = 0;
      for (let i = 0; i <= SAMPLES; i++) {
        const time = shot.from + ((shot.to - shot.from) * i) / SAMPLES;
        if (!this.world.lineTrace(this.timeline.robotAt(time), spot)) score++;
        if (this.enemyNear(spot, time)) score--;
      }
      return score;
    });
    this.world.takeStats();
    return scores.indexOf(Math.max(...scores));
  }

  private enemyNear(spot: Vec3, time: number): boolean {
    for (let i = 0; i < this.timeline.enemies; i++)
      if (size(sub(this.timeline.enemyAt(i, time), spot)) < CLEAR_OF_ENEMY)
        return true;
    return false;
  }
}

/** `target` seen from `location`, 10 m out: what a camera looks at. */
export const lookPoint = ({ location, target }: CameraPose): Vec3 =>
  addScaled(location, safeNormal(sub(target, location)), 1000);
