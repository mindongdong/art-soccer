import { createBallStream } from './ball';
import { createAutoCam } from './autocam';
import { createComet } from './comet';
import {
  HOT_REAL_SECONDS,
  PLAYBACK_DIVE_DIM,
  SHOT_CAMERA_XZ,
  SHOT_CAMERA_Y,
  SHOT_TARGET_Y,
} from './constants';
import { EFFECTS_OFF, burstAt, createGoalEffects } from './effects';
import { renderGallery } from './gallery';
import { loadBall, loadMatches, loadMeta, loadParticles } from './loader';
import type { GoalMeta, MatchMeta, ParticleData } from './loader';
import { createHeatmap } from './heatmap';
import { createMomentView } from './moment';
import { createParticles } from './particles';
import type { ParticleCloud } from './particles';
import { createPeriodSlices, createPitchOutline } from './pitch';
import { createPlayback } from './playback';
import { demotedQuality, detectInitialQuality, createFpsWatcher } from './quality';
import { createScene } from './scene';
import { createUI } from './ui';

/** playing/paused: the ~2min time-warped replay (PLAN §8).
 * scrubbing: pointer held on the bar. full: the completed static sculpture. */
type ViewMode = 'playing' | 'paused' | 'scrubbing' | 'full';

/** Real-time interval between heatmap rebins during playback. */
const HEATMAP_THROTTLE_REAL = 0.15;

function showError(message: string): void {
  const el = document.getElementById('error');
  if (el) {
    el.textContent = message;
    el.style.display = 'block';
  }
}

function particleUrl(dataDir: string, useLq: boolean): string {
  return dataDir + (useLq ? 'particles_lq.bin' : 'particles.bin');
}

function checkCount(data: ParticleData, meta: MatchMeta, useLq: boolean): void {
  const expected = useLq ? meta.particle_count.lq : meta.particle_count.hq;
  if (data.count !== expected) {
    throw new Error(`particle count mismatch: bin=${data.count} meta=${expected}`);
  }
}

interface ScoreState {
  home: number;
  away: number;
  count: number;
  latest: GoalMeta | null;
}

/** Cumulative score at match time `t`; digits exclude shoot-out goals. */
function scoreUpTo(meta: MatchMeta, t: number): ScoreState {
  const state: ScoreState = { home: 0, away: 0, count: 0, latest: null };
  for (const goal of meta.goals) {
    if (goal.t > t) continue;
    state.count++;
    state.latest = goal;
    if (goal.period < 5) {
      if (goal.team === 0) state.home++;
      else state.away++;
    }
  }
  return state;
}

async function init(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) {
    throw new Error('missing #app container');
  }

  const params = new URLSearchParams(window.location.search);
  const matches = await loadMatches('data/matches.json');

  // Routing (PLAN §9): no ?m -> the gallery landing (pure DOM, no WebGL).
  const matchParam = params.get('m');
  if (matchParam === null) {
    renderGallery(matches);
    return;
  }
  const entry = matches.find((e) => String(e.match_id) === matchParam);
  if (!entry) {
    throw new Error(`unknown match id: ${matchParam}`);
  }
  const dataDir = `data/${entry.match_id}/`;

  const quality = detectInitialQuality();
  // Debug hook: ?q=lq|hq forces a quality tier.
  const qualityParam = params.get('q');
  if (qualityParam === 'lq') quality.useLq = true;
  if (qualityParam === 'hq') quality.useLq = false;
  const [meta, particleData, ballData] = await Promise.all([
    loadMeta(dataDir + 'meta.json'),
    loadParticles(particleUrl(dataDir, quality.useLq)),
    loadBall(dataDir + 'ball.bin'),
  ]);
  checkCount(particleData, meta, quality.useLq);
  document.title =
    `Time Tower — ${meta.teams[0].name} ${meta.score} ${meta.teams[1].name}`;

  const { renderer, scene, camera, controls } = createScene(
    container,
    meta.towerHeight,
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
  const comet = createComet(ballData, meta);
  scene.add(comet.points);
  const playback = createPlayback(meta, ballData);
  const effects = createGoalEffects(ballData, meta, playback);
  scene.add(effects.group);
  const autocam = createAutoCam(camera, controls, meta, ballData, playback);

  // Cloud state survives the LQ demotion swap.
  const cloudState = {
    time: 0,
    dim: 0,
    hotBand: 0,
    hotStrength: 0,
    burst: 0,
  };
  const applyCloudState = () => {
    cloud.setTime(cloudState.time);
    cloud.setDimAmount(cloudState.dim);
    cloud.setHot(cloudState.hotBand, cloudState.hotStrength);
    cloud.setBurst(cloudState.burst);
  };
  const setTime = (seconds: number) => {
    cloudState.time = seconds;
    cloud.setTime(seconds);
    spine.setTime(seconds);
    effects.setHaloTime(seconds);
  };
  const setDim = (amount: number) => {
    cloudState.dim = amount;
    cloud.setDimAmount(amount);
  };
  const setHot = (band: number, strength: number) => {
    cloudState.hotBand = band;
    cloudState.hotStrength = strength;
    cloud.setHot(band, strength);
  };
  const setBurst = (extra: number) => {
    cloudState.burst = extra;
    cloud.setBurst(extra);
  };

  let mode: ViewMode = 'playing';
  let realElapsed = 0;
  let scrubTime = 0;
  let scrubFromFull = false;
  let lastGoalCount = 0;
  let lastHeatmapReal = -Infinity;

  const ui = createUI(meta, {
    onScrub(seconds) {
      if (mode !== 'scrubbing') {
        scrubFromFull = mode === 'full';
        mode = 'scrubbing';
        autocam.disable();
        comet.reset();
        ui.setPlaying('paused');
      }
      scrubTime = seconds;
      realElapsed = playback.realAt(seconds);
      lastGoalCount = scoreUpTo(meta, seconds).count;
      setTime(seconds);
      heatmap.setTime(seconds);
      setDim(1);
      setHot(playback.speedAt(seconds) * HOT_REAL_SECONDS, 1);
      setBurst(0);
      effects.setMatchTime(seconds);
      effects.setRealTime(EFFECTS_OFF);
      const score = scoreUpTo(meta, seconds);
      ui.setScore(score.home, score.away);
    },
    onScrubEnd() {
      if (scrubFromFull) {
        restoreFull();
      } else {
        mode = 'paused';
        ui.setPlaying('paused');
      }
    },
    onPlayToggle() {
      if (mode === 'playing') {
        mode = 'paused';
        ui.setPlaying('paused');
      } else if (mode === 'paused' || mode === 'scrubbing') {
        mode = 'playing';
        lastGoalCount = scoreUpTo(meta, playback.matchAt(realElapsed)).count;
        comet.reset();
        ui.setPlaying('playing');
      } else {
        // Replay from the top: the auto camera takes over again (PLAN §8).
        realElapsed = 0;
        lastGoalCount = 0;
        comet.reset();
        moment.hide();
        autocam.enable();
        mode = 'playing';
        ui.setPlaying('playing');
        ui.setScore(0, 0);
      }
    },
  });

  /** The completed sculpture at rest. */
  const restoreFull = () => {
    mode = 'full';
    setTime(meta.duration);
    heatmap.setTime(meta.duration);
    setDim(0);
    setHot(0, 0);
    setBurst(0);
    moment.hide();
    comet.hide();
    effects.setMatchTime(EFFECTS_OFF);
    effects.setRealTime(EFFECTS_OFF);
    autocam.disable();
    ui.setProgress(meta.duration);
    ui.setPlaying('done');
    ui.setFinalScore();
  };

  const applyPlaybackFrame = (t: number, dt: number) => {
    setTime(t);
    if (realElapsed - lastHeatmapReal > HEATMAP_THROTTLE_REAL) {
      lastHeatmapReal = realElapsed;
      heatmap.setTime(t);
    }
    setHot(playback.speedAt(t) * HOT_REAL_SECONDS, 1);
    setBurst(burstAt(meta, t));
    const dive = playback.slowmoAt(t);
    setDim(PLAYBACK_DIVE_DIM * dive);
    moment.update(t, dt);
    comet.update(t, realElapsed);
    effects.setMatchTime(t);
    effects.setRealTime(realElapsed);
    ui.setProgress(t);
    const score = scoreUpTo(meta, t);
    if (score.count !== lastGoalCount) {
      lastGoalCount = score.count;
      ui.setScore(score.home, score.away);
      if (score.latest) ui.showGoalToast(score.latest);
    }
    if (autocam.active) autocam.update(t, realElapsed, dt);
  };

  // Debug hooks: ?t=<match s> = held scrub on the finished sculpture;
  // ?pt=<real s> = playback paused mid-flight (auto camera pose included).
  // ?shot=1 = thumbnail mode: finished sculpture, fixed pose, no UI (PLAN §9).
  const timeParam = params.get('t');
  const playbackParam = params.get('pt');
  if (params.get('shot') !== null) {
    restoreFull();
    camera.position.set(SHOT_CAMERA_XZ, SHOT_CAMERA_Y, SHOT_CAMERA_XZ);
    controls.target.set(0, SHOT_TARGET_Y, 0);
    controls.update();
    ui.hide();
  } else if (timeParam !== null && Number.isFinite(Number(timeParam))) {
    restoreFull();
    const seconds = Number(timeParam);
    scrubFromFull = true;
    mode = 'full';
    setTime(seconds);
    heatmap.setTime(seconds);
    setDim(1);
    moment.showAt(seconds);
    effects.setMatchTime(seconds);
    ui.setProgress(seconds);
  } else if (playbackParam !== null) {
    // ?pt=<real s> or ?pt=g<n> (playback time of the n-th goal, 1-based).
    const goalToken = /^g(\d+)$/.exec(playbackParam);
    const goal = goalToken ? meta.goals[Number(goalToken[1]) - 1] : undefined;
    const requested = goal ? playback.realAt(goal.t) : Number(playbackParam);
    if (!Number.isFinite(requested)) {
      throw new Error(`invalid pt parameter: ${playbackParam}`);
    }
    realElapsed = Math.min(requested, playback.realDuration);
    const t = playback.matchAt(realElapsed);
    mode = 'paused';
    lastGoalCount = scoreUpTo(meta, t).count;
    const score = scoreUpTo(meta, t);
    ui.setScore(score.home, score.away);
    ui.setPlaying('paused');
    applyPlaybackFrame(t, 10);
    moment.showAt(t);
    autocam.snap(t, realElapsed);
  } else {
    ui.setPlaying('playing');
    ui.setScore(0, 0);
    setTime(0);
    heatmap.setTime(0);
  }

  // User grabs the scene during playback -> the auto camera lets go.
  controls.addEventListener('start', () => {
    if (autocam.active) autocam.disable();
  });

  // Auto-demotion: if the first seconds render below threshold, swap to the
  // low-quality particle set and cap the pixel ratio (PLAN Phase 6).
  const demote = async (fps: number) => {
    if (quality.useLq) return;
    console.warn(`low fps (${fps.toFixed(1)}), demoting to LQ`);
    const lower = demotedQuality();
    renderer.setPixelRatio(lower.pixelRatio);
    try {
      const lqData = await loadParticles(particleUrl(dataDir, true));
      checkCount(lqData, meta, true);
      const lqCloud = createParticles(lqData, ballData, meta);
      scene.remove(cloud.points);
      cloud.dispose();
      cloud = lqCloud;
      applyCloudState();
      scene.add(cloud.points);
      quality.useLq = true;
    } catch (err) {
      console.error('LQ demotion failed, keeping HQ:', err);
    }
  };
  const fpsWatcher = createFpsWatcher((fps) => void demote(fps));

  let prevNow: number | null = null;
  renderer.setAnimationLoop((now: number) => {
    const dt =
      prevNow === null ? 0 : Math.min(Math.max((now - prevNow) / 1000, 0), 0.1);
    prevNow = now;
    fpsWatcher.tick(now);

    if (mode === 'playing') {
      realElapsed = Math.min(realElapsed + dt, playback.realDuration);
      applyPlaybackFrame(playback.matchAt(realElapsed), dt);
      if (realElapsed >= playback.realDuration) {
        restoreFull();
      }
    } else if (mode === 'paused') {
      const t = playback.matchAt(realElapsed);
      moment.update(t, dt);
      if (autocam.active) autocam.update(t, realElapsed, dt);
    } else if (mode === 'scrubbing') {
      moment.update(scrubTime, dt);
    }

    if (!autocam.active || mode === 'full' || mode === 'scrubbing') {
      controls.update();
    }
    renderer.render(scene, camera);
  });
}

init().catch((err: unknown) => {
  console.error(err);
  showError(err instanceof Error ? err.message : String(err));
});
