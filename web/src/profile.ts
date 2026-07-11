import type { MatchMeta } from './loader';

/** Linear interpolation over the per-band profile arrays (PLAN §9).
 * Bands are sampled at their centers; times beyond the edges clamp. */
function sampleBands(values: number[], bandSeconds: number, t: number): number {
  const position = t / bandSeconds - 0.5;
  if (position <= 0) return values[0];
  const last = values.length - 1;
  if (position >= last) return values[last];
  const i = Math.floor(position);
  const u = position - i;
  return values[i] * (1 - u) + values[i + 1] * u;
}

/** Tempo at match time `t`: 0 (quietest band) .. 1 (busiest band). */
export function densityAt(meta: MatchMeta, t: number): number {
  return sampleBands(meta.profile.density, meta.profile.band_seconds, t);
}

/** Territory dominance at match time `t`: -1 (away) .. +1 (home). */
export function territoryAt(meta: MatchMeta, t: number): number {
  return sampleBands(meta.profile.territory, meta.profile.band_seconds, t);
}
