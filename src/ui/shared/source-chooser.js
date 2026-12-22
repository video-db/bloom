// Choosing what to record, by picture: one chooser for the recorder bar (as a pop-up) and the
// tray panel (inside it), so both look and work the same. The pictures come from
// source-previews.js.
import { esc } from './dom.js';
import { icon } from './icons.js';
import { previews } from './source-previews.js';

const tick = `<span class="rbp-tick" aria-hidden="true">${icon('check')}</span>`;

function screenCards(s) {
  const pics = previews().screens;
  return s.channels.displays
    .map((d) => {
      const on = !s.reselect && !s.sources.window && d.id === s.sources.screen;
      const pic = pics[d.id];
      return /* HTML */ `<button
        class="rbp-screen ${on ? 'on' : ''}"
        data-pick="screen"
        data-id="${esc(d.id)}"
        aria-pressed="${on}"
      >
        <span class="rbp-shot"
          >${pic?.image ? `<img src="${esc(pic.image)}" alt="" />` : icon('screen')}${on ? tick : ''}</span
        ><span class="rbp-meta"
          ><b>${esc(d.name)}</b>${pic?.size ? `<small>${esc(pic.size)}</small>` : ''}</span
        >
      </button>`;
    })
    .join('');
}

function windowRows(s) {
  if (!s.windows.list.length)
    return '<p class="rbp-none">No windows to record. Open one and look again.</p>';
  const pics = previews().windows;
  return s.windows.list
    .map((w) => {
      const on = !s.reselect && w.id === s.sources.window;
      return /* HTML */ `<button
        class="rbp-window ${on ? 'on' : ''}"
        data-pick="window"
        data-id="${esc(w.id)}"
        aria-pressed="${on}"
        title="${esc(w.title)}"
      >
        <span class="rbp-thumb"
          >${pics[w.id] ? `<img src="${esc(pics[w.id])}" alt="" />` : icon('window')}</span
        ><span class="rbp-meta"><b>${esc(w.app)}</b><small>${esc(w.title)}</small></span
        >${on ? tick : ''}
      </button>`;
    })
    .join('');
}

// The Screen / Window switch and the list it shows: screens as picture cards, windows as rows.
// tab: 'displays' or 'windows', the one the person last chose.
export function sourceChooser(s, tab) {
  const windows = s.windows.supported;
  const showing = windows && tab === 'windows' ? 'windows' : 'displays';
  const segment = (name, label) =>
    `<button class="${showing === name ? 'on' : ''}" aria-pressed="${showing === name}" data-source-tab="${name}">${label}</button>`;
  return /* HTML */ `${
    windows
      ? `<div class="rbp-head"><span class="seg rbp-seg" role="group" aria-label="Screen or window">${segment('displays', 'Screen')}${segment('windows', 'Window')}</span></div>`
      : ''
  }<div
      class="${showing === 'windows' ? 'rbp-windows' : 'rbp-screens'}"
      data-enter="${showing}"
      data-enter-kind="rbp-list"
    >
      ${showing === 'windows' ? windowRows(s) : screenCards(s)}
    </div>`;
}
