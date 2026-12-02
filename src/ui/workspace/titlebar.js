// The title bar: what Record.md is capturing right now, and the way to start a recording.
// Working in the app never hides that the screen is being captured.
import { clock, logo } from '../shared/dom.js';
import { icon } from '../shared/icons.js';

const capture = {
  starting: () => '<span class="badge">Starting…</span>',
  recording: (s) =>
    `<span class="badge rec"><b class="mono" data-clock>${clock(s.elapsed)}</b> · <button data-command="stop">Stop</button></span>`,
  paused: () =>
    '<span class="badge warn">Paused · <button data-command="resume">Resume</button></span>',
  stopping: () => '<span class="badge">Stopping…</span>',
  stopped: () =>
    '<span class="badge warn">Capture needs attention · <button data-ui="show-panel">Review</button></span>',
  saving: () => '<span class="badge">Processing…</span>',
};

// Search, in the middle, opens the Search page. New recording is the one branded action;
// Home has its own recorder strip, so it is not repeated there.
const find = /* HTML */ `<button
  class="bar-search nodrag"
  data-view="search"
  data-find
  aria-label="Search recordings and what was said"
>
  ${icon('search')}<span>Search recordings and what was said</span>
</button>`;

// middle: the open recording's header while it is being edited. home: Home is showing.
export const titleBar = (s, middle = '', home = false) =>
  /* HTML */ `<header class="bar drag">
    ${middle || find}
    <span class="right nodrag">${capture[s.phase]?.(s) || ''}</span>
    ${
      home
        ? ''
        : /* HTML */ `<button
            class="btn pri capture-start bar-record nodrag"
            data-ui="show-panel"
          >
            ${logo}<span>New recording</span>
          </button>`
    }
  </header>`;
