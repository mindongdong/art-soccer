import * as THREE from 'three';
import type { BallData, MatchMeta } from './loader';
import {
  BALL_ALPHA,
  BALL_COLOR,
  BALL_GOAL_DENSITY_BOOST,
  BALL_GOAL_DENSITY_WINDOW,
  BALL_SAMPLES_PER_UNIT,
  BALL_SIZE,
  CUTAWAY_FADE_SECONDS,
  TOWER_HEIGHT,
} from './constants';

const BALL_TYPE_GOAL = 4;

const VERTEX_SHADER = /* glsl */ `
  attribute float aT;
  attribute float aBoost;
  uniform float uSize;
  uniform float uTime;
  uniform float uCutFade;
  varying float vFade;
  varying float vBoost;

  void main() {
    vFade = 1.0 - smoothstep(uTime, uTime + uCutFade, aT);
    vBoost = aBoost;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = min(
      uSize * (1.0 + 0.25 * aBoost) * (300.0 / -mvPosition.z), 11.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  varying float vFade;
  varying float vBoost;

  void main() {
    if (vFade <= 0.001) discard;
    float dist = length(gl_PointCoord - 0.5);
    if (dist > 0.5) discard;
    float falloff = smoothstep(0.5, 0.0, dist);
    gl_FragColor = vec4(uColor * (1.0 + 0.35 * vBoost), falloff * uAlpha * vFade);
  }
`;

interface ControlPoint {
  position: THREE.Vector3;
  t: number;
}

function controlPointsByPeriod(ball: BallData, meta: MatchMeta): ControlPoint[][] {
  const groups: ControlPoint[][] = meta.periods.map(() => []);
  for (let i = 0; i < ball.count; i++) {
    const index = meta.periods.findIndex(
      (p) => ball.t[i] >= p.t0 && ball.t[i] <= p.t1 + 1e-3,
    );
    if (index < 0) continue;
    groups[index].push({
      position: new THREE.Vector3(
        ball.x[i] - 60,
        (ball.t[i] / meta.duration) * TOWER_HEIGHT,
        ball.y[i] - 40,
      ),
      t: ball.t[i],
    });
  }
  return groups.filter((g) => g.length >= 2);
}

/** 1 + boost when `t` sits shortly BEFORE any goal (build-up emphasis). */
function goalDensity(t: number, goalTimes: number[]): number {
  let best = 0;
  for (const goalT of goalTimes) {
    const dt = goalT - t;
    if (dt < 0 || dt > BALL_GOAL_DENSITY_WINDOW) continue;
    const closeness = 1 - dt / BALL_GOAL_DENSITY_WINDOW;
    if (closeness > best) best = closeness;
  }
  return 1 + BALL_GOAL_DENSITY_BOOST * best;
}

export interface BallStream {
  points: THREE.Points;
  setTime(seconds: number): void;
}

/**
 * The ball-trajectory spine: Catmull-Rom through event points, one curve per
 * period (no interpolation across half-time jumps), resampled into particles.
 * Sampling density scales with segment length and rises before goals.
 */
export function createBallStream(ball: BallData, meta: MatchMeta): BallStream {
  // Density boost only for regulation/ET goals: in the shootout every event
  // is "right before a goal", which would over-brighten the apex.
  const shootoutStart =
    meta.periods.find((p) => p.period === 5)?.t0 ?? meta.duration + 1;
  const goalTimes: number[] = [];
  for (let i = 0; i < ball.count; i++) {
    if (ball.type[i] === BALL_TYPE_GOAL && ball.t[i] < shootoutStart) {
      goalTimes.push(ball.t[i]);
    }
  }

  const positions: number[] = [];
  const times: number[] = [];
  const boosts: number[] = [];
  const sample = new THREE.Vector3();

  for (const group of controlPointsByPeriod(ball, meta)) {
    const curve = new THREE.CatmullRomCurve3(
      group.map((c) => c.position),
      false,
      'centripetal',
    );
    const segments = group.length - 1;
    for (let s = 0; s < segments; s++) {
      const from = group[s];
      const to = group[s + 1];
      const length = from.position.distanceTo(to.position);
      const density = goalDensity(from.t, goalTimes);
      const count = Math.max(1, Math.round(length * BALL_SAMPLES_PER_UNIT * density));
      for (let j = 0; j < count; j++) {
        const local = j / count;
        curve.getPoint((s + local) / segments, sample);
        positions.push(sample.x, sample.y, sample.z);
        times.push(from.t + (to.t - from.t) * local);
        boosts.push(density - 1);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(positions, 3),
  );
  geometry.setAttribute('aT', new THREE.Float32BufferAttribute(times, 1));
  geometry.setAttribute('aBoost', new THREE.Float32BufferAttribute(boosts, 1));

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uSize: { value: BALL_SIZE },
      uAlpha: { value: BALL_ALPHA },
      uColor: { value: new THREE.Color(BALL_COLOR) },
      uTime: { value: meta.duration },
      uCutFade: { value: CUTAWAY_FADE_SECONDS },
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
  };
}
