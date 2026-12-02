// The recorder bar: what the next recording captures and the button that starts it, in one
// row: the display, the microphone and the camera, as icons with their names in the tooltips.
// System audio and Practice mode stay in the tray panel. It floats at the foot of the screen when the person opens Record.md (floating), and
// heads Home in the main window (strip). Both draw the same controls from the same state.
import { esc, keys, trayPlace, logo, problems } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { chooser, displayChoices } from '../panel/sources.js';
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

function mic(s, floating) {
  const on = !!s.sources.mic;
  const name = (floating && micName()) || 'Microphone';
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
    ${icon('microphone')}${on ? '' : '<span class="source-slash"></span>'}${
      on && floating ? levelBars() : ''
    }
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
    ${icon(glyph)}${on ? '' : '<span class="source-slash"></span>'}
  </button>`;
}

// Why Start is not available right now, in the bar's own words.
function blocker(s) {
  if (s.account.status !== 'signed-in') return 'Finish setup to start recording.';
  if (!s.permissions.screen) return 'Allow screen recording in System Settings to start.';
  if (s.sources.mic && !s.permissions.mic)
    return 'Allow the microphone in System Settings, or turn the mic off.';
  return '';
}

// floating: the bar on the desktop (a close button and a live microphone level);
// otherwise the strip at the head of Home.
export function recorderBar(s, { floating = false } = {}) {
  const blocked = blocker(s);
  const ready = canStart(s) && !blocked;
  const open = chooser.current() === 'display';
  const notes = floating ? problems(s) : '';
  const tip = blocked
    ? `<p class="rb-tip warn" role="status">${esc(blocked)}</p>`
    : floating
      ? `<p class="rb-tip">${s.sources.window ? 'Recording one window' : 'Recording the whole screen'} · <kbd>${keys.record}</kbd> starts from anywhere</p>`
      : '';
  const bar = /* HTML */ `<div
    class="rbar ${floating ? 'floating' : 'strip'}"
    role="toolbar"
    aria-label="New recording"
  >
    ${
      floating
        ? `<span class="rb-grip" title="Drag to move" aria-hidden="true"></span><button class="rb icon quiet" data-bar="close" aria-label="Close" title="Close (Esc)">${icon('close')}</button><span class="rb-sep"></span>`
        : ''
    }${pick(s)}${mic(s, floating)}${toggle({
      key: 'camera',
      glyph: 'camera',
      label: 'Camera',
      on: !!s.sources.camera,
      command: 'setCamera',
    })}<button
      class="rb-go"
      data-bar="start"
      ${ready ? '' : 'disabled'}
    >
      <span class="rb-dot"></span><span>Start recording</span>
    </button>
  </div>`;
  const pop = open
    ? `<div class="rb-pop" data-enter="pop" data-enter-kind="rb-pop">${displayChoices(s)}</div>`
    : '';
  // The floating bar sits at the foot of its window, so what opens above it comes first.
  return floating
    ? /* HTML */ `<section class="rb-stack floating" aria-label="Record.md">
        ${notes ? `<div class="rb-notes">${notes}</div>` : ''}${pop}${tip}${bar}
      </section>`
    : /* HTML */ `<section class="rb-stack strip" aria-label="New recording">
        ${bar}${pop}${tip}
        <p class="rb-also">${logo} Also in the ${trayPlace} · <kbd>${keys.record}</kbd> from anywhere</p>
      </section>`;
}

// The outline round the display that will be recorded, drawn by its own click-through window.
export function outline(s) {
  const { name } = target(s);
  return /* HTML */ `<div class="rb-outline" aria-hidden="true">
    <span class="rb-outline-name">${esc(name)}</span>
  </div>`;
}
