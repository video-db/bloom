// Collections: the account's VideoDB collections as cards, in the main window. Record.md's own
// opens Recordings; any other opens here, read-only, with a way back to the list.
import { esc } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { recordings } from './recordings.js';
import { listed } from './format.js';

function card(s, c, i) {
  // A count shows where the videos are known: Record.md's own, or the one just browsed.
  const count = c.bloom
    ? s.recordings.filter(listed).length
    : s.browsing?.id === c.id && s.browsing.status === 'ready'
      ? s.browsing.recordings.length
      : null;
  const detail = [
    c.bloom ? 'Your recordings' : '',
    count === null ? '' : `${count} ${count === 1 ? 'video' : 'videos'}`,
  ]
    .filter(Boolean)
    .join(' · ');
  return /* HTML */ `<button
    class="collection-card ${c.bloom ? 'own' : ''}"
    style="--i: ${i}"
    data-collection="${esc(c.id)}"
    title="${esc(c.name)}"
  >
    <span class="collection-icon">${icon('collections')}</span>
    <b>${esc(c.name)}</b>
    ${detail ? `<small>${esc(detail)}</small>` : ''}
  </button>`;
}

export function collections(s, browse) {
  if (s.browsing)
    return /* HTML */ `<div class="collection-back">
        <button class="btn quiet sm" data-place="collections">
          ${icon('back')}Collections
        </button>
      </div>
      ${recordings(s, browse)}`;
  // Record.md's own first, then the others in the order VideoDB gives them.
  const list = [
    ...s.collections.filter((c) => c.bloom),
    ...s.collections.filter((c) => !c.bloom),
  ];
  return /* HTML */ `<section class="page">
    <header class="page-head">
      <h1>Collections</h1>
      <span class="caption">${list.length}</span>
    </header>
    ${
      list.length
        ? `<div class="collection-grid" data-enter="${list.length}">${list.map((c, i) => card(s, c, i)).join('')}</div>`
        : '<div class="page-empty"><b>No collections yet</b></div>'
    }
  </section>`;
}
