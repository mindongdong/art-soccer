import type { GoalMeta, MatchMeta } from './loader';

export interface UICallbacks {
  /** Pointer is scrubbing: cut the tower away at `seconds`. */
  onScrub(seconds: number): void;
  /** Pointer released: restore the full sculpture / paused playback. */
  onScrubEnd(): void;
  /** Play/pause/replay button pressed. */
  onPlayToggle(): void;
}

export type PlayState = 'playing' | 'paused' | 'done';

function formatClock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

function buildScore(meta: MatchMeta): {
  box: HTMLElement;
  digits: HTMLElement;
  pens: HTMLElement | null;
} {
  const box = document.createElement('div');
  box.className = 'score';
  const [home, away] = meta.teams;
  const pensText = meta.score.match(/\(([^)]+)\)/)?.[1] ?? '';
  const mainScore = meta.score.replace(/\s*\(.*\)/, '');

  const homeEl = document.createElement('span');
  homeEl.className = 'team';
  homeEl.style.color = home.color;
  homeEl.textContent = home.name;

  const digits = document.createElement('span');
  digits.className = 'digits';
  digits.textContent = mainScore;

  const awayEl = document.createElement('span');
  awayEl.className = 'team';
  awayEl.style.color = away.color;
  awayEl.textContent = away.name;

  box.append(homeEl, digits, awayEl);

  let pens: HTMLElement | null = null;
  if (pensText) {
    pens = document.createElement('span');
    pens.className = 'pens';
    pens.textContent = pensText;
    box.appendChild(pens);
  }
  return { box, digits, pens };
}

function buildScrubBar(meta: MatchMeta, callbacks: UICallbacks): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'scrub';

  const track = document.createElement('div');
  track.className = 'scrub-track';
  bar.appendChild(track);

  const fill = document.createElement('div');
  fill.className = 'scrub-fill';
  track.appendChild(fill);

  const tooltip = document.createElement('div');
  tooltip.className = 'scrub-tooltip';
  bar.appendChild(tooltip);

  for (const period of meta.periods.slice(1)) {
    const tick = document.createElement('div');
    tick.className = 'period-tick';
    tick.style.left = `${(period.t0 / meta.duration) * 100}%`;
    track.appendChild(tick);
  }

  for (const goal of meta.goals) {
    const marker = document.createElement('div');
    marker.className = 'goal-marker';
    marker.style.left = `${(goal.t / meta.duration) * 100}%`;
    marker.style.background = meta.teams[goal.team].color;
    const label =
      goal.period === 5
        ? `${goal.scorer} · shoot-out`
        : `${goal.scorer} ${goal.minute}`;
    marker.addEventListener('mouseenter', () => {
      tooltip.textContent = label;
      tooltip.style.left = marker.style.left;
      tooltip.style.opacity = '1';
    });
    marker.addEventListener('mouseleave', () => {
      tooltip.style.opacity = '0';
    });
    track.appendChild(marker);
  }

  const clock = document.createElement('div');
  clock.className = 'scrub-clock';
  bar.appendChild(clock);

  let scrubbing = false;
  const fractionAt = (clientX: number) => {
    const rect = track.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };
  const applyScrub = (clientX: number) => {
    const fraction = fractionAt(clientX);
    const seconds = fraction * meta.duration;
    fill.style.width = `${fraction * 100}%`;
    clock.textContent = formatClock(seconds);
    clock.style.opacity = '1';
    callbacks.onScrub(seconds);
  };

  bar.addEventListener('pointerdown', (e) => {
    scrubbing = true;
    bar.setPointerCapture(e.pointerId);
    applyScrub(e.clientX);
  });
  bar.addEventListener('pointermove', (e) => {
    if (scrubbing) applyScrub(e.clientX);
  });
  const release = () => {
    if (!scrubbing) return;
    scrubbing = false;
    clock.style.opacity = '0';
    callbacks.onScrubEnd();
  };
  bar.addEventListener('pointerup', release);
  bar.addEventListener('pointercancel', release);

  return bar;
}

function buildPlayButton(callbacks: UICallbacks): HTMLButtonElement {
  const button = document.createElement('button');
  button.className = 'play-btn';
  button.setAttribute('aria-label', 'play/pause');
  button.addEventListener('click', () => callbacks.onPlayToggle());
  return button;
}

function buildGoalToast(): HTMLElement {
  const toast = document.createElement('div');
  toast.className = 'goal-toast';
  return toast;
}

function buildAttribution(): HTMLElement {
  const box = document.createElement('a');
  box.className = 'attribution';
  box.href = 'https://github.com/statsbomb/open-data';
  box.target = '_blank';
  box.rel = 'noopener';
  box.innerHTML =
    `<img src="statsbomb-logo.png" alt="StatsBomb" />` +
    `<span>Data © StatsBomb — Open Data</span>`;
  return box;
}

export interface UI {
  /** Remove the overlay entirely (thumbnail shot mode). */
  hide(): void;
  /** Reflect externally-driven time (playback) on the bar. */
  setProgress(seconds: number): void;
  /** Swap the play button glyph. */
  setPlaying(state: PlayState): void;
  /** Live cumulative score during playback; final restores meta.score. */
  setScore(home: number, away: number): void;
  setFinalScore(): void;
  /** Transient scorer overlay during a goal slow-mo. */
  showGoalToast(goal: GoalMeta): void;
}

export function createUI(meta: MatchMeta, callbacks: UICallbacks): UI {
  const root = document.createElement('div');
  root.id = 'ui';
  const back = document.createElement('a');
  back.className = 'back-link';
  back.href = './';
  back.textContent = '◂ gallery';
  root.appendChild(back);
  const score = buildScore(meta);
  root.appendChild(score.box);
  root.appendChild(buildAttribution());
  const bar = buildScrubBar(meta, callbacks);
  root.appendChild(bar);
  const playButton = buildPlayButton(callbacks);
  root.appendChild(playButton);
  const toast = buildGoalToast();
  root.appendChild(toast);
  document.body.appendChild(root);

  const finalDigits = score.digits.textContent ?? '';
  const fill = bar.querySelector<HTMLElement>('.scrub-fill');
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  return {
    hide() {
      root.style.display = 'none';
    },
    setProgress(seconds: number) {
      if (fill) {
        fill.style.width = `${(seconds / meta.duration) * 100}%`;
      }
    },
    setPlaying(state: PlayState) {
      playButton.textContent =
        state === 'playing' ? '❚❚' : state === 'done' ? '↻' : '▶';
    },
    setScore(home: number, away: number) {
      score.digits.textContent = `${home}-${away}`;
      if (score.pens) score.pens.style.opacity = '0';
    },
    setFinalScore() {
      score.digits.textContent = finalDigits;
      if (score.pens) score.pens.style.opacity = '1';
    },
    showGoalToast(goal: GoalMeta) {
      const suffix = goal.period === 5 ? 'shoot-out' : goal.minute;
      toast.textContent = `⚽ ${goal.scorer} ${suffix}`;
      toast.style.color = meta.teams[goal.team].color;
      toast.classList.add('show');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
    },
  };
}
