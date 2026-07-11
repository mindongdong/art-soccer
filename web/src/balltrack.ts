import type { BallData } from './loader';

/** Leftmost index with t >= limit (sorted ascending). */
export function lowerBound(t: Float32Array, limit: number): number {
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] < limit) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Ball pitch position at `seconds`, interpolated between adjacent events.
 * Gaps longer than `maxGap` snap to the nearest event instead (dead time). */
export function ballPositionAt(
  ball: BallData,
  seconds: number,
  maxGap: number,
): [number, number] | null {
  const next = lowerBound(ball.t, seconds);
  const prev = next - 1;
  if (prev < 0) return next < ball.count ? [ball.x[next], ball.y[next]] : null;
  if (next >= ball.count) return [ball.x[prev], ball.y[prev]];
  const gap = ball.t[next] - ball.t[prev];
  if (gap > maxGap) {
    const nearest = seconds - ball.t[prev] <= ball.t[next] - seconds ? prev : next;
    return [ball.x[nearest], ball.y[nearest]];
  }
  const u = gap > 0 ? (seconds - ball.t[prev]) / gap : 0;
  return [
    ball.x[prev] + (ball.x[next] - ball.x[prev]) * u,
    ball.y[prev] + (ball.y[next] - ball.y[prev]) * u,
  ];
}
