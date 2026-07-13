import * as THREE from 'three';
import type { BallData, MatchMeta, ParticleData } from './loader';
import { densityAt, territoryAt } from './profile';
import {
  CUTAWAY_FADE_SECONDS,
  GOAL_GLOW_BRIGHTNESS,
  GOAL_GLOW_DIST_SIGMA,
  GOAL_GLOW_TIME_SIGMA,
  HOT_BRIGHTNESS,
  HOT_SIZE_BOOST,
  NEBULA_LIGHTNESS_SHIFT,
  NEBULA_SATURATION_BOOST,
  PARTICLE_ALPHA,
  PARTICLE_MAX_PX,
  PARTICLE_SIZE,
  SCRUB_DIM_FACTOR,
  TEMPO_RADIAL_AMP,
  TERRITORY_TINT,
} from './constants';

const BALL_TYPE_GOAL = 4;

const VERTEX_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aT;
  attribute float aGlow;
  uniform float uSize;
  uniform float uTime;
  uniform float uCutFade;
  uniform float uHotBand;
  uniform float uHotStrength;
  varying vec3 vColor;
  varying float vFade;
  varying float vGlow;
  varying float vHot;

  void main() {
    vColor = aColor;
    vGlow = aGlow;
    // Cutaway: particles later than uTime fade out over uCutFade seconds.
    vFade = 1.0 - smoothstep(uTime, uTime + uCutFade, aT);
    // Writing head: particles just revealed are born hot and cool down over
    // the hot band (match seconds, scaled from real seconds by the caller).
    float age = uTime - aT;
    vHot = uHotStrength * step(0.0, age) * exp(-age / max(uHotBand, 0.001));
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = min(
      uSize * (1.0 + vGlow) * (1.0 + ${HOT_SIZE_BOOST.toFixed(2)} * vHot)
        * (300.0 / max(-mvPosition.z, 1.0)),
      ${PARTICLE_MAX_PX.toFixed(1)});
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform float uAlpha;
  uniform float uGlowBoost;
  varying vec3 vColor;
  varying float vFade;
  varying float vGlow;
  varying float vHot;

  void main() {
    if (vFade <= 0.001) discard;
    float dist = length(gl_PointCoord - 0.5);
    if (dist > 0.5) discard;
    float falloff = smoothstep(0.5, 0.0, dist);
    vec3 base = mix(vColor, vec3(1.0, 0.93, 0.78), vHot * 0.65);
    vec3 color = base * (1.0 + vGlow * uGlowBoost + ${HOT_BRIGHTNESS.toFixed(2)} * vHot);
    gl_FragColor = vec4(color, falloff * uAlpha * vFade * (1.0 + 0.6 * vHot));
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
  /** Fractional dim (0 = full brightness, 1 = scrub dim) for camera dives. */
  setDimAmount(amount: number): void;
  /** Writing-head cooling: band in match seconds, strength 0..1 (0 = off). */
  setHot(bandSeconds: number, strength: number): void;
  /** Goal glow burst: transient extra multiplier on top of the base glow. */
  setBurst(extra: number): void;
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
  // Saturation recovery (PLAN §8): additive overlap washes hues toward white,
  // so the per-particle base colors start deeper than the UI team colors.
  const teamColors = [
    new THREE.Color(meta.teams[0].color).offsetHSL(
      0,
      NEBULA_SATURATION_BOOST,
      NEBULA_LIGHTNESS_SHIFT,
    ),
    new THREE.Color(meta.teams[1].color).offsetHSL(
      0,
      NEBULA_SATURATION_BOOST,
      NEBULA_LIGHTNESS_SHIFT,
    ),
  ];

  for (let i = 0; i < data.count; i++) {
    const t = data.t[i];
    // Tempo -> silhouette (PLAN §9): busy bands spread radially, quiet bands
    // contract. Tower coords only; floor overlays keep the honest positions.
    const radial = 1 + TEMPO_RADIAL_AMP * (densityAt(meta, t) * 2 - 1);
    positions[i * 3] = (data.x[i] - 60) * radial;
    positions[i * 3 + 1] = (t / meta.duration) * meta.towerHeight;
    positions[i * 3 + 2] = (data.y[i] - 40) * radial;
    // Territory -> color (PLAN §9): the band's dominant team brightens, the
    // other dims, so one-sided stretches soak in a single hue.
    const dominance = territoryAt(meta, t);
    const weight =
      1 + TERRITORY_TINT * (data.team[i] === 0 ? dominance : -dominance);
    const color = teamColors[data.team[i]];
    colors[i * 3] = color.r * weight;
    colors[i * 3 + 1] = color.g * weight;
    colors[i * 3 + 2] = color.b * weight;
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
      uHotBand: { value: 0 },
      uHotStrength: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  const setDimAmount = (amount: number) => {
    const clamped = Math.min(1, Math.max(0, amount));
    material.uniforms.uAlpha.value =
      PARTICLE_ALPHA * (1 - clamped * (1 - SCRUB_DIM_FACTOR));
  };
  return {
    points,
    setTime(seconds: number) {
      material.uniforms.uTime.value = seconds;
    },
    setDimmed(dimmed: boolean) {
      setDimAmount(dimmed ? 1 : 0);
    },
    setDimAmount,
    setHot(bandSeconds: number, strength: number) {
      material.uniforms.uHotBand.value = bandSeconds;
      material.uniforms.uHotStrength.value = strength;
    },
    setBurst(extra: number) {
      material.uniforms.uGlowBoost.value = GOAL_GLOW_BRIGHTNESS * (1 + extra);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
