import type { BallData, MatchMeta } from './loader';
import {
  PLAYBACK_SLOWMO_SIGMA,
  PLAYBACK_SLOWMO_SPEED,
  PLAYBACK_TABLE_STEP,
  PLAYBACK_TARGET_SECONDS,
} from './constants';

const BALL_TYPE_SHOT = 3;
const BALL_TYPE_GOAL = 4;
const SHOOTOUT_PERIOD = 5;

/** Time-warped playback clock: maps real (wall) seconds to match seconds.
 * Base speed is solved so one playthrough hits PLAYBACK_TARGET_SECONDS while
 * every goal and shoot-out kick decelerates toward PLAYBACK_SLOWMO_SPEED. */
export interface Playback {
  /** Real-time length of one full playthrough, in seconds. */
  realDuration: number;
  /** Real seconds since playback start -> match seconds (clamped). */
  matchAt(real: number): number;
  /** Match seconds -> real seconds (for seeking). */
  realAt(match: number): number;
  /** Playback speed at a match time, in match seconds per real second. */
  speedAt(match: number): number;
  /** 0..1 depth inside a slow-mo well (drives the camera dive + dim). */
  slowmoAt(match: number): number;
}

/** Match times that deserve a slow-mo well: goals + shoot-out kicks. */
function slowmoMoments(meta: MatchMeta, ball: BallData): number[] {
  const moments = meta.goals.map((g) => g.t);
  const shootout = meta.periods.find((p) => p.period === SHOOTOUT_PERIOD);
  if (shootout) {
    for (let i = 0; i < ball.count; i++) {
      if (ball.t[i] < shootout.t0) continue;
      if (ball.type[i] !== BALL_TYPE_SHOT && ball.type[i] !== BALL_TYPE_GOAL) {
        continue;
      }
      // Goals are already in meta.goals; keep missed/saved kicks distinct.
      if (moments.every((t) => Math.abs(t - ball.t[i]) > PLAYBACK_SLOWMO_SIGMA)) {
        moments.push(ball.t[i]);
      }
    }
  }
  return moments.sort((a, b) => a - b);
}

/** Gaussian slow-mo envelope: 0 far from every moment, 1 at a moment. */
function envelopeAt(match: number, moments: number[]): number {
  const denom = 2 * PLAYBACK_SLOWMO_SIGMA * PLAYBACK_SLOWMO_SIGMA;
  let best = 0;
  for (const m of moments) {
    const dt = match - m;
    if (Math.abs(dt) > PLAYBACK_SLOWMO_SIGMA * 4) continue;
    const value = Math.exp(-(dt * dt) / denom);
    if (value > best) best = value;
  }
  return best;
}

function totalRealTime(
  duration: number,
  baseSpeed: number,
  moments: number[],
): number {
  let real = 0;
  for (let t = 0; t < duration; t += PLAYBACK_TABLE_STEP) {
    const g = envelopeAt(t + PLAYBACK_TABLE_STEP / 2, moments);
    const speed = baseSpeed + (PLAYBACK_SLOWMO_SPEED - baseSpeed) * g;
    real += PLAYBACK_TABLE_STEP / Math.max(speed, PLAYBACK_SLOWMO_SPEED);
  }
  return real;
}

/** Bisect the base speed so the playthrough lands on the target length. */
function solveBaseSpeed(duration: number, moments: number[]): number {
  let lo = PLAYBACK_SLOWMO_SPEED + 1;
  let hi = (duration / PLAYBACK_TARGET_SECONDS) * 8;
  for (let iter = 0; iter < 40; iter++) {
    const mid = (lo + hi) / 2;
    if (totalRealTime(duration, mid, moments) > PLAYBACK_TARGET_SECONDS) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

export function createPlayback(meta: MatchMeta, ball: BallData): Playback {
  const moments = slowmoMoments(meta, ball);
  const baseSpeed = solveBaseSpeed(meta.duration, moments);

  // Cumulative lookup: matchGrid[i] = i * step, realGrid[i] = real time there.
  const steps = Math.ceil(meta.duration / PLAYBACK_TABLE_STEP);
  const realGrid = new Float64Array(steps + 1);
  const speedMid = (t: number) => {
    const g = envelopeAt(t, moments);
    return Math.max(
      baseSpeed + (PLAYBACK_SLOWMO_SPEED - baseSpeed) * g,
      PLAYBACK_SLOWMO_SPEED,
    );
  };
  for (let i = 0; i < steps; i++) {
    const mid = (i + 0.5) * PLAYBACK_TABLE_STEP;
    realGrid[i + 1] = realGrid[i] + PLAYBACK_TABLE_STEP / speedMid(mid);
  }
  const realDuration = realGrid[steps];

  const matchAt = (real: number): number => {
    if (real <= 0) return 0;
    if (real >= realDuration) return meta.duration;
    let lo = 0;
    let hi = steps;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (realGrid[mid] < real) lo = mid + 1;
      else hi = mid;
    }
    const i = Math.max(1, lo);
    const span = realGrid[i] - realGrid[i - 1];
    const u = span > 0 ? (real - realGrid[i - 1]) / span : 0;
    return Math.min((i - 1 + u) * PLAYBACK_TABLE_STEP, meta.duration);
  };

  const realAt = (match: number): number => {
    if (match <= 0) return 0;
    if (match >= meta.duration) return realDuration;
    const exact = match / PLAYBACK_TABLE_STEP;
    const i = Math.min(Math.floor(exact), steps - 1);
    const u = exact - i;
    return realGrid[i] + (realGrid[i + 1] - realGrid[i]) * u;
  };

  return {
    realDuration,
    matchAt,
    realAt,
    speedAt: (match) => speedMid(match),
    slowmoAt: (match) => envelopeAt(match, moments),
  };
}
