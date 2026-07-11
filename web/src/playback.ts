import type { BallData, MatchMeta } from './loader';
import {
  PLAYBACK_CHANCE_SPEED,
  PLAYBACK_SLOWMO_SIGMA,
  PLAYBACK_SLOWMO_SPEED,
  PLAYBACK_TABLE_STEP,
  PLAYBACK_TARGET_SECONDS,
  XG_WELL_THRESHOLD,
} from './constants';

const BALL_TYPE_SHOT = 3;
const BALL_TYPE_GOAL = 4;
const SHOOTOUT_PERIOD = 5;

/** A deceleration well: playback slows toward `speed` around match time `t`.
 * Goals/shoot-out kicks are deep; big chances are shallow (PLAN §9). */
interface Well {
  t: number;
  speed: number;
}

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

/** Deceleration wells: goals + shoot-out kicks (deep), big chances (shallow).
 * Big-chance wells keep goalless matches from playing back at one flat speed
 * (PLAN §9); shoot-out kicks stay deep even for saves/misses. */
function slowmoWells(meta: MatchMeta, ball: BallData): Well[] {
  const wells: Well[] = meta.goals.map((g) => ({
    t: g.t,
    speed: PLAYBACK_SLOWMO_SPEED,
  }));
  const shootout = meta.periods.find((p) => p.period === SHOOTOUT_PERIOD);
  const shootoutStart = shootout?.t0 ?? meta.duration + 1;
  const isDistinct = (t: number) =>
    wells.every((w) => Math.abs(w.t - t) > PLAYBACK_SLOWMO_SIGMA);

  for (let i = 0; i < ball.count; i++) {
    const isShot =
      ball.type[i] === BALL_TYPE_SHOT || ball.type[i] === BALL_TYPE_GOAL;
    if (!isShot || !isDistinct(ball.t[i])) continue;
    if (ball.t[i] >= shootoutStart) {
      // Missed/saved shoot-out kicks (goals are already in meta.goals).
      wells.push({ t: ball.t[i], speed: PLAYBACK_SLOWMO_SPEED });
    } else if (ball.xg[i] >= XG_WELL_THRESHOLD) {
      wells.push({ t: ball.t[i], speed: PLAYBACK_CHANCE_SPEED });
    }
  }
  return wells.sort((a, b) => a.t - b.t);
}

/** Gaussian proximity to one well center: 0 far away, 1 at the center. */
function gaussAt(match: number, t: number): number {
  const dt = match - t;
  if (Math.abs(dt) > PLAYBACK_SLOWMO_SIGMA * 4) return 0;
  return Math.exp(-(dt * dt) / (2 * PLAYBACK_SLOWMO_SIGMA * PLAYBACK_SLOWMO_SIGMA));
}

/** Slowest target speed among nearby wells, as a fraction of baseSpeed. */
function speedAt(match: number, baseSpeed: number, wells: Well[]): number {
  let speed = baseSpeed;
  for (const w of wells) {
    const g = gaussAt(match, w.t);
    if (g <= 0) continue;
    const value = baseSpeed + (w.speed - baseSpeed) * g;
    if (value < speed) speed = value;
  }
  return Math.max(speed, PLAYBACK_SLOWMO_SPEED);
}

function totalRealTime(
  duration: number,
  baseSpeed: number,
  wells: Well[],
): number {
  let real = 0;
  for (let t = 0; t < duration; t += PLAYBACK_TABLE_STEP) {
    real += PLAYBACK_TABLE_STEP /
      speedAt(t + PLAYBACK_TABLE_STEP / 2, baseSpeed, wells);
  }
  return real;
}

/** Bisect the base speed so the playthrough lands on the target length. */
function solveBaseSpeed(duration: number, wells: Well[]): number {
  let lo = PLAYBACK_SLOWMO_SPEED + 1;
  let hi = (duration / PLAYBACK_TARGET_SECONDS) * 8;
  for (let iter = 0; iter < 40; iter++) {
    const mid = (lo + hi) / 2;
    if (totalRealTime(duration, mid, wells) > PLAYBACK_TARGET_SECONDS) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

export function createPlayback(meta: MatchMeta, ball: BallData): Playback {
  const wells = slowmoWells(meta, ball);
  // Deep wells only: the camera dive/dim should not trigger on big chances.
  const deepWells = wells
    .filter((w) => w.speed === PLAYBACK_SLOWMO_SPEED)
    .map((w) => w.t);
  const baseSpeed = solveBaseSpeed(meta.duration, wells);

  // Cumulative lookup: matchGrid[i] = i * step, realGrid[i] = real time there.
  const steps = Math.ceil(meta.duration / PLAYBACK_TABLE_STEP);
  const realGrid = new Float64Array(steps + 1);
  const speedMid = (t: number) => speedAt(t, baseSpeed, wells);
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
    slowmoAt: (match) => {
      let best = 0;
      for (const t of deepWells) {
        const g = gaussAt(match, t);
        if (g > best) best = g;
      }
      return best;
    },
  };
}
