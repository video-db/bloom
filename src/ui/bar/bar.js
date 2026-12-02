// The recorder bar: what the next recording captures and the button that starts it, in one
// row that floats at the foot of the screen: the display, the microphone and the camera, as
// icons with their names in the tooltips. System audio and Practice mode stay in the tray panel.
// The same bar stays through the recording as its controls: Record becomes Stop with the time,
// and the section holds Pause, Mark, the microphone and the camera. Elements keep their place
// from one state to the next, so app.js updates them in place (shared/morph.js).
import { esc, keys, problems, clock } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { chooser } from '../panel/sources.js';
import { previews } from './previews.js';
import { canStart } from '../panel/tray-states.js';
import { micName } from './level.js';
import { counting, STARTING } from './countdown.js';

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
    class="rb icon mic ${on ? 'on' : 'off'}"
    data-command="setSource"
    data-key="mic"
    data-value="${!on}"
    data-optimistic
    aria-pressed="${on}"
    aria-label="Microphone: ${on ? 'On' : 'Off'}"
    title="${esc(name)}: ${on ? 'On' : 'Off'}"
  >
    <span class="rb-fill" aria-hidden="true"></span>${icon('microphone')}<span
      class="source-slash"
    ></span>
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

const MARK = `<span class="rb-mark" aria-hidden="true"><svg viewBox="150 126 284 228"><path d="M150 158H364V266H306L368 354H310L248 266H204V354H150Z M204 200H310V224H204Z" fill-rule="evenodd"/></svg><span class="rb-dot"></span></span>`;

// The one strong button: Record, its count-in, then Stop with the running time.
function go(s, ready) {
  if (['recording', 'paused'].includes(s.phase))
    return /* HTML */ `<button
      class="rb-go stop ${s.phase === 'paused' ? 'paused' : ''}"
      data-command="stop"
      aria-label="Stop recording"
      title="Stop recording (${keys.record})"
    >
      <span class="rb-square" aria-hidden="true"></span><span class="rb-time" data-clock
        >${clock(s.elapsed || 0)}</span
      >
    </button>`;
  const n = counting();
  // The count is done, or the recorder is opening: nothing to press until it records.
  if (n === STARTING || s.phase === 'starting')
    return '<button class="rb-go counting" disabled aria-label="Starting"><span>Starting…</span></button>';
  return /* HTML */ `<button
    class="rb-go ${n ? 'counting' : ''}"
    data-bar="start"
    aria-label="${n ? `Starting in ${n}. Press to cancel` : 'Record'}"
    title="${n ? 'Press to cancel' : `Start recording (${keys.record})`}"
    ${ready || n ? '' : 'disabled'}
  >
    ${
      n
        ? `<span class="rb-count" data-enter="${n}" data-enter-kind="rb-count">${n}</span><span>Starting…</span>`
        : `${MARK}<span>Record</span>`
    }
  </button>`;
}

// Practice mode's Coach button. With tips above the bar it shows the last tip again, mutes
// tips while one is showing, and turns them back on; with tips in the panel it opens the panel.
// A dot says a tip has arrived.
function coachButton(s) {
  const c = s.coach;
  if (!c || c.status === 'hidden') return '';
  const inPanel = s.prefs?.practiceTips === 'panel';
  const [action, label] = inPanel
    ? ['data-ui="show-panel"', 'Open the coach']
    : c.muted
      ? ['data-command="muteCoach" data-flag="false"', 'Turn tips back on']
      : c.tip
        ? ['data-command="muteCoach" data-flag="true"', 'Mute tips for this recording']
        : ['data-command="showLastTip"', c.tips?.length ? 'Show the last tip' : 'No tips yet'];
  const idle = !inPanel && !c.muted && !c.tip && !c.tips?.length;
  return /* HTML */ `<button
    class="rb icon coach ${c.muted ? 'off' : 'quiet'} ${c.fresh ? 'fresh' : ''}"
    ${action}
    ${!inPanel && (idle || c.status !== 'live') ? 'disabled' : ''}
    aria-label="${label}"
    title="${label}"
  >
    ${icon('coach')}<span class="source-slash"></span>${c.fresh ? '<span class="rb-fresh"></span>' : ''}
  </button>`;
}

// While recording, the section holds what can change mid-recording.
function liveWell(s) {
  const paused = s.phase === 'paused';
  const micOn = !!s.sources.mic;
  const muted = !!s.muted?.mic;
  return /* HTML */ `<button
      class="rb icon quiet"
      data-command="${paused ? 'resume' : 'pause'}"
      aria-label="${paused ? 'Resume' : 'Pause'}"
      title="${paused ? 'Resume' : 'Pause'}"
    >
      ${icon(paused ? 'play' : 'pause')}</button
    ><button class="rb icon quiet" data-command="mark" aria-label="Mark this moment" title="Mark this moment (${keys.mark})">
      ${icon('mark')}</button
    ><button
      class="rb icon ${micOn && !muted ? 'on' : 'off'}"
      ${micOn ? `data-command="setMuted" data-key="mic" data-value="${!muted}" data-optimistic` : 'disabled'}
      aria-pressed="${micOn && !muted}"
      aria-label="${micOn ? (muted ? 'Unmute microphone' : 'Mute microphone') : 'Microphone: not in this recording'}"
      title="${micOn ? (muted ? 'Unmute microphone' : 'Mute microphone') : 'The microphone is not in this recording'}"
    >
      ${icon('microphone')}<span class="source-slash"></span></button
    >${toggle({
      key: 'camera',
      glyph: 'camera',
      label: 'Camera',
      on: !!s.sources.camera,
      command: 'setCamera',
    })}${coachButton(s)}${
      s.sources.window
        ? /* HTML */ `<button
            class="rb icon ${s.windowHidden ? 'off' : 'quiet'}"
            data-command="setWindowHidden"
            data-flag="${!s.windowHidden}"
            aria-label="${s.windowHidden ? 'Show window' : 'Hide window'}"
            title="${s.windowHidden ? 'Show the window in the recording' : 'Hide the window from the recording'}"
          >
            ${icon('window')}<span class="source-slash"></span>
          </button>`
        : ''
    }`;
}

// The bar on the desktop: a capsule with close, the sources in a section of their own (the
// capsule around it is where it is dragged), a live microphone level and Record.
// below: the chooser opens under the bar, when there is no room above it.
export function recorderBar(s, { below = false } = {}) {
  const live = ['recording', 'paused'].includes(s.phase);
  const starting = s.phase === 'starting' || counting() === STARTING;
  const blocked = live || starting ? '' : blocker(s);
  const ready = canStart(s) && !blocked;
  const open = !live && !starting && chooser.current() === 'display';
  const notes = problems(s);
  // Only something that stops a start is said above the bar.
  const tip = blocked
    ? `<p class="rb-tip warn" role="status">${esc(blocked)}</p>`
    : '';
  const bar = /* HTML */ `<div
    class="rbar floating ${live ? 'live' : ''}"
    role="toolbar"
    aria-label="${live ? 'Recording' : 'New recording'}"
  >
    <button
      class="rb icon quiet"
      data-bar="close"
      aria-label="Close"
      title="Close (Esc)"
      ${live || starting ? 'hidden' : ''}
    >
      ${icon('close')}</button
    ><span
      class="rb-well"
      role="group"
      aria-label="${live ? 'Recording controls' : 'What to record'}"
      ${starting ? 'inert' : ''}
      >${
        live
          ? liveWell(s)
          : `${pick(s)}${mic(s)}${toggle({
              key: 'camera',
              glyph: 'camera',
              label: 'Camera',
              on: !!s.sources.camera,
              command: 'setCamera',
            })}`
      }</span
    >${go(s, ready)}
  </div>`;
  // What shows beside the bar: anything that needs saying, and the chooser.
  const beside = `${notes ? `<div class="rb-notes">${notes}</div>` : ''}${open ? chooserPop(s) : ''}${tip}`;
  // The bar is in the middle of its window; what shows beside it is above, or below when
  // the bar is near the top of the screen.
  return /* HTML */ `<section class="rb-stack" aria-label="Record.md">
    <div class="rb-above">${below ? '' : beside}</div>
    ${bar}
    <div class="rb-below">${below ? beside : ''}</div>
  </section>`;
}

// The outline round the display that will be recorded, drawn by its own click-through window.
export function outline(s) {
  const { name } = target(s);
  return /* HTML */ `<div class="rb-outline" aria-hidden="true">
    <span class="rb-outline-name">${esc(name)}</span>
  </div>`;
}

// Folds the chooser away: after `wait` ms (a pick lights first), it shrinks out, then goes.
// Clicking the display button again, Esc and a pick all close it this way.
let folding = 0;
export function foldChooser(root, render, wait = 0) {
  const pop = root.querySelector('.rb-pop');
  const close = () => {
    folding = 0;
    chooser.close();
    render(true);
  };
  if (!pop || matchMedia('(prefers-reduced-motion: reduce)').matches) return close();
  if (folding) return;
  folding = setTimeout(() => {
    pop.classList.add('closing');
    folding = setTimeout(close, 170);
  }, wait);
}
