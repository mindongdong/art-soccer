import * as THREE from 'three';
import type { MatchMeta, ParticleData } from './loader';
import {
  HEATMAP_GAMMA,
  HEATMAP_INTENSITY,
  HEATMAP_MIN_DELTA_SECONDS,
  PITCH_X,
  PITCH_Y,
} from './constants';

const GRID_W = 120;
const GRID_H = 80;
/** 3x3 splat kernel (binomial), normalized. */
const KERNEL = [1, 2, 1, 2, 4, 2, 1, 2, 1].map((w) => w / 16);

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uColor0;
  uniform vec3 uColor1;
  uniform float uIntensity;
  uniform float uGamma;
  varying vec2 vUv;

  void main() {
    vec2 density = texture2D(uMap, vUv).rg;
    float e0 = pow(density.r, uGamma);
    float e1 = pow(density.g, uGamma);
    vec3 color = uColor0 * e0 + uColor1 * e1;
    gl_FragColor = vec4(color, uIntensity * max(e0, e1));
  }
`;

/** Rightmost index with t <= limit (data sorted ascending). */
function countUpTo(t: Float32Array, limit: number): number {
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= limit) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface Heatmap {
  mesh: THREE.Mesh;
  /** Accumulate occupancy up to `seconds` (scrub-linked). */
  setTime(seconds: number): void;
}

/** Team-colored occupancy heatmap on the pitch floor. */
export function createHeatmap(data: ParticleData, meta: MatchMeta): Heatmap {
  const grid0 = new Float32Array(GRID_W * GRID_H);
  const grid1 = new Float32Array(GRID_W * GRID_H);
  const texData = new Uint8Array(GRID_W * GRID_H * 4);
  const texture = new THREE.DataTexture(texData, GRID_W, GRID_H);
  texture.format = THREE.RGBAFormat;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;

  const bin = (count: number) => {
    grid0.fill(0);
    grid1.fill(0);
    for (let i = 0; i < count; i++) {
      const cx = Math.min(GRID_W - 1, Math.max(0, Math.floor(data.x[i])));
      const cy = Math.min(GRID_H - 1, Math.max(0, Math.floor(data.y[i])));
      const grid = data.team[i] === 0 ? grid0 : grid1;
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++, k++) {
          const gx = cx + dx;
          const gy = cy + dy;
          if (gx < 0 || gx >= GRID_W || gy < 0 || gy >= GRID_H) continue;
          grid[gy * GRID_W + gx] += KERNEL[k];
        }
      }
    }
  };

  // Normalize against the full-match peak so scrubbing keeps a stable scale.
  bin(data.count);
  let peak = 0;
  for (let i = 0; i < grid0.length; i++) {
    peak = Math.max(peak, grid0[i], grid1[i]);
  }
  const scale = peak > 0 ? 255 / peak : 0;

  const writeTexture = () => {
    for (let y = 0; y < GRID_H; y++) {
      // Plane UV v runs opposite to pitch y after the -90° X rotation.
      const row = (GRID_H - 1 - y) * GRID_W;
      for (let x = 0; x < GRID_W; x++) {
        const src = y * GRID_W + x;
        const dst = (row + x) * 4;
        texData[dst] = Math.min(255, grid0[src] * scale);
        texData[dst + 1] = Math.min(255, grid1[src] * scale);
        texData[dst + 2] = 0;
        texData[dst + 3] = 255;
      }
    }
    texture.needsUpdate = true;
  };
  writeTexture();

  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uMap: { value: texture },
      uColor0: { value: new THREE.Color(meta.teams[0].color) },
      uColor1: { value: new THREE.Color(meta.teams[1].color) },
      uIntensity: { value: HEATMAP_INTENSITY },
      uGamma: { value: HEATMAP_GAMMA },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const geometry = new THREE.PlaneGeometry(PITCH_X, PITCH_Y);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.05;

  let lastSeconds = meta.duration;
  return {
    mesh,
    setTime(seconds: number) {
      const clamped = Math.min(seconds, meta.duration);
      if (
        Math.abs(clamped - lastSeconds) < HEATMAP_MIN_DELTA_SECONDS &&
        clamped !== meta.duration &&
        clamped !== 0
      ) {
        return;
      }
      lastSeconds = clamped;
      bin(countUpTo(data.t, clamped));
      writeTexture();
    },
  };
}
