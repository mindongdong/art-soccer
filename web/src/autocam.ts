import * as THREE from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { BallData, MatchMeta } from './loader';
import type { Playback } from './playback';
import { ballPositionAt } from './balltrack';
import {
  AUTOCAM_DIVE_TAU,
  AUTOCAM_HEIGHT_OFFSET,
  AUTOCAM_MIN_TARGET_Y,
  AUTOCAM_ORBIT_PERIOD,
  AUTOCAM_POS_TAU,
  AUTOCAM_RADIUS,
  DIVE_BACK,
  DIVE_HEIGHT,
  MOMENT_WINDOW_SECONDS,
  TOWER_HEIGHT,
} from './constants';

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export interface AutoCam {
  readonly active: boolean;
  /** Steer the camera along the playhead; call only while `active`. */
  update(matchSeconds: number, realElapsed: number, dtReal: number): void;
  /** Jump straight to the desired pose (debug/seek). */
  snap(matchSeconds: number, realElapsed: number): void;
  /** Hand control back to the user (until enable()). */
  disable(): void;
  enable(): void;
}

/** Cinematic auto camera (PLAN §8): rises with the playhead while slowly
 * orbiting the tower; goal slow-mo blends it down over the tactics board. */
export function createAutoCam(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  meta: MatchMeta,
  ball: BallData,
  playback: Playback,
): AutoCam {
  let active = true;
  const baseAngle = Math.atan2(camera.position.z, camera.position.x);

  const currentPos = camera.position.clone();
  const currentTarget = controls.target.clone();
  const desiredPos = new THREE.Vector3();
  const desiredTarget = new THREE.Vector3();
  const towerPos = new THREE.Vector3();
  const towerTarget = new THREE.Vector3();
  const divePos = new THREE.Vector3();
  const diveTarget = new THREE.Vector3();

  const computeDesired = (matchSeconds: number, realElapsed: number) => {
    const playheadY = (matchSeconds / meta.duration) * TOWER_HEIGHT;
    const angle = baseAngle + (Math.PI * 2 * realElapsed) / AUTOCAM_ORBIT_PERIOD;

    towerTarget.set(0, Math.max(playheadY * 0.9, AUTOCAM_MIN_TARGET_Y), 0);
    towerPos.set(
      Math.cos(angle) * AUTOCAM_RADIUS,
      playheadY + AUTOCAM_HEIGHT_OFFSET,
      Math.sin(angle) * AUTOCAM_RADIUS,
    );

    // Goal dive: settle above/behind the ball, looking at the tactics board.
    const dive = smoothstep(0.25, 0.85, playback.slowmoAt(matchSeconds));
    if (dive > 0) {
      const pos = ballPositionAt(ball, matchSeconds, MOMENT_WINDOW_SECONDS);
      const bx = pos ? pos[0] - 60 : 0;
      const bz = pos ? pos[1] - 40 : 0;
      diveTarget.set(bx, 0, bz);
      divePos.set(
        bx + Math.cos(angle) * DIVE_BACK,
        DIVE_HEIGHT,
        bz + Math.sin(angle) * DIVE_BACK,
      );
      desiredPos.lerpVectors(towerPos, divePos, dive);
      desiredTarget.lerpVectors(towerTarget, diveTarget, dive);
    } else {
      desiredPos.copy(towerPos);
      desiredTarget.copy(towerTarget);
    }
    return dive;
  };

  const apply = () => {
    camera.position.copy(currentPos);
    controls.target.copy(currentTarget);
    camera.lookAt(currentTarget);
  };

  return {
    get active() {
      return active;
    },
    update(matchSeconds: number, realElapsed: number, dtReal: number) {
      const dive = computeDesired(matchSeconds, realElapsed);
      const tau = AUTOCAM_POS_TAU + (AUTOCAM_DIVE_TAU - AUTOCAM_POS_TAU) * dive;
      const blend = 1 - Math.exp(-dtReal / tau);
      currentPos.lerp(desiredPos, blend);
      currentTarget.lerp(desiredTarget, blend);
      apply();
    },
    snap(matchSeconds: number, realElapsed: number) {
      computeDesired(matchSeconds, realElapsed);
      currentPos.copy(desiredPos);
      currentTarget.copy(desiredTarget);
      apply();
    },
    disable() {
      active = false;
    },
    enable() {
      active = true;
      currentPos.copy(camera.position);
      currentTarget.copy(controls.target);
    },
  };
}
