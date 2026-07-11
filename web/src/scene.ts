import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  BACKGROUND_COLOR,
  CAMERA_FAR,
  CAMERA_FOV,
  CAMERA_NEAR,
  CAMERA_POSITION,
  CAMERA_TARGET,
  MAX_PIXEL_RATIO,
  TOWER_HEIGHT,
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
  camera.position.set(...CAMERA_POSITION);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...CAMERA_TARGET);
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
  duration: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  out.set(x - 60, (t / duration) * TOWER_HEIGHT, y - 40);
  return out;
}
