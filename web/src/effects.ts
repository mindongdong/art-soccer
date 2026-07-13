import * as THREE from 'three';
import type { BallData, MatchMeta } from './loader';
import type { Playback } from './playback';
import { lowerBound } from './balltrack';
import {
  BURST_STRENGTH,
  BURST_TIME_SIGMA,
  EFFECT_MAX_PX,
  GOAL_HEIGHT,
  HALO_ALPHA,
  HALO_FADE_SECONDS,
  HALO_POINTS,
  HALO_RADIUS,
  HALO_SIZE,
  RAY_FLOW_SPEED,
  RAY_PARTICLES,
  RAY_SIZE,
  RAY_TIME_SIGMA,
  RING_DURATION_REAL,
  RING_MAX_RADIUS,
  RING_POINTS,
  RING_SIZE,
} from './constants';

const BALL_TYPE_GOAL = 4;
/** Sentinel that keeps rings/rays fully off (full-sculpture mode). */
export const EFFECTS_OFF = -1e9;

const RAY_VERTEX = /* glsl */ `
  attribute vec3 aTarget;
  attribute float aPhase;
  attribute float aGoalT;
  uniform float uMatch;
  uniform float uFlow;
  uniform float uSize;
  varying float vAlpha;
  varying float vFrac;

  void main() {
    float frac = fract(aPhase + uFlow * ${RAY_FLOW_SPEED.toFixed(2)});
    vec3 pos = mix(position, aTarget, frac);
    float dt = uMatch - aGoalT;
    vAlpha = exp(-dt * dt / ${(2 * RAY_TIME_SIGMA * RAY_TIME_SIGMA).toFixed(1)});
    vFrac = frac;
    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = min(
      uSize * (1.0 - 0.45 * frac) * (300.0 / max(-mvPosition.z, 1.0)),
      ${EFFECT_MAX_PX.toFixed(1)});
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const RAY_FRAGMENT = /* glsl */ `
  varying float vAlpha;
  varying float vFrac;

  void main() {
    if (vAlpha < 0.01) discard;
    float dist = length(gl_PointCoord - 0.5);
    if (dist > 0.5) discard;
    float falloff = smoothstep(0.5, 0.0, dist);
    vec3 color = mix(vec3(1.0, 0.92, 0.7), vec3(1.0, 1.0, 1.0), vFrac);
    gl_FragColor = vec4(color, falloff * vAlpha * (1.0 - 0.35 * vFrac));
  }
`;

const RING_VERTEX = /* glsl */ `
  attribute float aAngle;
  attribute float aGoalReal;
  attribute float aHeight;
  uniform float uReal;
  uniform float uSize;
  varying float vAlpha;

  void main() {
    float p = (uReal - aGoalReal) / ${RING_DURATION_REAL.toFixed(2)};
    float active = step(0.0, p) * step(p, 1.0);
    p = clamp(p, 0.0, 1.0);
    float eased = 1.0 - pow(1.0 - p, 3.0);
    float radius = mix(6.0, ${RING_MAX_RADIUS.toFixed(1)}, eased);
    vec3 pos = vec3(cos(aAngle) * radius, aHeight, sin(aAngle) * radius);
    vAlpha = active * pow(1.0 - p, 1.5);
    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = min(
      uSize * (300.0 / max(-mvPosition.z, 1.0)), ${EFFECT_MAX_PX.toFixed(1)});
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const RING_FRAGMENT = /* glsl */ `
  varying float vAlpha;

  void main() {
    if (vAlpha < 0.01) discard;
    float dist = length(gl_PointCoord - 0.5);
    if (dist > 0.5) discard;
    float falloff = smoothstep(0.5, 0.0, dist);
    gl_FragColor = vec4(vec3(1.0, 0.95, 0.8), falloff * vAlpha);
  }
`;

const HALO_VERTEX = /* glsl */ `
  attribute float aAngle;
  attribute float aGoalT;
  attribute float aHeight;
  attribute vec3 aColor;
  uniform float uMatch;
  uniform float uSize;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vColor = aColor;
    // The ring is engraved once its goal has happened (cutaway-consistent).
    vAlpha = smoothstep(aGoalT, aGoalT + ${HALO_FADE_SECONDS.toFixed(1)}, uMatch);
    vec3 pos = vec3(
      cos(aAngle) * ${HALO_RADIUS.toFixed(1)},
      aHeight,
      sin(aAngle) * ${HALO_RADIUS.toFixed(1)});
    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_PointSize = min(
      uSize * (300.0 / max(-mvPosition.z, 1.0)), ${EFFECT_MAX_PX.toFixed(1)});
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const HALO_FRAGMENT = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    if (vAlpha < 0.01) discard;
    float dist = length(gl_PointCoord - 0.5);
    if (dist > 0.5) discard;
    float falloff = smoothstep(0.5, 0.0, dist);
    gl_FragColor = vec4(vColor * 1.4, falloff * vAlpha * ${HALO_ALPHA.toFixed(2)});
  }
`;

/** Permanent "tree ring" per goal (PLAN §9): a scoring-team-colored particle
 * ring engraved at the goal's height, part of the finished sculpture. */
function createHalos(meta: MatchMeta): THREE.Points {
  const count = meta.goals.length * HALO_POINTS;
  const positions = new Float32Array(count * 3);
  const angles = new Float32Array(count);
  const goalTs = new Float32Array(count);
  const heights = new Float32Array(count);
  const colors = new Float32Array(count * 3);

  meta.goals.forEach((goal, g) => {
    const height = (goal.t / meta.duration) * meta.towerHeight;
    const color = new THREE.Color(meta.teams[goal.team].color);
    for (let k = 0; k < HALO_POINTS; k++) {
      const i = g * HALO_POINTS + k;
      angles[i] = (k / HALO_POINTS) * Math.PI * 2;
      goalTs[i] = goal.t;
      heights[i] = height;
      positions[i * 3 + 1] = height;
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
  geometry.setAttribute('aGoalT', new THREE.BufferAttribute(goalTs, 1));
  geometry.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.ShaderMaterial({
    vertexShader: HALO_VERTEX,
    fragmentShader: HALO_FRAGMENT,
    uniforms: {
      uMatch: { value: EFFECTS_OFF },
      uSize: { value: HALO_SIZE },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

interface ShotInfo {
  x: number;
  y: number;
  t: number;
}

/** Ball event marking each goal (the shot location — type 4 = scored shot). */
function goalShots(ball: BallData, meta: MatchMeta): ShotInfo[] {
  const shots: ShotInfo[] = [];
  for (const goal of meta.goals) {
    let best = -1;
    let bestDt = Infinity;
    const around = lowerBound(ball.t, goal.t - 5);
    for (let i = around; i < ball.count && ball.t[i] <= goal.t + 5; i++) {
      if (ball.type[i] !== BALL_TYPE_GOAL) continue;
      const dt = Math.abs(ball.t[i] - goal.t);
      if (dt < bestDt) {
        bestDt = dt;
        best = i;
      }
    }
    if (best >= 0) {
      shots.push({ x: ball.x[best], y: ball.y[best], t: ball.t[best] });
    } else {
      // Fallback: penalty-spot-ish ray toward the nearer goal at goal.t.
      shots.push({ x: 108, y: 40, t: goal.t });
    }
  }
  return shots;
}

function createRays(shots: ShotInfo[]): THREE.Points {
  const count = shots.length * RAY_PARTICLES;
  const origins = new Float32Array(count * 3);
  const targets = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  const goalTs = new Float32Array(count);

  shots.forEach((shot, s) => {
    // The nearer goal line is the one shot at (all data is in absolute
    // pitch coords; shots land in the attacking third).
    const gx = shot.x > 60 ? 120 : 0;
    for (let k = 0; k < RAY_PARTICLES; k++) {
      const i = s * RAY_PARTICLES + k;
      origins[i * 3] = shot.x - 60;
      origins[i * 3 + 1] = 0.6;
      origins[i * 3 + 2] = shot.y - 40;
      targets[i * 3] = gx - 60;
      targets[i * 3 + 1] = GOAL_HEIGHT * 0.5;
      targets[i * 3 + 2] = 0;
      phases[i] = k / RAY_PARTICLES;
      goalTs[i] = shot.t;
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(origins, 3));
  geometry.setAttribute('aTarget', new THREE.BufferAttribute(targets, 3));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aGoalT', new THREE.BufferAttribute(goalTs, 1));

  const material = new THREE.ShaderMaterial({
    vertexShader: RAY_VERTEX,
    fragmentShader: RAY_FRAGMENT,
    uniforms: {
      uMatch: { value: EFFECTS_OFF },
      uFlow: { value: 0 },
      uSize: { value: RAY_SIZE },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

function createRings(meta: MatchMeta, playback: Playback): THREE.Points {
  const count = meta.goals.length * RING_POINTS;
  const positions = new Float32Array(count * 3);
  const angles = new Float32Array(count);
  const goalReals = new Float32Array(count);
  const heights = new Float32Array(count);

  meta.goals.forEach((goal, g) => {
    const height = (goal.t / meta.duration) * meta.towerHeight;
    const real = playback.realAt(goal.t);
    for (let k = 0; k < RING_POINTS; k++) {
      const i = g * RING_POINTS + k;
      angles[i] = (k / RING_POINTS) * Math.PI * 2;
      goalReals[i] = real;
      heights[i] = height;
      positions[i * 3 + 1] = height;
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
  geometry.setAttribute('aGoalReal', new THREE.BufferAttribute(goalReals, 1));
  geometry.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1));

  const material = new THREE.ShaderMaterial({
    vertexShader: RING_VERTEX,
    fragmentShader: RING_FRAGMENT,
    uniforms: {
      uReal: { value: EFFECTS_OFF },
      uSize: { value: RING_SIZE },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

export interface GoalEffects {
  group: THREE.Group;
  /** Match time drives ray visibility (also during scrubbing). */
  setMatchTime(seconds: number): void;
  /** Real playback time drives ring pulses; EFFECTS_OFF hides them. */
  setRealTime(seconds: number): void;
  /** Cutaway time drives the permanent goal halos (tree rings, PLAN §9). */
  setHaloTime(seconds: number): void;
}

/** Shot rays + goal ring pulses (PLAN §8) + permanent halos (PLAN §9). */
export function createGoalEffects(
  ball: BallData,
  meta: MatchMeta,
  playback: Playback,
): GoalEffects {
  const rays = createRays(goalShots(ball, meta));
  const rings = createRings(meta, playback);
  const halos = createHalos(meta);
  const group = new THREE.Group();
  group.add(rays);
  group.add(rings);
  group.add(halos);

  const rayMaterial = rays.material as THREE.ShaderMaterial;
  const ringMaterial = rings.material as THREE.ShaderMaterial;
  const haloMaterial = halos.material as THREE.ShaderMaterial;

  return {
    group,
    setMatchTime(seconds: number) {
      rayMaterial.uniforms.uMatch.value = seconds;
    },
    setRealTime(seconds: number) {
      ringMaterial.uniforms.uReal.value = seconds;
      rayMaterial.uniforms.uFlow.value = seconds === EFFECTS_OFF ? 0 : seconds;
    },
    setHaloTime(seconds: number) {
      haloMaterial.uniforms.uMatch.value = seconds;
    },
  };
}

/** Transient glow-burst envelope around goal times (drives setBurst). */
export function burstAt(meta: MatchMeta, seconds: number): number {
  const denom = 2 * BURST_TIME_SIGMA * BURST_TIME_SIGMA;
  let best = 0;
  for (const goal of meta.goals) {
    const dt = seconds - goal.t;
    if (Math.abs(dt) > BURST_TIME_SIGMA * 4) continue;
    const value = Math.exp(-(dt * dt) / denom);
    if (value > best) best = value;
  }
  return BURST_STRENGTH * best;
}
