// What a recording will capture, as one row of icons: display, microphone, system audio,
// and the camera picture.
// An icon turns its source on or off. Where there is a choice (more than one display) a
// small arrow beside the icon opens it. The display is always on.
import { esc } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { sourceChooser } from '../shared/source-chooser.js';

// Which chooser is open in this window ('display' or null), and which of its lists shows.
let open = null;
let tab = 'displays'; // 'displays' | 'windows'
export const chooser = {
  toggle(name) {
    open = open === name ? null : name;
  },
  close() {
    open = null;
  },
  // Check at the actual close: a docked pick stays lit long enough to Tab elsewhere.
  dismiss(root, render) {
    const name = open;
    const inside = root.ownerDocument?.activeElement?.closest('.display-choices, .rb-pop');
    open = null;
    render(true);
    if (inside && name)
      root.querySelector(`[data-chooser="${name}"]`)?.focus({ preventScroll: true });
  },
  show(name) {
    tab = name;
  },
  isOpen: () => open !== null,
  current: () => open,
  tab: () => tab,
};

const chosenWindow = (s) =>
  s.sources.window && s.windows.list.find((w) => w.id === s.sources.window);

const arrow = (name, label) =>
  /* HTML */ `<button
    class="source-arrow ${open === name ? 'open' : ''}"
    data-chooser="${name}"
    aria-expanded="${open === name}"
    aria-controls="source-chooser"
    aria-label="${label}"
    title="${label}"
  >
    ${icon('down')}
  </button>`;

function display(s, locked) {
  const { displays } = s.channels;
  const index = Math.max(
    0,
    displays.findIndex((d) => d.id === s.sources.screen),
  );
  const win = chosenWindow(s);
  const name = win
    ? `${win.app} · ${win.title}`
    : displays[index]?.name || 'Display';
  const several = displays.length > 1;
  // A single remaining display still needs an explicit choice after a removal.
  const choice = s.reselect || several || s.windows.supported;
  return /* HTML */ `<span class="source on">
    <span
      class="capture-option on"
      role="img"
      aria-label="${s.reselect ? 'Choose what to record' : `Recording ${esc(name)}`}"
      title="${s.reselect ? 'Choose what to record' : esc(name)}"
    >
      ${icon(win ? 'window' : 'screen')}${
        several && !win && !s.reselect
          ? `<span class="display-number">${index + 1}</span>`
          : ''
      }
    </span>
    ${choice && !locked ? arrow('display', 'Choose what to record') : ''}
  </span>`;
}

// A source's button. data-value is what the next press sets; data-focus stays, so the
// keyboard stays on the button through the redraw (shared/keep-focus.js). Its state is said by
// aria-pressed, so the name is the source alone; the pointer's tooltip says both.
function toggle({ key, glyph, label, on, detail = '', locked = false }) {
  const state = on ? 'On' : 'Off';
  return /* HTML */ `<button
    class="capture-option ${on ? 'on' : ''}"
    ${
      locked
        ? 'disabled'
        : `data-command="setSource" data-key="${key}" data-value="${!on}"`
    }
    data-focus="source-${key}"
    aria-pressed="${on}"
    aria-label="${label}"
    title="${esc(detail || label)}: ${state}"
  >
    ${icon(glyph)}${on ? '' : '<span class="source-slash"></span>'}
  </button>`;
}

// While a recording runs, a sound source that is part of it can be muted and brought back
// without stopping. One that was off at the start stays off: the recorder cannot add it.
function sound(s, { key, glyph, label, locked }) {
  if (!locked || !s.sources[key])
    return toggle({ key, glyph, label, on: s.sources[key], locked });
  const muted = !!s.muted?.[key];
  const name = label.toLowerCase();
  return /* HTML */ `<button
    class="capture-option ${muted ? '' : 'on'}"
    data-command="setMuted"
    data-key="${key}"
    data-value="${!muted}"
    data-focus="source-${key}"
    aria-label="${muted ? `Unmute ${name}` : `Mute ${name}`}"
    title="${muted ? `Unmute ${name}` : `Mute ${name}`}"
  >
    ${icon(glyph)}${muted ? '<span class="source-slash"></span>' : ''}
  </button>`;
}

// Recording uses the Mac's default microphone, so there is nothing to choose: on or off.
function microphone(s, locked) {
  return /* HTML */ `<span class="source ${s.sources.mic ? 'on' : ''}">
    ${sound(s, { key: 'mic', glyph: 'microphone', label: 'Microphone', locked })}
  </span>`;
}

// The camera is Record.md's own round picture on screen rather than a recorder source, so it
// can be turned on or off at any time, during a recording too.
function camera(s) {
  const on = s.sources.camera;
  const state = on ? 'On' : 'Off';
  return /* HTML */ `<button
    class="capture-option ${on ? 'on' : ''}"
    data-command="setCamera"
    data-flag="${!on}"
    data-focus="source-camera"
    aria-pressed="${on}"
    aria-label="Camera"
    title="Camera: ${state}"
  >
    ${icon('camera')}${on ? '' : '<span class="source-slash"></span>'}
  </button>`;
}

// What to record: the same chooser as the recorder bar's, inside the panel.
const displayChoices = (s) => /* HTML */ `<section
  class="display-choices"
  id="source-chooser"
  aria-label="Choose what to record"
>
  ${sourceChooser(s, tab)}
</section>`;

// While recording a window: the two things that can be done to it. "Switch window" opens
// the list of the other windows; "Hide window" shows a plain card in the recording instead.
export function windowControls(s) {
  if (!chosenWindow(s)) return '';
  const others = s.windows.list.filter((w) => w.id !== s.sources.window);
  const list =
    open === 'switch'
      ? /* HTML */ `<section class="display-choices" aria-label="Switch window">
          <div class="window-list">
            ${
              others.length
                ? others
                    .map(
                      (w) =>
                        /* HTML */ `<button
                          class="window-row"
                          data-switch-window="${esc(w.id)}"
                          title="${esc(w.title)}"
                        >
                          <span class="window-tick"></span
                          ><span class="window-title"
                            >${esc(w.app)} · ${esc(w.title)}</span
                          >
                        </button>`,
                    )
                    .join('')
                : '<p class="window-none">No other window is open.</p>'
            }
          </div>
        </section>`
      : '';
  return /* HTML */ `<div class="row2">
      <button
        class="btn quiet"
        data-chooser="switch"
        aria-expanded="${open === 'switch'}"
      >
        Switch window ${icon('down')}</button
      ><button
        class="btn quiet"
        data-command="setWindowHidden"
        data-flag="${!s.windowHidden}"
        data-focus="hide-window"
      >
        ${s.windowHidden ? 'Show window' : 'Hide window'}
      </button>
    </div>
    ${
      s.windowHidden
        ? '<p class="soft tray-small" role="status">The recording shows a plain card until you show the window again.</p>'
        : ''
    }
    ${list}`;
}

// locked: a session is running, so the row shows what is being captured and cannot change.
export function sources(s, { locked = false } = {}) {
  // While a session runs only the window switcher may be open.
  if (locked && open !== 'switch') open = null;
  if (!locked && open === 'switch') open = null;
  // A chooser whose choice has gone (a display unplugged) closes itself.
  if (
    open === 'display' &&
    !s.reselect &&
    s.channels.displays.length < 2 &&
    !s.windows.supported
  )
    open = null;
  const systemAudio = sound(s, {
    key: 'systemAudio',
    glyph: 'audio',
    label: 'System audio',
    locked,
  });
  return /* HTML */ `<div class="source-group">
    <div class="capture-options" role="group" aria-label="Capture sources">
      ${display(s, locked)}<span class="source-divider"></span>${microphone(
        s,
        locked,
      )}${systemAudio}${camera(s)}
    </div>
    ${
      chosenWindow(s)
        ? `<p class="source-what">Window · <b>${esc(chosenWindow(s).app)} · ${esc(chosenWindow(s).title)}</b></p>`
        : ''
    }
    ${
      s.sources.camera && s.sources.window
        ? '<p class="soft tray-small" role="status">The camera is not part of a window recording.</p>'
        : ''
    }
    ${open === 'display' ? displayChoices(s) : ''}
  </div>`;
}
