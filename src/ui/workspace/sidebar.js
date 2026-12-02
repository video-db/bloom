// The sidebar: what Record.md offers, as places, then the account's collections. The balance,
// Settings and the VideoDB credit sit in its footer.
import { esc, logo, keys } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { PLACES } from './places.js';

const place = (s, current, folded) => (p) => {
  const on = p.id === current;
  return /* HTML */ `<button
    class="place ${on ? 'on' : ''}"
    ${folded ? `title="${p.label}" aria-label="${p.label}"` : ''}
    data-place="${p.id}"
    aria-current="${on ? 'page' : 'false'}"
  >
    ${icon(p.icon)}<span>${p.label}</span>${
      p.count ? `<span class="place-count">${p.count(s)}</span>` : ''
    }
  </button>`;
};

// Collections from VideoDB. Record.md's own is the Recordings place; any other opens read-only.
// A count shows only where the collection's videos have been listed.
function collections(s, browsing) {
  if (!s.collections.length) return '';
  const row = (c) => {
    const on = browsing ? s.browsing.id === c.id : false;
    const count = c.bloom
      ? s.recordings.filter((r) => !r.takeOf).length
      : on && s.browsing.status === 'ready'
        ? s.browsing.recordings.length
        : '';
    return /* HTML */ `<button
      class="collection ${on ? 'on' : ''}"
      data-collection="${esc(c.id)}"
      aria-current="${on ? 'page' : 'false'}"
      title="${esc(c.name)}"
    >
      <span>${esc(c.name)}</span>${
        count === '' ? '' : `<span class="place-count">${count}</span>`
      }
    </button>`;
  };
  return /* HTML */ `<div class="sidebar-group">Collections</div>
    <div class="collections">${s.collections.map(row).join('')}</div>`;
}

const balance = (s) =>
  s.credits === null
    ? ''
    : /* HTML */ `<div class="balance" aria-label="VideoDB credit balance">
        <span>Credits</span><strong>${s.credits.toFixed(2)}</strong>
      </div>`;

// current: the place that is showing ('settings' lights the gear instead).
// browsing: true while Recordings is showing a collection other than Record.md's own.
// folded: only the places' icons and Settings, while a recording is being edited.
export const sidebar = (s, current, browsing, folded = false) =>
  /* HTML */ `<nav class="sidebar ${folded ? 'folded' : ''}" aria-label="Record.md">
    <div class="sidebar-brand">${logo}<span>Record.md</span></div>
    ${PLACES.map(place(s, browsing ? '' : current, folded)).join('')}
    ${folded ? '' : collections(s, browsing)}
    <footer class="sidebar-footer">
      ${balance(s)}
      <div class="sidebar-foot-row">
        <span class="sidebar-credit"
          ><img
            class="videodb-wordmark"
            src="../assets/videodb-wordmark.png"
            alt="VideoDB"
            width="62"
            height="10"
          />${s.online ? '' : '<span>Offline</span>'}</span
        ><button
          class="icon-button ${current === 'settings' ? 'on' : ''}"
          data-view="settings"
          aria-label="Settings"
          title="Settings (${keys.settings})"
        >
          ${icon('settings')}
        </button>
      </div>
    </footer>
  </nav>`;
