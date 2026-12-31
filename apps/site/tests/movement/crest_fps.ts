/**
 * Helios bursting up a ramp and over its rounded top, at 60 and 120 fps:
 * whether Throttle Burst throws it off depends on the frame rate, as one
 * update must carry the capsule 4 cm clear of the floor (ShouldCatchAir
 * 0x1455a49a0; findings/crest-fps-linux-2026-12-30.md). Each take's own keys,
 * at its own frame rate, up the Firing Range's 19-degree ramp, over 25 m of
 * flat and up the second ramp. Nothing is tuned to the takes (D35).
 *
 * Two places throw it: a slit about 1 m long across the ramp just before
 * its top (9 m up, at 60 and 120 fps) and the rounded top itself (60 fps
 * only). CREST60-1, CREST60-3 and CREST120-4 fly off the slit.
 *
 * Fitted per take: where it starts, its heading and pitch (no mouse moved in
 * any take), against the reticle's range and the speed readouts. The robot
 * had used Bounce Drive, so its gravity scale is 1.
 *
 * At 120 fps a start 10 cm away can fly instead of roll, and no readout is
 * that exact: a take's own outcome there only shows that the sim can give
 * it. The counts over neighbouring starts are the check of the rate.
 *
 * Recordings (D31): CREST60, CREST60-W and CREST120 in
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-30/
 */
import { describe, expect, it } from 'vitest';
import { vec } from '../../src/scripts/movement/math/vec';
import { firingRangeStart, hasCollisionExport } from './support/map_world';
import { errors, replay, TAKES, worst, type Replay } from './support/block_a';

/** The run-up's floor, the capsule's centre 2 cm above standing on it. */
const START_Z = 4154 + 702;

interface Start {
  /** m, m, degrees, degrees. */
  at: [x: number, y: number, yaw: number, pitch: number];
  /** Frames of W before the clip (CREST60-1 starts at 51 km/h). */
  lead?: number;
  fuel0?: number;
  /** The video frames, from the readouts, between which the take leaves the
   * floor and lands; none: it rolls over. */
  leaves?: [number, number];
  lands?: [number, number];
  /** Compare the speeds up to here only: CREST60-1 lands grazing the second
   * ramp's foot, and a few cm decide what speed it keeps. */
  until?: number;
}

const STARTS: Record<string, Start> = {
  'CREST60-Helios-1-1': {
    at: [-216.25, 212.787, 1.403, -4.727],
    lead: 35,
    until: 336,
    leaves: [254, 258],
    lands: [338, 342],
  },
  'CREST60-Helios-1-2': {
    at: [-202.24, 188.114, 0.243, -2.505],
    leaves: [288, 292],
    lands: [328, 332],
  },
  'CREST60-Helios-1-3': {
    at: [-227.95, 203.921, -4.336, 0.039],
    leaves: [330, 334],
    lands: [402, 406],
  },
  'CREST60-Helios-1-4': {
    at: [-225.75, 221.918, -2.565, 2.458],
    fuel0: 85,
    leaves: [320, 324],
    lands: [372, 376],
  },
  'CREST60-W-Helios-1-1': { at: [-209.28, 209.462, -0.191, -2.726] },
  'CREST120-Helios-1-1': { at: [-211.58, 210.222, -1.952, -3.171] },
  'CREST120-Helios-1-2': { at: [-204.13, 200.562, -2.425, 0.812] },
  'CREST120-Helios-1-3': { at: [-195.1, 201.194, -0.717, -3.973] },
  'CREST120-Helios-1-4': {
    at: [-208.68, 220.193, -7.995, -1.536],
    leaves: [334, 338],
    lands: [406, 410],
  },
  'CREST120-Helios-1-5': { at: [-229.46, 204.686, 1.403, 3.037] },
  'CREST120-Helios-1-6': { at: [-196.38, 202.259, 0.996, 1.688] },
  'CREST120-Helios-1-7': { at: [-222.23, 214.878, -5.942, 3.812] },
};
const names = (block: string): string[] =>
  Object.keys(STARTS).filter((n) => n.startsWith(`${block}-Helios`));

describe.runIf(hasCollisionExport)('Helios over a rounded ramp top', () => {
  const run = (
    name: string,
    { until, back = 0, hz }: { until: number; back?: number; hz?: number }
  ): Replay => {
    const { at, lead, fuel0 } = STARTS[name];
    const [x, y, yaw, pitch0] = at;
    return replay(
      name,
      { world: firingRangeStart().world, yaw },
      vec(100 * x - back, 100 * y, START_Z),
      { lead, fuel0, pitch0, until, hz, jumped: true }
    );
  };
  /** The first flight off the first ramp's top, in video frames. */
  const flight = (r: Replay): { leaves: number; lands: number } | null => {
    const frame = (i: number): number => (i + 1) / r.n - 1 - r.lead;
    const off = r.airborne.findIndex(
      (a, i) => a && r.locations[i].x > -9500 && r.locations[i].x < -5000
    );
    if (off < 0) return null;
    const on = r.airborne.findIndex((a, i) => i > off && !a);
    return { leaves: frame(off), lands: on < 0 ? Infinity : frame(on) };
  };
  /** While the keys are down as at the crest: to the first release. */
  const end = (name: string): number => {
    const { w, shift } = TAKES[name];
    return Math.floor(Math.min(w![0][1], shift?.[0][1] ?? 520, 520)) - 2;
  };

  it.each(Object.keys(STARTS))(
    '%s: every speed readout within 1 km/h; flies or rolls as the take does',
    (name) => {
      const { leaves, lands, until } = STARTS[name];
      const r = run(name, { until: end(name) });
      const e = errors(name, r, 0, until ?? end(name));
      expect(e.length).toBeGreaterThanOrEqual(10);
      expect(worst(e)).toBeLessThanOrEqual(1);
      const f = flight(r);
      expect(f !== null).toBe(leaves !== undefined);
      if (!f || !leaves || !lands) return;
      // The readout is up to 6 frames old, and first drops a frame or two
      // after the launch.
      expect(f.leaves).toBeGreaterThanOrEqual(leaves[0] - 8);
      expect(f.leaves).toBeLessThanOrEqual(leaves[1]);
      expect(f.lands).toBeGreaterThanOrEqual(lands[0] - 6);
      expect(f.lands).toBeLessThanOrEqual(lands[1]);
    }
  );

  /** Of 8 starts over 80 cm, about a 60 fps stride, how many fly. */
  const count = (name: string, hz?: number): number => {
    let n = 0;
    for (let k = 0; k < 8; k++)
      if (flight(run(name, { until: 380, back: 10 * k, hz }))) n++;
    return n;
  };

  it('at 60 fps every start flies, with the 120 fps takes keys too', () => {
    for (const name of names('CREST60')) expect(count(name)).toBe(8);
    for (const name of names('CREST120').slice(0, 3))
      expect(count(name, 60)).toBe(8);
  }, 30000);

  it('at 120 fps some starts fly and most roll over', () => {
    const flown = names('CREST120').reduce((a, n) => a + count(n), 0);
    expect(flown).toBeGreaterThan(56 * 0.15);
    expect(flown).toBeLessThan(56 * 0.5);
  }, 30000);

  it('at 240 fps none flies', () => {
    for (const name of names('CREST120').slice(0, 2))
      expect(count(name, 240)).toBe(0);
  }, 30000);

  it("the launch reads 184 to 189 for one update only, so the HUD's 0.1 s sample mostly misses it", () => {
    for (const name of names('CREST60')) {
      const r = run(name, { until: end(name) });
      const i = Math.round((flight(r)!.leaves + r.lead + 1) * r.n) - 1;
      const near = r.moved.slice(i - 6, i + 7);
      expect(near.filter((v) => v > 182)).toHaveLength(1);
      expect(Math.max(...near)).toBeGreaterThan(183);
      expect(Math.max(...near)).toBeLessThan(190);
    }
  });
});
