// Search: find a moment in what was said across your recordings.
import { esc, clock } from '../shared/dom.js';
import { icon } from '../shared/icons.js';

const hit = (r, i) =>
  /* HTML */ `<button
    class="hit"
    style="--i: ${i}"
    data-record="${esc(r.id)}"
    data-at="${r.start}"
    title="Play from ${clock(r.start)}"
  >
    <span class="shot"></span
    ><span class="hit-copy"
      ><span class="hit-head"
        ><b>${esc(r.title)}</b><span class="ts">${clock(r.start)}</span></span
      ><span class="hit-text">${esc(r.text)}</span></span
    >
  </button>`;

const STATUS = {
  idle: () =>
    '<div class="page-empty"><b>Find a moment</b><p>Search covers what was said in recordings that have a transcript.</p></div>',
  searching: () =>
    '<div class="search-wait" role="status" aria-label="Searching"><span></span><span></span><span></span></div>',
  error: () =>
    '<div class="page-empty" data-alert><b>Search did not finish</b><p>Check your connection and try again.</p></div>',
  ready: ({ results }) =>
    results.length
      ? `<span class="label" role="status">Moments · ${results.length}</span><div class="card hits" data-enter="${esc(results.map((r) => `${r.id}@${r.start}`).join(','))}">${results.map(hit).join('')}</div>`
      : '<div class="page-empty"><b role="status">No moments found</b><p>Only recordings with a transcript can be searched. Open a recording and add one under “What Record.md knows”.</p></div>',
};

export function search(s) {
  const state = s.search;
  return /* HTML */ `<section class="page">
    <header class="page-head"><h1>Search</h1></header>
    <form class="search-box" data-form="search" role="search">
      ${icon('search')}<input
        name="q"
        data-focus="search"
        aria-label="Search what was said"
        placeholder="Search what was said in your recordings"
        maxlength="300"
        value="${esc(state.query)}"
        autocomplete="off"
      />
    </form>
    ${(STATUS[state.status] || STATUS.idle)(state)}
  </section>`;
}
