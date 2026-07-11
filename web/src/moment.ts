import * as THREE from 'three';
import type { BallData, MatchMeta, ParticleData } from './loader';
import {
  MOMENT_ALPHA,
  MOMENT_BALL_COLOR,
  MOMENT_DOT_SIZE,
  MOMENT_WINDOW_SECONDS,
} from './constants';

/** 22 players + ball, with headroom for noisy frames. */
const MAX_DOTS = 40;
const FLAG_ACTOR = 1 << 0;

const VERTEX_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aScale;
  uniform float uSize;
  varying vec3 vColor;

  void main() {
    vColor = aColor;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uSize * aScale * (300.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform float uAlpha;
  varying vec3 vColor;

  void main() {
    float dist = length(gl_PointCoord - 0.5);
    if (dist > 0.5) discard;
    float edge = smoothstep(0.5, 0.38, dist);
    gl_FragColor = vec4(vColor, edge * uAlpha);
  }
`;

/** Leftmost index with t >= limit (sorted ascending). */
function lowerBound(t: Float32Array, limit: number): number {
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] < limit) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface MomentView {
  points: THREE.Points;
  /** Project the freeze frame nearest to `seconds` onto the pitch floor. */
  showAt(seconds: number): void;
  hide(): void;
}

/** Tactics-board overlay: while scrubbing, the players captured in the 360
 * frame closest to the scrub time (plus the interpolated ball) are drawn as
 * solid dots on the pitch floor. */
export function createMomentView(
  data: ParticleData,
  ball: BallData,
  meta: MatchMeta,
): MomentView {
  const positions = new Float32Array(MAX_DOTS * 3);
  const colors = new Float32Array(MAX_DOTS * 3);
  const scales = new Float32Array(MAX_DOTS);

  const geometry = new THREE.BufferGeometry();
  const positionAttr = new THREE.BufferAttribute(positions, 3);
  const colorAttr = new THREE.BufferAttribute(colors, 3);
  const scaleAttr = new THREE.BufferAttribute(scales, 1);
  geometry.setAttribute('position', positionAttr);
  geometry.setAttribute('aColor', colorAttr);
  geometry.setAttribute('aScale', scaleAttr);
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
  ];
  const ballColor = new THREE.Color(MOMENT_BALL_COLOR);

  const putDot = (
    index: number,
    x: number,
    y: number,
    color: THREE.Color,
    scale: number,
  ) => {
    positions[index * 3] = x - 60;
    positions[index * 3 + 1] = 0.3;
    positions[index * 3 + 2] = y - 40;
    colors[index * 3] = color.r;
    colors[index * 3 + 1] = color.g;
    colors[index * 3 + 2] = color.b;
    scales[index] = scale;
  };

  /** Frame nearest to `seconds`: contiguous run of identical t values. */
  const findFrame = (seconds: number): [number, number] | null => {
    const lo = lowerBound(data.t, seconds - MOMENT_WINDOW_SECONDS);
    const hi = lowerBound(data.t, seconds + MOMENT_WINDOW_SECONDS);
    if (lo >= hi) return null;
    let best = lo;
    for (let i = lo; i < hi; i++) {
      if (Math.abs(data.t[i] - seconds) < Math.abs(data.t[best] - seconds)) {
        best = i;
      }
    }
    const frameT = data.t[best];
    let a = best;
    let b = best + 1;
    while (a > 0 && data.t[a - 1] === frameT) a--;
    while (b < data.count && data.t[b] === frameT) b++;
    return [a, b];
  };

  /** Ball position at `seconds`, interpolated within a possession chain. */
  const ballAt = (seconds: number): [number, number] | null => {
    const next = lowerBound(ball.t, seconds);
    const prev = next - 1;
    if (prev < 0) return next < ball.count ? [ball.x[next], ball.y[next]] : null;
    if (next >= ball.count) return [ball.x[prev], ball.y[prev]];
    const gap = ball.t[next] - ball.t[prev];
    if (gap > MOMENT_WINDOW_SECONDS) {
      const nearest = seconds - ball.t[prev] <= ball.t[next] - seconds ? prev : next;
      return [ball.x[nearest], ball.y[nearest]];
    }
    const u = gap > 0 ? (seconds - ball.t[prev]) / gap : 0;
    return [
      ball.x[prev] + (ball.x[next] - ball.x[prev]) * u,
      ball.y[prev] + (ball.y[next] - ball.y[prev]) * u,
    ];
  };

  return {
    points,
    showAt(seconds: number) {
      let count = 0;
      const frame = findFrame(seconds);
      if (frame) {
        for (let i = frame[0]; i < frame[1] && count < MAX_DOTS - 1; i++) {
          const isActor = (data.flags[i] & FLAG_ACTOR) !== 0;
          putDot(count++, data.x[i], data.y[i], teamColors[data.team[i]],
                 isActor ? 1.5 : 1);
        }
      }
      const ballPos = ballAt(seconds);
      if (ballPos) {
        putDot(count++, ballPos[0], ballPos[1], ballColor, 0.7);
      }
      geometry.setDrawRange(0, count);
      positionAttr.needsUpdate = true;
      colorAttr.needsUpdate = true;
      scaleAttr.needsUpdate = true;
      points.visible = count > 0;
    },
    hide() {
      points.visible = false;
    },
  };
}
