import {
  FPS_DEMOTE_THRESHOLD,
  FPS_WINDOW_MS,
  MAX_PIXEL_RATIO,
  MOBILE_MAX_PIXEL_RATIO,
} from './constants';

export interface QualitySettings {
  useLq: boolean;
  pixelRatio: number;
}

/** Screen-size + DPR heuristic for the starting quality tier. */
export function detectInitialQuality(): QualitySettings {
  const dpr = window.devicePixelRatio || 1;
  const shortSide = Math.min(window.screen.width, window.screen.height);
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  const isMobile = coarsePointer && shortSide <= 820;
  if (isMobile) {
    return { useLq: true, pixelRatio: Math.min(dpr, MOBILE_MAX_PIXEL_RATIO) };
  }
  return { useLq: false, pixelRatio: Math.min(dpr, MAX_PIXEL_RATIO) };
}

/** Demoted tier applied when measured FPS is too low. */
export function demotedQuality(): QualitySettings {
  return {
    useLq: true,
    pixelRatio: Math.min(window.devicePixelRatio || 1, MOBILE_MAX_PIXEL_RATIO),
  };
}

export interface FpsWatcher {
  /** Feed animation-loop timestamps; fires onLowFps at most once. */
  tick(now: number): void;
}

/** Average FPS over the first FPS_WINDOW_MS of rendering. */
export function createFpsWatcher(onLowFps: (fps: number) => void): FpsWatcher {
  let startTime = -1;
  let frames = 0;
  let done = false;
  return {
    tick(now: number) {
      if (done) return;
      if (startTime < 0) {
        startTime = now;
        return;
      }
      frames++;
      const elapsed = now - startTime;
      if (elapsed >= FPS_WINDOW_MS) {
        done = true;
        const fps = (frames * 1000) / elapsed;
        if (fps < FPS_DEMOTE_THRESHOLD) {
          onLowFps(fps);
        }
      }
    },
  };
}
