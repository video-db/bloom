import { thumbnail } from '../shared/thumbnail.js';
// Recordings: everything you have recorded, as tiles grouped by date, with a filter and a
// sort.
import { esc, keys, trayPlace } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import {
  meta,
  status,
  newestFirst,
  period,
  isDiscarded,
  daysLeft,
} from './format.js';

const FILTERS = [
  ['all', 'All', () => true],
  [
    'processing',
    'Processing',
    (r) => r.status !== 'ready' && r.status !== 'error',
  ],
  ['attention', 'Needs attention', (r) => r.status === 'error'],
  // Its own list: what was discarded, which the others never show.
  ['discarded', 'Discarded', () => true],
];
const ORDERS = [
  // The two orders by date are shown in groups: Today, Yesterday, and so on.
  ['newest', 'Newest', newestFirst, true],
  ['oldest', 'Oldest', (a, b) => newestFirst(b, a), true],
  ['name', 'A–Z', (a, b) => a.title.localeCompare(b.title)],
  ['longest', 'Longest', (a, b) => b.duration - a.duration],
];
const pick = (list, key) => list.find(([id]) => id === key) || list[0];

const tile = (r) =>
  /* HTML */ `<button
    class="tile"
    data-record="${esc(r.id)}"
    title="${esc(r.title)}"
  >
    ${thumbnail(r)}<b>${esc(r.title)}</b
    ><small>${esc([meta(r), status(r)].filter(Boolean).join(' · '))}</small>
  </button>`;

// A discarded recording: not opened from here, only restored.
const discardedTile = (r) =>
  /* HTML */ `<div class="tile discarded" title="${esc(r.title)}">
    ${thumbnail(r)}<b>${esc(r.title)}</b
    ><small>${esc([meta(r), daysLeft(r)].filter(Boolean).join(' · '))}</small
    ><button
      class="btn sm"
      data-command="restoreDiscarded"
      data-id="${esc(r.id)}"
    >
      Restore
    </button>
  </div>`;

// The tiles, under a heading for each stretch of time when they are in date order.
export function tiles(shown, byDate, make = tile) {
  if (!byDate) return `<div class="tiles">${shown.map(make).join('')}</div>`;
  // Videos with no date (another collection's) are one plain grid, with no heading.
  if (!shown.some((r) => r.createdAt))
    return `<div class="tiles">${shown.map(make).join('')}</div>`;
  const groups = [];
  for (const r of shown) {
    const name = period(r.createdAt);
    if (groups.at(-1)?.name === name) groups.at(-1).list.push(r);
    else groups.push({ name, list: [r] });
  }
  return groups
    .map(
      ({ name, list }) =>
        /* HTML */ `<section class="tile-group" aria-label="${esc(name)}">
          <h2 class="label">${esc(name)}</h2>
          <div class="tiles">${list.map(make).join('')}</div>
        </section>`,
    )
    .join('');
}

// What to show and in what order, behind one icon. A dot on it says a filter is on.
// Another collection's videos are never discarded, so it has no Discarded.
function options(filter, order, browsing) {
  const choice =
    (kind, current) =>
    ([id, label]) =>
      /* HTML */ `<button
        role="menuitemradio"
        aria-checked="${id === current}"
        data-browse="${kind}"
        data-value="${id}"
      >
        <span class="menu-tick">${id === current ? icon('check') : ''}</span
        >${label}
      </button>`;
  const filtered = filter !== FILTERS[0][0];
  const label = `Filter and sort${filtered ? `: showing ${pick(FILTERS, filter)[1]}` : ''}`;
  return /* HTML */ `<details class="record-menu browse-menu">
    <summary aria-label="${label}" title="${label}">
      ${icon('filter')}${filtered ? '<span class="browse-dot"></span>' : ''}
    </summary>
    <div role="menu">
      <span class="menu-label">Show</span>
      ${FILTERS.filter(([id]) => !browsing || id !== 'discarded')
        .map(choice('filter', filter))
        .join('')}
      <span class="menu-label">Sort</span>
      ${ORDERS.map(choice('order', order)).join('')}
    </div>
  </details>`;
}

// browse: { filter, order } — how this window is looking at its recordings.
// When another collection is being browsed, its videos show here instead of Record.md's own.
export function recordings(s, browse) {
  const [filter, , keep] = pick(FILTERS, browse.filter);
  const [order, , compare, byDate] = pick(ORDERS, browse.order);
  // A take is part of the recording it continues, not one of its own. Discarded recordings
  // are only under Discarded.
  const binned = filter === 'discarded' && !s.browsing;
  const all = s.browsing
    ? s.browsing.recordings
    : s.recordings.filter((r) => !r.takeOf && isDiscarded(r) === binned);
  const shown = all.filter(keep).sort(compare);
  const waiting = {
    loading:
      '<div class="page-empty" role="status"><p>Loading this collection…</p></div>',
    error:
      '<div class="page-empty" role="alert"><b>This collection could not be loaded</b><p>Check your connection and choose it again.</p></div>',
  }[s.browsing?.status];
  const empty = binned
    ? '<div class="page-empty"><b>Nothing discarded</b><p>Discarded recordings stay here for 7 days.</p></div>'
    : all.length
      ? '<div class="page-empty"><b>Nothing here</b><p>No recording matches this filter.</p></div>'
      : s.browsing
        ? '<div class="page-empty"><b>This collection is empty</b></div>'
        : `<div class="page-empty"><b>No recordings yet</b><p>Start one from the ${trayPlace}, or with ${keys.record} from anywhere.</p></div>`;
  return /* HTML */ `<section class="page">
    <header class="page-head">
      <h1>${s.browsing ? esc(s.browsing.name) : 'Recordings'}</h1>
      <span class="caption">${waiting ? '' : all.length}</span>
      <span class="grow"></span>
      ${options(filter, order, !!s.browsing)}
    </header>
    ${waiting || (shown.length ? tiles(shown, byDate, binned ? discardedTile : undefined) : empty)}
  </section>`;
}
