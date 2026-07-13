import * as THREE from 'three';
import type { BallData, MatchMeta, ParticleData } from './loader';
import { ballPositionAt, lowerBound } from './balltrack';
import {
  MOMENT_ALPHA,
  MOMENT_ALPHA_TAU,
  MOMENT_BALL_COLOR,
  MOMENT_DOT_SIZE,
  MOMENT_MAX_PX,
  MOMENT_MATCH_MAX_DIST,
  MOMENT_SEGMENT_MAX_GAP,
  MOMENT_SMOOTH_TAU,
  MOMENT_WINDOW_SECONDS,
} from './constants';

/** 22 players + ball + transient fade-in/out headroom. */
const MAX_DOTS = 64;
const FLAG_ACTOR = 1 << 0;
const BALL_TEAM = 2;
const REMOVE_ALPHA = 0.02;

const VERTEX_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aScale;
  attribute float aAlpha;
  uniform float uSize;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = min(
      uSize * aScale * (300.0 / max(-mvPosition.z, 1.0)),
      ${MOMENT_MAX_PX.toFixed(1)});
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform float uAlpha;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float dist = length(gl_PointCoord - 0.5);
    if (dist > 0.5) discard;
    float edge = smoothstep(0.5, 0.38, dist);
    gl_FragColor = vec4(vColor, edge * uAlpha * vAlpha);
  }
`;

/** One contiguous freeze frame (identical t run in the particle stream). */
interface Frame {
  t: number;
  start: number;
  end: number;
}

function buildFrames(data: ParticleData): Frame[] {
  const frames: Frame[] = [];
  let start = 0;
  for (let i = 1; i <= data.count; i++) {
    if (i === data.count || data.t[i] !== data.t[start]) {
      frames.push({ t: data.t[start], start, end: i });
      start = i;
    }
  }
  return frames;
}

interface Target {
  x: number;
  y: number;
  alpha: number;
  team: number;
  scale: number;
}

interface Dot {
  x: number;
  y: number;
  alpha: number;
  targetAlpha: number;
  team: number;
  scale: number;
}

/** Greedy nearest-neighbor matching: for each item in A, the index of its
 * partner in B (or -1). Pairs beyond maxDist stay unmatched. */
function greedyMatch(
  ax: number[],
  ay: number[],
  bx: number[],
  by: number[],
  maxDist: number,
): Int32Array {
  const result = new Int32Array(ax.length).fill(-1);
  const candidates: [number, number, number][] = [];
  const maxSq = maxDist * maxDist;
  for (let i = 0; i < ax.length; i++) {
    for (let j = 0; j < bx.length; j++) {
      const dx = ax[i] - bx[j];
      const dy = ay[i] - by[j];
      const d = dx * dx + dy * dy;
      if (d <= maxSq) candidates.push([d, i, j]);
    }
  }
  candidates.sort((p, q) => p[0] - q[0]);
  const usedB = new Uint8Array(bx.length);
  for (const [, i, j] of candidates) {
    if (result[i] !== -1 || usedB[j]) continue;
    result[i] = j;
    usedB[j] = 1;
  }
  return result;
}

export interface MomentView {
  points: THREE.Points;
  /** Advance the live tactics board toward `seconds`; dtReal smooths motion. */
  update(seconds: number, dtReal: number): void;
  /** Instant snap (scrub / debug): same as update with no smoothing. */
  showAt(seconds: number): void;
  hide(): void;
}

/** Tactics-board overlay on the pitch floor. During playback the dots are
 * tweened: consecutive freeze frames are joined by per-team nearest-neighbor
 * matching (PLAN §8 — no player IDs exist), positions chase exponentially,
 * and unmatched dots fade in/out instead of teleporting. */
export function createMomentView(
  data: ParticleData,
  ball: BallData,
  meta: MatchMeta,
): MomentView {
  const positions = new Float32Array(MAX_DOTS * 3);
  const colors = new Float32Array(MAX_DOTS * 3);
  const scales = new Float32Array(MAX_DOTS);
  const alphas = new Float32Array(MAX_DOTS);

  const geometry = new THREE.BufferGeometry();
  const positionAttr = new THREE.BufferAttribute(positions, 3);
  const colorAttr = new THREE.BufferAttribute(colors, 3);
  const scaleAttr = new THREE.BufferAttribute(scales, 1);
  const alphaAttr = new THREE.BufferAttribute(alphas, 1);
  geometry.setAttribute('position', positionAttr);
  geometry.setAttribute('aColor', colorAttr);
  geometry.setAttribute('aScale', scaleAttr);
  geometry.setAttribute('aAlpha', alphaAttr);
  geometry.setDrawRange(0, 0);

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uSize: { value: MOMENT_DOT_SIZE },
      uAlpha: { value: MOMENT_ALPHA },
    },
    transparent: true,
    depthWrite: false,
  });

  const points = new THREE.Points(geometry, material);
  points.visible = false;
  points.renderOrder = 10;

  const teamColors = [
    new THREE.Color(meta.teams[0].color),
    new THREE.Color(meta.teams[1].color),
    new THREE.Color(MOMENT_BALL_COLOR),
  ];

  const frames = buildFrames(data);
  const framesT = new Float32Array(frames.length);
  frames.forEach((f, i) => {
    framesT[i] = f.t;
  });

  // Segment matching cache: A-frame index -> partner index in B per A-point.
  let cachedSegment = -1;
  let cachedPairs: Int32Array[] = [];

  const framePoints = (frame: Frame, team: number) => {
    const xs: number[] = [];
    const ys: number[] = [];
    const actor: boolean[] = [];
    for (let i = frame.start; i < frame.end; i++) {
      if (data.team[i] !== team) continue;
      xs.push(data.x[i]);
      ys.push(data.y[i]);
      actor.push((data.flags[i] & FLAG_ACTOR) !== 0);
    }
    return { xs, ys, actor };
  };

  /** Targets for time `seconds`: interpolation between frames A and B. */
  const buildTargets = (seconds: number): Target[] => {
    const targets: Target[] = [];
    // Index of the last frame with t <= seconds.
    const after = lowerBound(framesT, seconds + 1e-6);
    const i = after - 1;
    const a = i >= 0 ? frames[i] : null;
    const b = i + 1 < frames.length ? frames[i + 1] : null;

    const pushFrame = (frame: Frame, alpha: number) => {
      for (let k = frame.start; k < frame.end; k++) {
        targets.push({
          x: data.x[k],
          y: data.y[k],
          alpha,
          team: data.team[k],
          scale: (data.flags[k] & FLAG_ACTOR) !== 0 ? 1.5 : 1,
        });
      }
    };

    if (a && b && b.t - a.t <= MOMENT_SEGMENT_MAX_GAP) {
      const u = (seconds - a.t) / (b.t - a.t);
      if (cachedSegment !== i) {
        cachedSegment = i;
        cachedPairs = [0, 1].map((team) => {
          const pa = framePoints(a, team);
          const pb = framePoints(b, team);
          return greedyMatch(pa.xs, pa.ys, pb.xs, pb.ys, MOMENT_MATCH_MAX_DIST);
        });
      }
      for (const team of [0, 1]) {
        const pa = framePoints(a, team);
        const pb = framePoints(b, team);
        const pairs = cachedPairs[team];
        const usedB = new Uint8Array(pb.xs.length);
        for (let k = 0; k < pa.xs.length; k++) {
          const j = pairs[k];
          if (j >= 0) {
            usedB[j] = 1;
            targets.push({
              x: pa.xs[k] + (pb.xs[j] - pa.xs[k]) * u,
              y: pa.ys[k] + (pb.ys[j] - pa.ys[k]) * u,
              alpha: 1,
              team,
              scale: (u < 0.5 ? pa.actor[k] : pb.actor[j]) ? 1.5 : 1,
            });
          } else {
            targets.push({
              x: pa.xs[k],
              y: pa.ys[k],
              alpha: 1 - u,
              team,
              scale: pa.actor[k] ? 1.5 : 1,
            });
          }
        }
        for (let j = 0; j < pb.xs.length; j++) {
          if (usedB[j]) continue;
          targets.push({
            x: pb.xs[j],
            y: pb.ys[j],
            alpha: u,
            team,
            scale: pb.actor[j] ? 1.5 : 1,
          });
        }
      }
    } else if (a && seconds - a.t <= MOMENT_WINDOW_SECONDS) {
      pushFrame(a, 1);
    } else if (!a && b && b.t - seconds <= MOMENT_WINDOW_SECONDS) {
      pushFrame(b, 1);
    }

    const ballPos = ballPositionAt(ball, seconds, MOMENT_WINDOW_SECONDS);
    if (ballPos) {
      targets.push({
        x: ballPos[0],
        y: ballPos[1],
        alpha: 1,
        team: BALL_TEAM,
        scale: 0.7,
      });
    }
    return targets;
  };

  let dots: Dot[] = [];

  const reconcile = (targets: Target[], dtReal: number, snap: boolean) => {
    const posBlend = snap ? 1 : 1 - Math.exp(-dtReal / MOMENT_SMOOTH_TAU);
    const alphaBlend = snap ? 1 : 1 - Math.exp(-dtReal / MOMENT_ALPHA_TAU);
    const next: Dot[] = [];

    for (const team of [0, 1, BALL_TEAM]) {
      const teamDots = dots.filter((d) => d.team === team);
      const teamTargets = targets.filter((t) => t.team === team);
      const pairs = greedyMatch(
        teamDots.map((d) => d.x),
        teamDots.map((d) => d.y),
        teamTargets.map((t) => t.x),
        teamTargets.map((t) => t.y),
        MOMENT_MATCH_MAX_DIST,
      );
      const usedTargets = new Uint8Array(teamTargets.length);
      for (let k = 0; k < teamDots.length; k++) {
        const dot = teamDots[k];
        const j = pairs[k];
        if (j >= 0) {
          const target = teamTargets[j];
          usedTargets[j] = 1;
          dot.x += (target.x - dot.x) * posBlend;
          dot.y += (target.y - dot.y) * posBlend;
          dot.targetAlpha = target.alpha;
          dot.scale = target.scale;
        } else {
          dot.targetAlpha = 0;
        }
        dot.alpha += (dot.targetAlpha - dot.alpha) * alphaBlend;
        if (dot.alpha > REMOVE_ALPHA || dot.targetAlpha > 0) next.push(dot);
      }
      for (let j = 0; j < teamTargets.length; j++) {
        if (usedTargets[j]) continue;
        const target = teamTargets[j];
        next.push({
          x: target.x,
          y: target.y,
          alpha: snap ? target.alpha : target.alpha * alphaBlend,
          targetAlpha: target.alpha,
          team,
          scale: target.scale,
        });
      }
    }
    dots = next.slice(0, MAX_DOTS);
  };

  const writeBuffers = () => {
    for (let i = 0; i < dots.length; i++) {
      const dot = dots[i];
      positions[i * 3] = dot.x - 60;
      positions[i * 3 + 1] = 0.3;
      positions[i * 3 + 2] = dot.y - 40;
      const color = teamColors[dot.team];
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
      scales[i] = dot.scale;
      alphas[i] = dot.alpha;
    }
    geometry.setDrawRange(0, dots.length);
    positionAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;
    scaleAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
    points.visible = dots.length > 0;
  };

  const update = (seconds: number, dtReal: number, snap = false) => {
    reconcile(buildTargets(seconds), dtReal, snap);
    writeBuffers();
  };

  return {
    points,
    update(seconds: number, dtReal: number) {
      update(seconds, dtReal);
    },
    showAt(seconds: number) {
      update(seconds, 1, true);
    },
    hide() {
      dots = [];
      points.visible = false;
    },
  };
}
