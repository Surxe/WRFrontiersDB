/**
 * The cinematic's edit, made from a run's events alone: which shot covers
 * what, and how fast time runs. Each strong beat gets a shot of its own
 * (Ram cast, a Repulsor blast, a launch into the air, a hit); one unbroken
 * chase covers what lies between.
 */

export type ShotKind =
  | 'hero'
  | 'windup'
  | 'launch'
  | 'chase'
  | 'impact'
  | 'after';

export interface Shot {
  kind: ShotKind;
  /** Simulated time, s. */
  from: number;
  to: number;
  /** When its beat falls. */
  beat: number;
  /** An impact's hits (indexes into the run's), else empty. */
  hits: number[];
}

export interface RunEvents {
  duration: number;
  casts: readonly number[];
  /** Repulsor shots. */
  blasts: readonly number[];
  /** Takeoffs at speed, with their time in the air, s. */
  launches: readonly { time: number; airborne: number }[];
  /** `speed`: the robot's, cm/s. */
  hits: readonly { time: number; speed: number }[];
}

/** Seconds of a shot before and after its beat. */
const AROUND = {
  hero: [1.25, 0.9],
  windup: [0.95, 0.36],
  launch: [0.05, 0.82],
} as const;
/** A launch worth a shot stays up this long. */
const LONG_FLIGHT = 1.2;
/** An impact is seen coming over this distance, cm, within these times. */
const APPROACH = 4700;
const LEAD = [0.34, 1.1] as const;
const IMPACT_HOLD = 0.55;
/** Hits no further apart than this share a shot. */
const SHARED = 0.7;
/** A shorter shot is not worth a cut: its neighbour takes its time. */
const SHORTEST = 0.55;
/** Playback ends this long after the last event. */
const TAIL = 2.1;
const LONGEST_AFTER = 2.4;

function impacts({ hits, duration }: RunEvents): Shot[] {
  const groups: number[][] = [];
  hits.forEach(({ time }, i) => {
    const group = groups.at(-1);
    if (group && time - hits[group.at(-1)!].time <= SHARED) group.push(i);
    else groups.push([i]);
  });
  const shots = groups.map((group): Shot => {
    const { time, speed } = hits[group[0]];
    const lead = Math.min(LEAD[1], Math.max(LEAD[0], APPROACH / speed));
    return {
      kind: 'impact',
      from: Math.max(0, time - lead),
      to: Math.min(duration, hits[group.at(-1)!].time + IMPACT_HOLD),
      beat: time,
      hits: group,
    };
  });
  shots.forEach((shot, i) => {
    const next = shots[i + 1];
    if (next && next.from < shot.to) shot.to = next.from;
  });
  return shots;
}

/** What of `shot` is free beside the shots already chosen, if its beat is
 * and enough remains. */
function fit(shot: Shot, chosen: readonly Shot[]): Shot | null {
  let { from, to } = shot;
  for (const other of chosen) {
    if (other.from <= shot.beat && shot.beat < other.to) return null;
    if (other.from > shot.beat) to = Math.min(to, other.from);
    else from = Math.max(from, other.to);
  }
  return to - from >= SHORTEST ? { ...shot, from, to } : null;
}

/** The shots, in order and without gaps. */
export function shotList(run: RunEvents): Shot[] {
  const chosen = impacts(run);
  const beats: [keyof typeof AROUND, number][] = [
    ...run.launches
      .filter((launch) => launch.airborne >= LONG_FLIGHT)
      .map((launch): ['launch', number] => ['launch', launch.time]),
    ...run.blasts.map((time): ['windup', number] => ['windup', time]),
    ...run.casts.map((time): ['hero', number] => ['hero', time]),
  ];
  for (const [kind, beat] of beats) {
    const [before, after] = AROUND[kind];
    const shot = fit(
      {
        kind,
        beat,
        from: Math.max(0, beat - before),
        to: Math.min(run.duration, beat + after),
        hits: [],
      },
      chosen
    );
    if (shot) chosen.push(shot);
  }
  chosen.sort((a, b) => a.from - b.from);

  const last = Math.max(
    0,
    ...run.casts,
    ...run.blasts,
    ...run.hits.map((hit) => hit.time)
  );
  const end =
    run.hits.length > 0 ? Math.min(run.duration, last + TAIL) : run.duration;
  const shots: Shot[] = [];
  const fill = (from: number, to: number): void => {
    const before = shots.at(-1);
    if (to - from <= 1e-6) return;
    if (to - from >= SHORTEST || !before)
      shots.push({ kind: 'chase', from, to, beat: from, hits: [] });
    else before.to = to;
  };
  let at = chosen[0]?.from ?? 0;
  for (const shot of chosen) {
    fill(at, shot.from);
    shots.push(shot);
    at = shot.to;
  }
  const after = Math.max(at, end - LONGEST_AFTER);
  fill(at, after);
  if (end - after >= SHORTEST)
    shots.push({ kind: 'after', from: after, to: end, beat: after, hits: [] });
  else if (shots.length > 0) shots[shots.length - 1].to = Math.max(at, end);
  return shots;
}

const ease = (t: number): number => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};

/** A stretch of slow motion: full between `from` and `to`, eased around. */
interface Slow {
  from: number;
  to: number;
  rate: number;
  into: number;
  out: number;
}

export const FROZEN = 0.045;

function slowdowns(run: RunEvents, shots: readonly Shot[]): Slow[] {
  const seen = (kind: ShotKind): number[] =>
    shots.filter((shot) => shot.kind === kind).map((shot) => shot.beat);
  return [
    // The turn can be followed, then the blast almost stops.
    ...seen('windup').flatMap((t) => [
      { from: t - 0.75, to: t, rate: 0.5, into: 0.1, out: 0.2 },
      { from: t, to: t + 0.11, rate: 0.13, into: 0.07, out: 0.16 },
    ]),
    ...seen('launch').map((t) => ({
      from: t - 0.05,
      to: t + 0.34,
      rate: 0.34,
      into: 0.03,
      out: 0.3,
    })),
    ...shots
      .filter((shot) => shot.kind === 'impact')
      .map((shot) => ({
        from: shot.from,
        to: shot.beat,
        rate: 0.4,
        into: 0.02,
        out: 0.1,
      })),
    // Almost stopped on the contact, then slow through what it does.
    ...run.hits.flatMap(({ time }) => [
      {
        from: time + 0.02,
        to: time + 0.075,
        rate: FROZEN,
        into: 0.04,
        out: 0.06,
      },
      { from: time, to: time + 0.42, rate: 0.17, into: 0.06, out: 0.4 },
    ]),
  ];
}

/** How fast the playback's clock runs at a simulated time. */
export function playbackRate(
  run: RunEvents,
  shots: readonly Shot[]
): (time: number) => number {
  const slow = slowdowns(run, shots);
  return (time) =>
    Math.min(
      1,
      ...slow.map(({ from, to, rate, into, out }) => {
        const k =
          time < from
            ? ease((time - from + into) / into)
            : 1 - ease((time - to) / out);
        return 1 - (1 - rate) * k;
      })
    );
}

/** The playback's clock against simulated time, in steps of its own. */
export class Clock {
  static readonly STEP = 1 / 120;
  /** Simulated time at each step of the playback. */
  readonly times: number[] = [];

  constructor(rate: (time: number) => number, from: number, to: number) {
    let time = from;
    while (time < to) {
      this.times.push(time);
      // The midpoint's rate, so that the eases are not overrun.
      const half = time + (rate(time) * Clock.STEP) / 2;
      time += rate(half) * Clock.STEP;
    }
    this.times.push(to);
  }

  /** The playback's length, s. */
  get length(): number {
    return (this.times.length - 1) * Clock.STEP;
  }

  /** Simulated time at `played` seconds of playback. */
  simulated(played: number): number {
    const at = Math.min(
      this.times.length - 1,
      Math.max(0, played / Clock.STEP)
    );
    const i = Math.min(this.times.length - 2, Math.floor(at));
    if (i < 0) return this.times[0];
    return this.times[i] + (this.times[i + 1] - this.times[i]) * (at - i);
  }

  /** Seconds of playback at a simulated time. */
  played(time: number): number {
    const i = this.times.findIndex((t) => t >= time);
    if (i < 0) return this.length;
    if (i === 0) return 0;
    const span = this.times[i] - this.times[i - 1];
    return (i - 1 + (time - this.times[i - 1]) / span) * Clock.STEP;
  }
}
