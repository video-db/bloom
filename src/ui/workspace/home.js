// Home: no heading. The recorder strip first, then the latest recordings as tiles under
// Today, Yesterday and so on, the way Recordings shows them.
import { esc } from '../shared/dom.js';
import { newestFirst } from './format.js';
import { tiles } from './recordings.js';
import { recorderBar } from '../bar/bar.js';

const RECENT = 9;

export function home(s) {
  // A take is part of the recording it continues, not one of its own.
  const own = s.recordings.filter((r) => !r.takeOf);
  const recent = [...own].sort(newestFirst).slice(0, RECENT);
  return /* HTML */ `<section class="page home">
    ${recorderBar(s)}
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
            <p>Your recordings will appear here.</p>
          </div>`
    }
  </section>`;
}
