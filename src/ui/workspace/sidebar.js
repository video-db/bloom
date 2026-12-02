// The sidebar: what Record.md offers, as places (collections are one of them). The balance,
// Settings and the VideoDB credit sit in its footer.
import { logo, keys } from '../shared/dom.js';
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

const balance = (s) =>
  s.credits === null
    ? ''
    : /* HTML */ `<div class="balance" aria-label="VideoDB credit balance">
        <span>Credits</span><strong>${s.credits.toFixed(2)}</strong>
      </div>`;

// current: the place that is showing ('settings' lights the gear instead).
// folded: only the places' icons and Settings, while a recording is being edited.
export const sidebar = (s, current, folded = false) =>
  /* HTML */ `<nav class="sidebar ${folded ? 'folded' : ''}" aria-label="Record.md">
    <div class="sidebar-brand">${logo}<span>Record.md</span></div>
    ${PLACES.map(place(s, current, folded)).join('')}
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
