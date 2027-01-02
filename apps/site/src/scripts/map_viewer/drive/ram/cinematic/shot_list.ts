/**
 * The cinematic's edit, made from a run's events alone. All hits are known
 * before it plays, so the shots are timed ahead of them: the cast, the
 * run-up (trackside, then a chase), the impact in slow motion, and the robot
 * ploughing on. Hits close together share one impact shot.
 */

export type ShotKind = 'cast' | 'trackside' | 'chase' | 'impact' | 'after';

export interface Shot {
  kind: ShotKind;
  /** Simulated time, s. */
  from: number;
  to: number;
  /** An impact's hits (indexes into the run's), else empty. */
  hits: number[];
}

export interface RunEvents {
  duration: number;
  casts: readonly number[];
  hits: readonly { time: number }[];
}

/** Before the cast, and how long its shot lasts from it, s. */
const CAST_LEAD = 0.8;
const CAST_HOLD = 1.2;
/** An impact shot: before its first hit, and after its last. */
const IMPACT_LEAD = 0.8;
const IMPACT_HOLD = 1.3;
/** Hits no further apart than this share a shot. */
const SHARED = 0.7;
const AFTER = 2;
/** A shorter shot is not worth a cut: its neighbour takes its time. */
const SHORTEST = 0.8;
/** A run-up at least this long gets both of its shots. */
const TWO_SHOTS = 2;
/** Playback ends this long after the last event. */
const TAIL = 4;

export const SLOW = 0.25;
/** Slow motion eases in before a hit, holds after it, then eases out. */
const SLOW_IN = [0.3, 0.1] as const;
const SLOW_HOLD = 0.5;
const SLOW_OUT = 0.35;

const shot = (
  kind: ShotKind,
  from: number,
  to: number,
  hits: number[] = []
): Shot => ({ kind, from, to, hits });

/** The impact shots: hits close together grouped. */
function impacts({ hits, duration }: RunEvents): Shot[] {
  const groups: number[][] = [];
  hits.forEach(({ time }, i) => {
    const group = groups.at(-1);
    if (group && time - hits[group.at(-1)!].time <= SHARED) group.push(i);
    else groups.push([i]);
  });
  const shots = groups.map((group) =>
    shot(
      'impact',
      Math.max(0, hits[group[0]].time - IMPACT_LEAD),
      Math.min(duration, hits[group.at(-1)!].time + IMPACT_HOLD),
      group
    )
  );
  // One is held through its slow motion, then the next may begin.
  shots.forEach((s, i) => {
    const next = shots[i + 1];
    if (!next || next.from >= s.to) return;
    next.from = Math.max(next.from, hits[s.hits.at(-1)!].time + SLOW_HOLD);
    s.to = next.from;
  });
  return shots;
}

function runUp(from: number, to: number): Shot[] {
  if (to - from < TWO_SHOTS) return [shot('chase', from, to)];
  const cut = from + (to - from) * 0.55;
  return [shot('trackside', from, cut), shot('chase', cut, to)];
}

/** What fills the time between the fixed shots. */
function fill(from: number, to: number, last: boolean, ploughs: boolean) {
  if (to - from <= 0) return [];
  // Ends on the robot ploughing on.
  if (last) {
    const cut = ploughs ? from : Math.max(from, to - AFTER);
    return [...(cut > from ? runUp(from, cut) : []), shot('after', cut, to)];
  }
  if (ploughs && to - from > AFTER + SHORTEST)
    return [shot('after', from, from + AFTER), ...runUp(from + AFTER, to)];
  return ploughs ? [shot('after', from, to)] : runUp(from, to);
}

/** The shots, in order and without gaps. */
export function shotList(run: RunEvents): Shot[] {
  const fixed = impacts(run);
  for (const cast of run.casts) {
    // An impact is worth more than the glow coming on.
    const before = fixed.filter((s) => s.from <= cast).at(-1);
    const after = fixed.find((s) => s.from > cast);
    const from = Math.max(0, cast - CAST_LEAD, before?.to ?? 0);
    const to = Math.min(
      run.duration,
      cast + CAST_HOLD,
      after?.from ?? Infinity
    );
    if (from > cast || to - from < SHORTEST) continue;
    fixed.push(shot('cast', from, to));
    fixed.sort((a, b) => a.from - b.from);
  }
  const first = fixed[0]?.from ?? 0;
  const lastEvent = Math.max(0, ...run.casts, ...run.hits.map((h) => h.time));
  const end =
    run.hits.length > 0
      ? Math.min(run.duration, lastEvent + TAIL)
      : run.duration;
  const shots: Shot[] = [];
  let at = first;
  fixed.forEach((s, i) => {
    const ploughs = fixed[i - 1]?.kind === 'impact';
    shots.push(...fill(at, s.from, false, ploughs), s);
    at = s.to;
  });
  shots.push(...fill(at, end, true, fixed.at(-1)?.kind === 'impact'));
  return merge(shots);
}

/** Give a too short shot's time to the one before it (or after, for the
 * first). The fixed shots stay. */
function merge(shots: readonly Shot[]): Shot[] {
  const out: Shot[] = [];
  let carry: number | null = null;
  for (const s of shots) {
    const keep = s.hits.length > 0 || s.kind === 'cast';
    const from: number = carry ?? s.from;
    if (!keep && s.to - from < SHORTEST) {
      const before = out.at(-1);
      if (before) before.to = s.to;
      else carry = from;
      continue;
    }
    out.push({ ...s, from });
    carry = null;
  }
  return out;
}

const ease = (t: number): number => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};

/** How fast the playback's clock runs at a simulated time: 1, and SLOW
 * through each hit. */
export function playbackRate(
  hits: readonly { time: number }[],
  time: number
): number {
  const [far, near] = SLOW_IN;
  const slowest = Math.max(
    0,
    ...hits.map((hit) => {
      const t = time - hit.time;
      return t < 0
        ? ease((t + far) / (far - near))
        : 1 - ease((t - SLOW_HOLD) / SLOW_OUT);
    })
  );
  return 1 - (1 - SLOW) * slowest;
}
