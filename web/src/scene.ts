import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { MatchMeta } from './loader';
import {
  BACKGROUND_COLOR,
  CAMERA_FAR,
  CAMERA_FOV,
  CAMERA_NEAR,
  CAMERA_POSITION_XZ,
  CAMERA_POSITION_Y_FRACTION,
  CAMERA_TARGET_Y_FRACTION,
  MAX_PIXEL_RATIO,
} from './constants';

export interface SceneContext {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
}

/** Renderer + camera + controls + resize wiring. No scene content here. */
export function createScene(
  container: HTMLElement,
  towerHeight: number,
  pixelRatio: number = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO),
): SceneContext {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.setClearColor(BACKGROUND_COLOR, 1);
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(
    CAMERA_FOV,
    container.clientWidth / container.clientHeight,
    CAMERA_NEAR,
    CAMERA_FAR,
  );
  camera.position.set(
    CAMERA_POSITION_XZ,
    towerHeight * CAMERA_POSITION_Y_FRACTION,
    CAMERA_POSITION_XZ,
  );

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, towerHeight * CAMERA_TARGET_Y_FRACTION, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 30;
  controls.maxDistance = 800;
  controls.update();

  window.addEventListener('resize', () => {
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
  });

  return { renderer, scene, camera, controls };
}

/** Map data coords (pitch x/y, time t) to world space, tower centered on origin. */
export function toWorld(
  x: number,
  y: number,
  t: number,
  meta: MatchMeta,
  out: THREE.Vector3,
): THREE.Vector3 {
  out.set(x - 60, (t / meta.duration) * meta.towerHeight, y - 40);
  return out;
}
