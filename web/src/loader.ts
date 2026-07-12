/** Binary/JSON data loading. Formats are specified in PLAN.md §4. */

import {
  REFERENCE_MATCH_SECONDS,
  TOWER_HEIGHT_90,
  TOWER_HEIGHT_MAX,
  TOWER_HEIGHT_MIN,
} from './constants';

const FORMAT_VERSION = 1;
const PARTICLE_STRIDE = 16;
const BALL_STRIDE = 20;

export interface TeamMeta {
  id: number;
  name: string;
  color: string;
}

export interface PeriodMeta {
  period: number;
  t0: number;
  t1: number;
}

export interface GoalMeta {
  t: number;
  scorer: string;
  team: number;
  minute: string;
  period: number;
}

/** Per-band match-identity profile (PLAN §9), produced by preprocess. */
export interface MatchProfile {
  band_seconds: number;
  /** Freeze-frame density per band, 0..1 (1 = busiest band). */
  density: number[];
  /** Territory dominance per band, -1 (away) .. +1 (home). */
  territory: number[];
}

export interface MatchMeta {
  match_id: number;
  teams: [TeamMeta, TeamMeta];
  score: string;
  stage: string;
  date: string;
  duration: number;
  periods: PeriodMeta[];
  goals: GoalMeta[];
  profile: MatchProfile;
  particle_count: { hq: number; lq: number };
  /** World-unit tower height for this match (computed client-side, PLAN §9). */
  towerHeight: number;
}

/** One entry of data/matches.json (gallery index). */
export interface MatchIndexEntry {
  match_id: number;
  teams: [TeamMeta, TeamMeta];
  score: string;
  stage: string;
  date: string;
  duration: number;
  goal_count: number;
}

/** Match-length-proportional tower height, clamped to §2's envelope. */
export function towerHeightFor(duration: number): number {
  const raw = (duration / REFERENCE_MATCH_SECONDS) * TOWER_HEIGHT_90;
  return Math.min(TOWER_HEIGHT_MAX, Math.max(TOWER_HEIGHT_MIN, raw));
}

export interface ParticleData {
  count: number;
  /** x[i] in 0-120, y[i] in 0-80 (pitch plane), t[i] in seconds. */
  x: Float32Array;
  y: Float32Array;
  t: Float32Array;
  /** 0 = home, 1 = away. */
  team: Uint8Array;
  /** bit0 = actor, bit1 = keeper. */
  flags: Uint8Array;
}

export interface BallData {
  count: number;
  x: Float32Array;
  y: Float32Array;
  t: Float32Array;
  /** 0 other, 1 pass, 2 carry, 3 shot, 4 goal. */
  type: Uint8Array;
  /** StatsBomb xG (0-1), 0 for non-shots. */
  xg: Float32Array;
}

async function fetchBinary(url: string, stride: number): Promise<DataView> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`failed to fetch ${url}: HTTP ${resp.status}`);
  }
  const buffer = await resp.arrayBuffer();
  if (buffer.byteLength < 4) {
    throw new Error(`${url}: file too small (${buffer.byteLength} bytes)`);
  }
  const view = new DataView(buffer);
  const version = view.getUint32(0, true);
  if (version !== FORMAT_VERSION) {
    throw new Error(`${url}: format version ${version}, expected ${FORMAT_VERSION}`);
  }
  const bodyLength = buffer.byteLength - 4;
  if (bodyLength % stride !== 0) {
    throw new Error(`${url}: body ${bodyLength} bytes is not a multiple of ${stride}`);
  }
  return new DataView(buffer, 4);
}

export async function loadMeta(url: string): Promise<MatchMeta> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`failed to fetch ${url}: HTTP ${resp.status}`);
  }
  const meta = (await resp.json()) as Omit<MatchMeta, 'towerHeight'>;
  if (!Array.isArray(meta.teams) || meta.teams.length !== 2 || !(meta.duration > 0)) {
    throw new Error(`${url}: malformed meta.json`);
  }
  const profile = meta.profile;
  if (
    !profile ||
    !(profile.band_seconds > 0) ||
    !Array.isArray(profile.density) ||
    !Array.isArray(profile.territory) ||
    profile.density.length !== profile.territory.length ||
    profile.density.length === 0
  ) {
    throw new Error(`${url}: missing/malformed profile (rebuild with build.py)`);
  }
  return { ...meta, towerHeight: towerHeightFor(meta.duration) };
}

export async function loadMatches(url: string): Promise<MatchIndexEntry[]> {
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`failed to fetch ${url}: HTTP ${resp.status}`);
  }
  const entries = (await resp.json()) as MatchIndexEntry[];
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error(`${url}: empty match index`);
  }
  return entries;
}

export async function loadParticles(url: string): Promise<ParticleData> {
  const body = await fetchBinary(url, PARTICLE_STRIDE);
  const count = body.byteLength / PARTICLE_STRIDE;
  const data: ParticleData = {
    count,
    x: new Float32Array(count),
    y: new Float32Array(count),
    t: new Float32Array(count),
    team: new Uint8Array(count),
    flags: new Uint8Array(count),
  };
  for (let i = 0; i < count; i++) {
    const base = i * PARTICLE_STRIDE;
    data.x[i] = body.getFloat32(base, true);
    data.y[i] = body.getFloat32(base + 4, true);
    data.t[i] = body.getFloat32(base + 8, true);
    data.team[i] = body.getUint8(base + 12);
    data.flags[i] = body.getUint8(base + 13);
  }
  return data;
}

export async function loadBall(url: string): Promise<BallData> {
  const body = await fetchBinary(url, BALL_STRIDE);
  const count = body.byteLength / BALL_STRIDE;
  const data: BallData = {
    count,
    x: new Float32Array(count),
    y: new Float32Array(count),
    t: new Float32Array(count),
    type: new Uint8Array(count),
    xg: new Float32Array(count),
  };
  for (let i = 0; i < count; i++) {
    const base = i * BALL_STRIDE;
    data.x[i] = body.getFloat32(base, true);
    data.y[i] = body.getFloat32(base + 4, true);
    data.t[i] = body.getFloat32(base + 8, true);
    data.type[i] = body.getUint8(base + 12);
    data.xg[i] = body.getUint16(base + 14, true) / 10000;
  }
  return data;
}
