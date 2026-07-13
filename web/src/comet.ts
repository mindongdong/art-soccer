import * as THREE from 'three';
import type { BallData, MatchMeta } from './loader';
import { ballPositionAt } from './balltrack';
import { toWorld } from './scene';
import {
  COMET_COLOR,
  COMET_HEAD_SIZE,
  COMET_MAX_PX,
  COMET_TRAIL_REAL_SECONDS,
  COMET_TRAIL_SAMPLES,
  MOMENT_WINDOW_SECONDS,
} from './constants';

const VERTEX_SHADER = /* glsl */ `
  attribute float aAge;
  uniform float uSize;
  varying float vAge;

  void main() {
    vAge = aAge;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = min(
      uSize * (1.0 - 0.82 * aAge) * (300.0 / max(-mvPosition.z, 1.0)),
      ${COMET_MAX_PX.toFixed(1)});
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  varying float vAge;

  void main() {
    float dist = length(gl_PointCoord - 0.5);
    if (dist > 0.5) discard;
    float falloff = smoothstep(0.5, 0.0, dist);
    float fade = (1.0 - vAge) * (1.0 - vAge);
    gl_FragColor = vec4(uColor * (1.0 + 0.8 * fade), falloff * fade);
  }
`;

interface TrailSample {
  x: number;
  y: number;
  z: number;
  realTime: number;
}

export interface Comet {
  points: THREE.Points;
  /** Record + render the writing head at the current playback position. */
  update(matchSeconds: number, realElapsed: number): void;
  /** Drop the trail (call on seek so it doesn't streak across the tower). */
  reset(): void;
  hide(): void;
}

/** The writing head: a bright comet at the ball's current tower position,
 * trailing its last ~COMET_TRAIL_REAL_SECONDS of real-time travel. */
export function createComet(ball: BallData, meta: MatchMeta): Comet {
  const positions = new Float32Array(COMET_TRAIL_SAMPLES * 3);
  const ages = new Float32Array(COMET_TRAIL_SAMPLES);

  const geometry = new THREE.BufferGeometry();
  const positionAttr = new THREE.BufferAttribute(positions, 3);
  const ageAttr = new THREE.BufferAttribute(ages, 1);
  geometry.setAttribute('position', positionAttr);
  geometry.setAttribute('aAge', ageAttr);
  geometry.setDrawRange(0, 0);

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uSize: { value: COMET_HEAD_SIZE },
      uColor: { value: new THREE.Color(COMET_COLOR) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.visible = false;
  points.renderOrder = 5;

  let trail: TrailSample[] = [];
  const world = new THREE.Vector3();

  return {
    points,
    update(matchSeconds: number, realElapsed: number) {
      const pos = ballPositionAt(ball, matchSeconds, MOMENT_WINDOW_SECONDS);
      if (pos) {
        toWorld(pos[0], pos[1], matchSeconds, meta, world);
        trail.push({ x: world.x, y: world.y, z: world.z, realTime: realElapsed });
      }
      trail = trail.filter(
        (s) => realElapsed - s.realTime <= COMET_TRAIL_REAL_SECONDS,
      );
      if (trail.length > COMET_TRAIL_SAMPLES) {
        trail = trail.slice(trail.length - COMET_TRAIL_SAMPLES);
      }
      for (let i = 0; i < trail.length; i++) {
        const s = trail[i];
        positions[i * 3] = s.x;
        positions[i * 3 + 1] = s.y;
        positions[i * 3 + 2] = s.z;
        ages[i] = Math.min(
          1,
          (realElapsed - s.realTime) / COMET_TRAIL_REAL_SECONDS,
        );
      }
      geometry.setDrawRange(0, trail.length);
      positionAttr.needsUpdate = true;
      ageAttr.needsUpdate = true;
      points.visible = trail.length > 0;
    },
    reset() {
      trail = [];
      geometry.setDrawRange(0, 0);
      points.visible = false;
    },
    hide() {
      trail = [];
      points.visible = false;
    },
  };
}
