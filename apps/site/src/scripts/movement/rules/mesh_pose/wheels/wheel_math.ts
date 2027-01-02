/**
 * The small functions the monowheel's animation code shares
 * (findings/mw-4-wheel-anim-2027-01-01.md section 1). The game keeps most
 * scalars in float32; here they are doubles: display only, and the
 * difference is far below a pixel.
 */
import {
  quatMul,
  quatNormalize,
  quatRotateVector,
  type Quat,
  type QuatIn,
} from '../../../math/quat';
import {
  floatSpringInterp,
  newFloatSpringState,
  type FloatSpringState,
} from '../../../math/spring';
import { axisAngle, type Transform } from '../../../math/transform';
import {
  add,
  dot,
  safeNormal,
  scale,
  size,
  sub,
  vec,
  type Vec3,
} from '../../../math/vec';

export const DEG = Math.PI / 180;
/** The longest step the game's springs take, s. */
export const SUB_STEP = 1 / 60;
export const TINY = 1e-4;

export const clamp = (x: number, lo: number, hi: number): number =>
  Math.min(Math.max(x, lo), hi);
export const clamp01 = (x: number): number => clamp(x, 0, 1);

/** `0x145384bf0`: `x` (not negative) kept under `limit`, bending off
 * exponentially in the last `soft` of it. */
export function softLimit(x: number, limit: number, soft: number): number {
  if (limit <= TINY) return 0;
  const zone = clamp01(soft) * limit;
  if (zone <= TINY) return Math.min(x, limit);
  const start = Math.max(limit - zone, 0);
  return x <= start ? x : start + (1 - Math.exp((start - x) / zone)) * zone;
}

/** `0x145384e90`: the same for either sign. */
export const softClamp = (x: number, limit: number, soft: number): number =>
  Math.sign(x) * softLimit(Math.abs(x), Math.max(limit, 0), soft);

/** `0x145384e30`: with a limit per direction. */
export const softClampTo = (
  x: number,
  down: number,
  up: number,
  soft: number
): number => softClamp(x, x < 0 ? down : up, soft);

/** `0x14538a750`: a smoothstep from `lo` to `hi`. */
export function smooth(x: number, lo: number, hi: number): number {
  const from = Math.max(lo, 0);
  const t = clamp01((x - from) / (Math.max(hi, from + TINY) - from));
  return (3 - 2 * t) * t * t;
}

/** `0x14538fbd0`: toward `target` at `rate` per second. */
export const approach = (
  value: number,
  target: number,
  rate: number,
  dt: number
): number =>
  rate <= 0
    ? target
    : dt <= 0
      ? value
      : target + (value - target) * Math.exp(-rate * dt);

/** The axes of a rotation. */
export const axisX = (q: QuatIn): Vec3 => quatRotateVector(q, vec(1, 0, 0));
export const axisY = (q: QuatIn): Vec3 => quatRotateVector(q, vec(0, 1, 0));
export const axisZ = (q: QuatIn): Vec3 => quatRotateVector(q, vec(0, 0, 1));

/** `q` turned by `degrees` about `axis`. */
export const turned = (q: QuatIn, axis: Vec3, degrees: number): Quat =>
  quatNormalize(quatMul(axisAngle(axis, degrees * DEG), q));

/** The part of `v` square to the unit vector `n`. */
export const across = (v: Vec3, n: Vec3): Vec3 => sub(v, scale(n, dot(v, n)));

/** `0x145397b70`: the sine between two directions; 1 without one. */
export function sineBetween(a: Vec3, b: Vec3): number {
  const u = safeNormal(a);
  const v = safeNormal(b);
  if (size(u) === 0 || size(v) === 0) return 1;
  return Math.sqrt(Math.max(1 - dot(u, v) ** 2, 0));
}

/** `0x145384c90`: `p` no further than `max` from `base + rest`. */
export function keepNear(
  p: Vec3,
  base: Vec3,
  rest: Vec3,
  max: number,
  soft: number
): Vec3 {
  if (max <= TINY) return p;
  const home = add(base, rest);
  const v = sub(p, home);
  const far = size(v);
  const near = softLimit(far, max, soft);
  return far > TINY && near < far ? add(home, scale(v, near / far)) : p;
}

/** `offset` in a transform's frame, moved into the space it is in. */
export const place = (t: Transform, offset: Vec3): Vec3 =>
  add(quatRotateVector(t.Rotation, offset), t.Translation);

/** `0x14539a000`: a float spring that runs in steps of 1/60 s toward a
 * target moving evenly over the frame. */
export class FloatSpring {
  value = 0;
  private from: number | null = null;
  private state: FloatSpringState = newFloatSpringState();

  constructor(private readonly tuning: readonly [number, number]) {}

  reset(value = 0): void {
    this.value = value;
    this.from = null;
    this.state = newFloatSpringState();
  }

  /** A push, per second. */
  kick(speed: number): void {
    this.state.velocity += speed;
  }

  update(target: number, dt: number): number {
    if (this.from === null) this.state = newFloatSpringState();
    const from = this.from ?? target;
    const [stiffness, damping] = this.tuning;
    steps(dt, (h, t) => {
      this.value = floatSpringInterp(
        this.value,
        from + (target - from) * t,
        this.state,
        stiffness,
        damping,
        h,
        1,
        0
      );
    });
    this.from = target;
    return this.value;
  }
}

/** Runs `step(h, t)` in steps of at most 1/60 s; `t` is how much of the
 * frame is done after it. Nothing beyond a second is integrated. */
export function steps(dt: number, step: (h: number, t: number) => void): void {
  const whole = Math.min(dt, 1);
  let left = whole;
  let done = 0;
  while (left > TINY) {
    const h = Math.min(left, SUB_STEP);
    done += h;
    step(h, clamp01(done / whole));
    left -= h;
  }
}
