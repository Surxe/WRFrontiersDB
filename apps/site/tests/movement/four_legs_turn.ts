/**
 * Which way a four-legged robot turns when S is added to a held D
 * (findings/spider-turn-linux-2026-12-29.md, against the Kumo takes of
 * 2026-12-29). D to D+S is exactly the 45 degrees at which another side
 * leads (`0x145580f24`), so the side the body stands on, against the view,
 * decides the direction. The key frames are the takes' own; the turns were
 * seen by eye, so the bounds are wide.
 */
import { describe, expect, it } from 'vitest';
import { emptyColliderSet } from '../../src/scripts/movement/collision/exact/colliders';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import {
  NO_INPUT,
  type InputState,
} from '../../src/scripts/movement/input/input_state';
import {
  normalizeAxisDeg,
  quatRotator,
} from '../../src/scripts/movement/math/quat';
import { vec } from '../../src/scripts/movement/math/vec';
import { driveSession } from './support/drive_session';
import { FLOOR } from './support/rules_fixture';

const VIEW = 28.5;
const D = { right: 1 };
const DS = { right: 1, forward: -1 };
const DW = { right: 1, forward: 1 };
type Segment = [frames: number, keys: Partial<InputState>];

/** Kumo standing `offset` degrees short of the view (positive: the view is
 * to its right), then the keys: how far the body has turned from its start
 * at the end of each segment, degrees, clockwise from above positive. */
function turns(offset: number, segments: Segment[]): number[] {
  const s = driveSession({
    world: new ExactCollisionWorld({ ...emptyColliderSet(), hulls: [FLOOR] }),
    chassisId: 'BP_Module_Kumo_Chassis.0',
    level: 13,
    spawn: vec(0, 0, 705),
    spawnYaw: VIEW - offset,
    repulsorLevel: false,
  });
  const yaw = (): number => quatRotator(s.robot.meshPose!.pose.rotation).yaw;
  const drive = (frames: number, keys: Partial<InputState>): number => {
    let turned = 0;
    for (let f = 0; f < frames; f++) {
      const before = yaw();
      s.update(1 / 60, { ...NO_INPUT, viewYaw: VIEW, ...keys });
      turned += normalizeAxisDeg(yaw() - before);
    }
    return turned;
  };
  drive(120, {});
  let total = 0;
  return segments.map(([frames, keys]) => (total += drive(frames, keys)));
}

/** Within `by` degrees of each expected turn. */
function expectTurns(actual: number[], expected: number[], by = 8): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((turn, i) => {
    expect(Math.abs(turn - expected[i]), `segment ${i}: ${turn}`).toBeLessThan(
      by
    );
  });
}

// The view to the body's right turns it clockwise, to its left the other way.
describe.each([
  ['right', 1],
  ['left', -1],
])('Kumo, the view 1 degree to the %s of the body', (_, side) => {
  it('T1-long: a long S turns it 45 degrees, and on to 90 once S is up', () => {
    expectTurns(
      turns(side, [
        [173, D],
        [217, DS],
        [290, D],
      ]),
      [0, 45 * side, 90 * side]
    );
  });

  it('T2-short: a short S turns it and it comes back, the next S the other way', () => {
    expectTurns(
      turns(side, [
        [176, D],
        [42, DS],
        [184, D],
        [42, DS],
        [163, D],
      ]),
      [0, 45 * side, 0, -45 * side, 0]
    );
  });

  it('T2-short: a W of 1 s after them turns it on to 90', () => {
    const [, , , , , diagonal, end] = turns(side, [
      [176, D],
      [42, DS],
      [184, D],
      [42, DS],
      [163, D],
      [61, DW],
      [88, D],
    ]);
    expectTurns([diagonal, end], [45 * side, 90 * side], 15);
  });
});
