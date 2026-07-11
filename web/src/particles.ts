import * as THREE from 'three';
import type { BallData, MatchMeta, ParticleData } from './loader';
import {
  CUTAWAY_FADE_SECONDS,
  GOAL_GLOW_BRIGHTNESS,
  GOAL_GLOW_DIST_SIGMA,
  GOAL_GLOW_TIME_SIGMA,
  PARTICLE_ALPHA,
  PARTICLE_SIZE,
  SCRUB_DIM_FACTOR,
  TOWER_HEIGHT,
} from './constants';

const BALL_TYPE_GOAL = 4;

const VERTEX_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aT;
  attribute float aGlow;
  uniform float uSize;
  uniform float uTime;
  uniform float uCutFade;
  varying vec3 vColor;
  varying float vFade;
  varying float vGlow;

  void main() {
    vColor = aColor;
    vGlow = aGlow;
    // Cutaway: particles later than uTime fade out over uCutFade seconds.
    vFade = 1.0 - smoothstep(uTime, uTime + uCutFade, aT);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uSize * (1.0 + vGlow) * (300.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform float uAlpha;
  uniform float uGlowBoost;
  varying vec3 vColor;
  varying float vFade;
  varying float vGlow;

  void main() {
    if (vFade <= 0.001) discard;
    float dist = length(gl_PointCoord - 0.5);
    if (dist > 0.5) discard;
    float falloff = smoothstep(0.5, 0.0, dist);
    vec3 color = vColor * (1.0 + vGlow * uGlowBoost);
    gl_FragColor = vec4(color, falloff * uAlpha * vFade);
  }
`;

interface GoalPoint {
  x: number;
  y: number;
  t: number;
}

function goalPositions(ball: BallData): GoalPoint[] {
  const goals: GoalPoint[] = [];
  for (let i = 0; i < ball.count; i++) {
    if (ball.type[i] === BALL_TYPE_GOAL) {
      goals.push({ x: ball.x[i], y: ball.y[i], t: ball.t[i] });
    }
  }
  return goals;
}

/** Gaussian proximity (time x space) of each particle to the nearest goal. */
function computeGlow(data: ParticleData, goals: GoalPoint[]): Float32Array {
  const glow = new Float32Array(data.count);
  const timeDenom = 2 * GOAL_GLOW_TIME_SIGMA * GOAL_GLOW_TIME_SIGMA;
  const distDenom = 2 * GOAL_GLOW_DIST_SIGMA * GOAL_GLOW_DIST_SIGMA;
  for (let i = 0; i < data.count; i++) {
    let best = 0;
    for (const goal of goals) {
      const dt = data.t[i] - goal.t;
      const dx = data.x[i] - goal.x;
      const dy = data.y[i] - goal.y;
      const value = Math.exp(
        -(dt * dt) / timeDenom - (dx * dx + dy * dy) / distDenom,
      );
      if (value > best) best = value;
    }
    glow[i] = best;
  }
  return glow;
}

export interface ParticleCloud {
  points: THREE.Points;
  /** Cutaway time in seconds; set to meta.duration for the full sculpture. */
  setTime(seconds: number): void;
  /** Dim the nebula (scrub mode) so floor overlays stand out. */
  setDimmed(dimmed: boolean): void;
  dispose(): void;
}

/** The player-cloud nebula: one additive point per freeze-frame player. */
export function createParticles(
  data: ParticleData,
  ball: BallData,
  meta: MatchMeta,
): ParticleCloud {
  const positions = new Float32Array(data.count * 3);
  const colors = new Float32Array(data.count * 3);
  const teamColors = [
    new THREE.Color(meta.teams[0].color),
    new THREE.Color(meta.teams[1].color),
  ];

  for (let i = 0; i < data.count; i++) {
    positions[i * 3] = data.x[i] - 60;
    positions[i * 3 + 1] = (data.t[i] / meta.duration) * TOWER_HEIGHT;
    positions[i * 3 + 2] = data.y[i] - 40;
    const color = teamColors[data.team[i]];
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aT', new THREE.BufferAttribute(data.t.slice(), 1));
  geometry.setAttribute(
    'aGlow',
    new THREE.BufferAttribute(computeGlow(data, goalPositions(ball)), 1),
  );

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uSize: { value: PARTICLE_SIZE },
      uAlpha: { value: PARTICLE_ALPHA },
      uTime: { value: meta.duration },
      uCutFade: { value: CUTAWAY_FADE_SECONDS },
      uGlowBoost: { value: GOAL_GLOW_BRIGHTNESS },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  return {
    points,
    setTime(seconds: number) {
      material.uniforms.uTime.value = seconds;
    },
    setDimmed(dimmed: boolean) {
      material.uniforms.uAlpha.value = dimmed
        ? PARTICLE_ALPHA * SCRUB_DIM_FACTOR
        : PARTICLE_ALPHA;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
