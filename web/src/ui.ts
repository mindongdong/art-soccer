import type { MatchMeta } from './loader';

export interface UICallbacks {
  /** Pointer is scrubbing: cut the tower away at `seconds`. */
  onScrub(seconds: number): void;
  /** Pointer released: restore the full sculpture. */
  onScrubEnd(): void;
}

function formatClock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

function buildScore(meta: MatchMeta): HTMLElement {
  const box = document.createElement('div');
  box.className = 'score';
  const [home, away] = meta.teams;
  const pens = meta.score.match(/\(([^)]+)\)/)?.[1] ?? '';
  const mainScore = meta.score.replace(/\s*\(.*\)/, '');
  box.innerHTML =
    `<span class="team" style="color:${home.color}">${home.name}</span>` +
    `<span class="digits">${mainScore}</span>` +
    `<span class="team" style="color:${away.color}">${away.name}</span>` +
    (pens ? `<span class="pens">${pens}</span>` : '');
  return box;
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
    fill.style.width = '100%';
    clock.style.opacity = '0';
    callbacks.onScrubEnd();
  };
  bar.addEventListener('pointerup', release);
  bar.addEventListener('pointercancel', release);

  return bar;
}

export interface UI {
  /** Reflect externally-driven time (growth animation) on the bar. */
  setProgress(seconds: number): void;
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

export function createUI(meta: MatchMeta, callbacks: UICallbacks): UI {
  const root = document.createElement('div');
  root.id = 'ui';
  root.appendChild(buildScore(meta));
  root.appendChild(buildAttribution());
  const bar = buildScrubBar(meta, callbacks);
  root.appendChild(bar);
  document.body.appendChild(root);

  const fill = bar.querySelector<HTMLElement>('.scrub-fill');
  return {
    setProgress(seconds: number) {
      if (fill) {
        fill.style.width = `${(seconds / meta.duration) * 100}%`;
      }
    },
  };
}
