// The title bar: search, the recorder bar's controls docked at the right (ADR 0016), and what
// the recorder is doing when the controls do not already say it. Working in the app never
// hides that the screen is being captured: while recording, the docked controls show Stop and
// the time.
import { icon } from '../shared/icons.js';

const capture = {
  stopped: () =>
    '<span class="badge warn">Capture needs attention · <button data-ui="show-panel">Review</button></span>',
  saving: () => '<span class="badge">Processing…</span>',
};

// Search opens the Search page.
const find = /* HTML */ `<button
  class="bar-search nodrag"
  data-view="search"
  data-find
  aria-label="Search recordings and what was said"
>
  ${icon('search')}<span>Search recordings and what was said</span>
</button>`;

// middle: the open recording's header while it is being edited. dock: the recorder bar's
// controls, drawn by ui/bar/bar.js.
export const titleBar = (s, middle = '', dock = '') =>
  /* HTML */ `<header class="bar drag">
    ${middle || find}
    <span class="right nodrag">${capture[s.phase]?.(s) || ''}</span>
    ${dock}
  </header>`;
