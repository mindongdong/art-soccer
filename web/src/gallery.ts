import type { MatchIndexEntry } from './loader';

/** Landing gallery (PLAN §9): one thumbnail card per match sculpture.
 * Pure DOM — the 3D scene is only created after a match is picked. */
export function renderGallery(entries: MatchIndexEntry[]): void {
  document.title = 'Time Tower — World Cup 2022';
  const root = document.createElement('div');
  root.id = 'gallery';

  const heading = document.createElement('header');
  heading.className = 'gallery-head';
  heading.innerHTML =
    `<h1>Time Tower</h1>` +
    `<p>Every match is a sculpture — time rises, goals leave rings.</p>`;
  root.appendChild(heading);

  const grid = document.createElement('div');
  grid.className = 'gallery-grid';
  for (const entry of entries) {
    grid.appendChild(buildCard(entry));
  }
  root.appendChild(grid);

  const foot = document.createElement('a');
  foot.className = 'gallery-foot';
  foot.href = 'https://github.com/statsbomb/open-data';
  foot.target = '_blank';
  foot.rel = 'noopener';
  foot.innerHTML =
    `<img src="statsbomb-logo.png" alt="StatsBomb" />` +
    `<span>Data © StatsBomb — Open Data</span>`;
  root.appendChild(foot);

  document.body.appendChild(root);
}

function buildCard(entry: MatchIndexEntry): HTMLElement {
  const card = document.createElement('a');
  card.className = 'gallery-card';
  card.href = `?m=${entry.match_id}`;

  const thumb = document.createElement('div');
  thumb.className = 'card-thumb';
  const img = document.createElement('img');
  img.src = `thumbs/${entry.match_id}.png`;
  img.alt = `${entry.teams[0].name} ${entry.score} ${entry.teams[1].name}`;
  img.loading = 'lazy';
  img.addEventListener('error', () => {
    img.style.display = 'none';
  });
  thumb.appendChild(img);
  card.appendChild(thumb);

  const label = document.createElement('div');
  label.className = 'card-label';
  const [home, away] = entry.teams;
  label.innerHTML =
    `<div class="card-teams">` +
    `<span style="color:${home.color}">${home.name}</span>` +
    `<span class="card-score">${entry.score}</span>` +
    `<span style="color:${away.color}">${away.name}</span>` +
    `</div>` +
    `<div class="card-stage">${entry.stage} · ${entry.date}</div>`;
  card.appendChild(label);
  return card;
}
