// The recorder bar: what the next recording captures and the button that starts it, in one
// row that floats at the foot of the screen: the display, the microphone and the camera, as
// icons with their names in the tooltips. System audio and Practice mode stay in the tray panel.
import { esc, keys, problems } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { chooser } from '../panel/sources.js';
import { previews } from './previews.js';
import { canStart } from '../panel/tray-states.js';
import { micName, levelBars } from './level.js';

const chosenWindow = (s) =>
  s.sources.window && s.windows.list.find((w) => w.id === s.sources.window);

// What will be recorded, as the display or window's name.
function target(s) {
  const win = chosenWindow(s);
  if (win) return { glyph: 'window', name: `${win.app} · ${win.title}` };
  const display =
    s.channels.displays.find((d) => d.id === s.sources.screen) ||
    s.channels.displays[0];
  return { glyph: 'screen', name: display?.name || 'Display' };
}

// A control's state is part of data-enter, so it plays its small change once when it flips
// (shared/motion.js) rather than on every redraw.
const changed = (name, on) =>
  `data-enter="${name}:${on}" data-enter-kind="bar-${name}" data-enter-first="skip"`;

function pick(s) {
  const { glyph, name } = target(s);
  const several = s.channels.displays.length > 1 || s.windows.supported;
  const open = chooser.current() === 'display';
  return /* HTML */ `<button
    class="rb pick on"
    ${several ? `data-chooser="display" aria-expanded="${open}" aria-controls="source-chooser"` : 'disabled'}
    aria-label="Recording ${esc(name)}${several ? '. Choose what to record' : ''}"
    title="${esc(name)}"
  >
    ${icon(glyph)}${several ? icon('down') : ''}
  </button>`;
}

function mic(s) {
  const on = !!s.sources.mic;
  const name = micName() || 'Microphone';
  return /* HTML */ `<button
    class="rb pick mic ${on ? 'on' : 'off'}"
    data-command="setSource"
    data-key="mic"
    data-value="${!on}"
    data-optimistic
    aria-pressed="${on}"
    aria-label="Microphone: ${on ? 'On' : 'Off'}"
    title="${esc(name)}: ${on ? 'On' : 'Off'}"
    ${changed('mic', on)}
  >
    ${icon('microphone')}<span class="source-slash"></span>${levelBars()}
  </button>`;
}

function toggle({ key, glyph, label, on, command = 'setSource' }) {
  const args =
    command === 'setCamera'
      ? `data-flag="${!on}"`
      : `data-key="${key}" data-value="${!on}"`;
  return /* HTML */ `<button
    class="rb icon ${on ? 'on' : 'off'}"
    data-command="${command}"
    ${args}
    data-optimistic
    aria-pressed="${on}"
    aria-label="${label}: ${on ? 'On' : 'Off'}"
    title="${label}: ${on ? 'On' : 'Off'}"
    ${changed(key, on)}
  >
    ${icon(glyph)}<span class="source-slash"></span>
  </button>`;
}

// What to record, chosen by picture: the screens as cards, or the open windows as rows,
// behind a Screen / Window switch whose highlight glides (shared/motion.js).
const tick = `<span class="rbp-tick" aria-hidden="true">${icon('check')}</span>`;

function screenCards(s) {
  const pics = previews().screens;
  return s.channels.displays
    .map((d) => {
      const on = !s.sources.window && d.id === s.sources.screen;
      const pic = pics[d.id];
      return /* HTML */ `<button
        class="rbp-screen ${on ? 'on' : ''}"
        data-pick="screen"
        data-id="${esc(d.id)}"
        aria-pressed="${on}"
      >
        <span class="rbp-shot"
          >${pic?.image ? `<img src="${pic.image}" alt="" />` : icon('screen')}${on ? tick : ''}</span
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
      const on = w.id === s.sources.window;
      return /* HTML */ `<button
        class="rbp-window ${on ? 'on' : ''}"
        data-pick="window"
        data-id="${esc(w.id)}"
        aria-pressed="${on}"
        title="${esc(w.title)}"
      >
        <span class="rbp-thumb"
          >${pics[w.id] ? `<img src="${pics[w.id]}" alt="" />` : icon('window')}</span
        ><span class="rbp-meta"><b>${esc(w.app)}</b><small>${esc(w.title)}</small></span
        >${on ? tick : ''}
      </button>`;
    })
    .join('');
}

function chooserPop(s) {
  const windows = s.windows.supported;
  const showing = windows && chooser.tab() === 'windows' ? 'windows' : 'displays';
  const segment = (name, label) =>
    `<button class="${showing === name ? 'on' : ''}" aria-pressed="${showing === name}" data-source-tab="${name}">${label}</button>`;
  return /* HTML */ `<div
    class="rb-pop"
    id="source-chooser"
    role="dialog"
    aria-label="Choose what to record"
    data-enter="pop"
    data-enter-kind="rb-pop"
  >
    ${
      windows
        ? `<div class="rbp-head"><span class="seg rbp-seg" role="group" aria-label="Screen or window">${segment('displays', 'Screen')}${segment('windows', 'Window')}</span></div>`
        : ''
    }
    <div
      class="${showing === 'windows' ? 'rbp-windows' : 'rbp-screens'}"
      data-enter="${showing}"
      data-enter-kind="rbp-list"
    >
      ${showing === 'windows' ? windowRows(s) : screenCards(s)}
    </div>
  </div>`;
}

// Why Start is not available right now, in the bar's own words.
function blocker(s) {
  if (s.account.status !== 'signed-in') return 'Finish setup to start recording.';
  if (!s.permissions.screen) return 'Allow screen recording in System Settings to start.';
  if (s.sources.mic && !s.permissions.mic)
    return 'Allow the microphone in System Settings, or turn the mic off.';
  return '';
}

// The bar on the desktop: a capsule with close, the sources in a section of their own (the
// capsule around it is where it is dragged), a live microphone level and Record.
export function recorderBar(s) {
  const blocked = blocker(s);
  const ready = canStart(s) && !blocked;
  const open = chooser.current() === 'display';
  const notes = problems(s);
  // Only something that stops a start is said above the bar.
  const tip = blocked
    ? `<p class="rb-tip warn" role="status">${esc(blocked)}</p>`
    : '';
  const bar = /* HTML */ `<div
    class="rbar floating"
    role="toolbar"
    aria-label="New recording"
  >
    <button class="rb icon quiet" data-bar="close" aria-label="Close" title="Close (Esc)">
      ${icon('close')}</button
    ><span class="rb-well" role="group" aria-label="What to record"
      >${pick(s)}${mic(s)}${toggle({
        key: 'camera',
        glyph: 'camera',
        label: 'Camera',
        on: !!s.sources.camera,
        command: 'setCamera',
      })}</span
    ><button class="rb-go" data-bar="start" title="Start recording (${keys.record})" ${ready ? '' : 'disabled'}>
      <span class="rb-mark" aria-hidden="true"><svg viewBox="150 126 284 228"><path d="M150 158H364V266H306L368 354H310L248 266H204V354H150Z M204 200H310V224H204Z" fill-rule="evenodd"/></svg><span class="rb-dot"></span></span><span>Record</span>
    </button>
  </div>`;
  const pop = open ? chooserPop(s) : '';
  // The bar sits at the foot of its window, so what opens above it comes first.
  return /* HTML */ `<section class="rb-stack floating" aria-label="Record.md">
    ${notes ? `<div class="rb-notes">${notes}</div>` : ''}${pop}${tip}${bar}
  </section>`;
}

// The outline round the display that will be recorded, drawn by its own click-through window.
export function outline(s) {
  const { name } = target(s);
  return /* HTML */ `<div class="rb-outline" aria-hidden="true">
    <span class="rb-outline-name">${esc(name)}</span>
  </div>`;
}
