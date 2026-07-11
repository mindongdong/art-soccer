import { createBallStream } from './ball';
import { GROWTH_DURATION_MS } from './constants';
import { loadBall, loadMeta, loadParticles } from './loader';
import type { MatchMeta, ParticleData } from './loader';
import { createHeatmap } from './heatmap';
import { createMomentView } from './moment';
import { createParticles } from './particles';
import type { ParticleCloud } from './particles';
import { createPeriodSlices, createPitchOutline } from './pitch';
import { demotedQuality, detectInitialQuality, createFpsWatcher } from './quality';
import { createScene } from './scene';
import { createUI } from './ui';

type ViewMode = 'growing' | 'full' | 'scrubbing';

function showError(message: string): void {
  const el = document.getElementById('error');
  if (el) {
    el.textContent = message;
    el.style.display = 'block';
  }
}

function easeInOutCubic(u: number): number {
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

function particleUrl(useLq: boolean): string {
  return useLq ? 'data/particles_lq.bin' : 'data/particles.bin';
}

function checkCount(data: ParticleData, meta: MatchMeta, useLq: boolean): void {
  const expected = useLq ? meta.particle_count.lq : meta.particle_count.hq;
  if (data.count !== expected) {
    throw new Error(`particle count mismatch: bin=${data.count} meta=${expected}`);
  }
}

async function init(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) {
    throw new Error('missing #app container');
  }

  const quality = detectInitialQuality();
  // Debug hook: ?q=lq|hq forces a quality tier.
  const qualityParam = new URLSearchParams(window.location.search).get('q');
  if (qualityParam === 'lq') quality.useLq = true;
  if (qualityParam === 'hq') quality.useLq = false;
  const [meta, particleData, ballData] = await Promise.all([
    loadMeta('data/meta.json'),
    loadParticles(particleUrl(quality.useLq)),
    loadBall('data/ball.bin'),
  ]);
  checkCount(particleData, meta, quality.useLq);

  const { renderer, scene, camera, controls } = createScene(
    container,
    quality.pixelRatio,
  );
  scene.add(createPitchOutline());
  scene.add(createPeriodSlices(meta));
  let cloud: ParticleCloud = createParticles(particleData, ballData, meta);
  scene.add(cloud.points);
  const spine = createBallStream(ballData, meta);
  scene.add(spine.points);
  const heatmap = createHeatmap(particleData, meta);
  scene.add(heatmap.mesh);
  const moment = createMomentView(particleData, ballData, meta);
  scene.add(moment.points);

  let lastTime = 0;
  const setTime = (seconds: number) => {
    lastTime = seconds;
    cloud.setTime(seconds);
    spine.setTime(seconds);
    heatmap.setTime(seconds);
  };

  let mode: ViewMode = 'growing';
  const growthStart = performance.now();

  const ui = createUI(meta, {
    onScrub(seconds) {
      mode = 'scrubbing';
      setTime(seconds);
      moment.showAt(seconds);
      cloud.setDimmed(true);
    },
    onScrubEnd() {
      mode = 'full';
      setTime(meta.duration);
      moment.hide();
      cloud.setDimmed(false);
    },
  });

  // Debug hook: ?t=<seconds> behaves like a held scrub at that time.
  const timeParam = new URLSearchParams(window.location.search).get('t');
  if (timeParam !== null && Number.isFinite(Number(timeParam))) {
    mode = 'full';
    setTime(Number(timeParam));
    moment.showAt(Number(timeParam));
    cloud.setDimmed(true);
  }

  setTime(mode === 'growing' ? 0 : lastTime);

  // Auto-demotion: if the first seconds render below threshold, swap to the
  // low-quality particle set and cap the pixel ratio (PLAN Phase 6).
  const demote = async (fps: number) => {
    if (quality.useLq) return;
    console.warn(`low fps (${fps.toFixed(1)}), demoting to LQ`);
    const lower = demotedQuality();
    renderer.setPixelRatio(lower.pixelRatio);
    try {
      const lqData = await loadParticles(particleUrl(true));
      checkCount(lqData, meta, true);
      const lqCloud = createParticles(lqData, ballData, meta);
      scene.remove(cloud.points);
      cloud.dispose();
      cloud = lqCloud;
      cloud.setTime(lastTime);
      cloud.setDimmed(mode === 'scrubbing');
      scene.add(cloud.points);
      quality.useLq = true;
    } catch (err) {
      console.error('LQ demotion failed, keeping HQ:', err);
    }
  };
  const fpsWatcher = createFpsWatcher((fps) => void demote(fps));

  renderer.setAnimationLoop((now: number) => {
    fpsWatcher.tick(now);
    if (mode === 'growing') {
      const u = Math.min(1, (now - growthStart) / GROWTH_DURATION_MS);
      const seconds = easeInOutCubic(u) * meta.duration;
      setTime(seconds);
      ui.setProgress(seconds);
      if (u >= 1) {
        mode = 'full';
      }
    }
    controls.update();
    renderer.render(scene, camera);
  });
}

init().catch((err: unknown) => {
  console.error(err);
  showError(err instanceof Error ? err.message : String(err));
});
