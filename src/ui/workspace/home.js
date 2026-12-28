// Home: no heading on screen (one for screen readers, as every other page has), no second
// recorder (the floating bar is the one way to start). The latest recordings as tiles under
// Today, Yesterday and so on, the way Recordings shows them.
import { esc, keys } from '../shared/dom.js';
import { newestFirst, listed } from './format.js';
import { tiles } from './recordings.js';

const RECENT = 9;

export function home(s) {
  // A take is part of the recording it continues, not one of its own; a discarded one is
  // only in Recordings' Discarded.
  const own = s.recordings.filter(listed);
  const recent = [...own].sort(newestFirst).slice(0, RECENT);
  return /* HTML */ `<section class="page home">
    <h1 class="sr-only">Home</h1>
    ${
      recent.length
        ? /* HTML */ `<div class="home-recent" aria-label="Recent recordings">
            ${
              own.length > RECENT
                ? `<button class="page-link home-all" data-view="recordings">All recordings (${esc(String(own.length))}) →</button>`
                : ''
            }${tiles(recent, true)}
          </div>`
        : /* HTML */ `<div class="page-empty">
            <b>No recordings yet</b>
            <p>Press Record above, or ${keys.record} from anywhere.</p>
          </div>`
    }
  </section>`;
}
