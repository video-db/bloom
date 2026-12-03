// The recorder bar: one capsule that floats on the screen, first to choose what a recording
// captures and start it, then as that recording's controls. Its layout is the same in every
// state, so nothing changes place: Close, then a section whose first place is the screen
// chooser before a recording and Pause during one, then the microphone and the camera in the
// same places throughout; AI Assist (when on) and Hide window (while recording one) join after
// the camera (collapsed otherwise, so the bar grows smoothly); then ⋮, a short menu (Add a note,
// AI Assist mode, the app, Settings, Quit: main/bar-menu.js); then the one strong button:
// Record, its count-in, Stop with the time. Every element is always in the markup, so app.js
// can update it in place (shared/morph.js). System audio and AI Assist mode's switch stay in
// the tray panel.
import { esc, keys, problems, clock } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { chooser } from '../panel/sources.js';
import { previews } from './previews.js';
import { cameras } from './cameras.js';
import { canStart } from '../panel/tray-states.js';
import { micName } from './level.js';
import { counting, STARTING } from './countdown.js';

const chosenWindow = (s) =>
  s.sources.window && s.windows.list.find((w) => w.id === s.sources.window);

// A round button. on: lit (a source that is on); off: struck through; neither: a plain action.
// shown: false keeps its place in the markup but collapses it to nothing. tip: the few words
// its tooltip shows (pointer.js), the label if not given.
function button({ glyph, label, tip = label, attrs = '', on, off, extra = '', shown = true, inner = '' }) {
  return /* HTML */ `<button
    class="rb ${on ? 'on' : ''} ${off ? 'off' : ''} ${extra} ${shown ? '' : 'gone'}"
    ${shown ? attrs : 'tabindex="-1" aria-hidden="true"'}
    aria-label="${esc(label)}"
    data-tip="${esc(tip)}"
  >
    ${inner}${icon(glyph)}<span class="source-slash"></span>
  </button>`;
}

// The first place in the section: what will be recorded (and its chooser), or Pause.
// The engine takes a change of source whenever a recording may start.

function first(s, live) {
  if (live) {
    const paused = s.phase === 'paused';
    return button({
      glyph: paused ? 'play' : 'pause',
      label: paused ? 'Resume' : 'Pause',
      attrs: `data-command="${paused ? 'resume' : 'pause'}"`,
      extra: 'first',
    });
  }
  const win = chosenWindow(s);
  const display =
    s.channels.displays.find((d) => d.id === s.sources.screen) || s.channels.displays[0];
  const name = win ? `${win.app} · ${win.title}` : display?.name || 'Display';
  const several =
    canStart(s) && (s.channels.displays.length > 1 || s.windows.supported);
  const open = chooser.current() === 'display';
  return /* HTML */ `<button
    class="rb on first"
    ${several ? `data-chooser="display" aria-expanded="${open}" aria-controls="source-chooser"` : 'disabled'}
    aria-label="Recording ${esc(name)}${several ? '. Choose what to record' : ''}"
    data-tip="${esc(win ? `Window: ${win.app}` : 'Screen')}"
  >
    ${icon(win ? 'window' : 'screen')}<span class="source-slash"></span>${several ? icon('down') : ''}
  </button>`;
}

// The microphone: on or off before a recording; muted or not during one. Its level shows
// inside it (level.js).
function mic(s, live) {
  const inRecording = !!s.sources.mic;
  const muted = live && !!s.muted?.mic;
  const on = inRecording && !muted;
  const label = !live
    ? `Microphone: ${on ? 'On' : 'Off'}`
    : !inRecording
      ? 'Microphone: not in this recording'
      : muted
        ? 'Unmute microphone'
        : 'Mute microphone';
  const attrs = !live
    ? canStart(s)
      ? `data-command="setSource" data-key="mic" data-value="${!on}" data-optimistic aria-pressed="${on}"`
      : `disabled aria-pressed="${on}"`
    : inRecording
      ? `data-command="setMuted" data-key="mic" data-value="${!muted}" data-optimistic aria-pressed="${on}"`
      : 'disabled';
  return button({
    glyph: 'microphone',
    label,
    tip: live ? (inRecording ? (muted ? 'Unmute' : 'Mute') : 'Microphone off') : micName() || 'Microphone',
    attrs,
    on,
    off: !on,
    extra: 'mic',
    inner: '<span class="rb-fill" aria-hidden="true"></span>',
  });
}

// The camera opens a list of the cameras and "Camera off", before and during a recording.
function camera(s) {
  const on = !!s.sources.camera;
  return button({
    glyph: 'camera',
    label: `Camera: ${on ? 'On' : 'Off'}`,
    tip: 'Camera',
    attrs: `data-chooser="camera" aria-expanded="${chooser.current() === 'camera'}" aria-pressed="${on}"`,
    on,
    off: !on,
  });
}

// Which camera, or none. The one in use is ticked: the one chosen, or the system's own (the
// first) when none has been.
function cameraPop(s) {
  const on = !!s.sources.camera;
  const list = cameras();
  const chosen = list.some((c) => c.id === s.prefs?.camDevice) ? s.prefs.camDevice : list[0]?.id;
  const row = (attrs, label, ticked) =>
    /* HTML */ `<button class="rbp-row ${ticked ? 'on' : ''}" ${attrs} aria-pressed="${ticked}">
      <span class="rbp-meta"><b>${esc(label)}</b></span>${ticked ? tick : ''}
    </button>`;
  return /* HTML */ `<div class="rb-pop cams" role="dialog" aria-label="Choose a camera" data-enter="cams" data-enter-kind="rb-pop">
    <div class="rbp-rows">
      ${
        list.map((c) => row(`data-camera="${esc(c.id)}"`, c.label, on && c.id === chosen)).join('') ||
        '<p class="rbp-none">No camera found.</p>'
      }${row('data-camera-off', 'Camera off', !on)}
    </div>
  </div>`;
}

// AI Assist mode, shown whenever it is on, lit, so the bar says so. Before a recording a press
// turns it off; during one it works the live tips: mutes them while one shows, turns them back
// on, or opens the panel when tips are set to show there. It is never disabled: a press with
// nothing to do says what AI Assist is doing (controller.js, data-assist).
function assist(s, live) {
  const on = !!s.practice?.on || (live && !!s.coach && s.coach.status !== 'hidden');
  if (!on) return button({ glyph: 'coach', label: 'AI Assist', shown: false });
  if (!live)
    return button({
      glyph: 'coach',
      label: 'AI Assist: On',
      tip: 'AI Assist on',
      attrs: 'data-assist="off" aria-pressed="true"',
      on: true,
      extra: 'coach',
    });
  const c = s.coach || {};
  const inPanel = s.prefs?.practiceTips === 'panel';
  const [attrs, label] = inPanel
    ? ['data-ui="show-panel"', 'AI Assist: open the coach']
    : c.muted
      ? ['data-command="muteCoach" data-flag="false"', 'AI Assist: turn tips back on']
      : c.tip
        ? ['data-command="muteCoach" data-flag="true"', 'AI Assist: mute tips for this recording']
        : c.tips?.length && c.status === 'live'
          ? ['data-command="showLastTip"', 'AI Assist: show the last tip']
          : ['data-assist="status"', 'AI Assist: listening'];
  return button({
    glyph: 'coach',
    label,
    tip: 'AI Assist',
    attrs,
    on: !c.muted,
    off: !!c.muted,
    extra: `coach ${c.fresh ? 'fresh' : ''}`,
    inner: c.fresh ? '<span class="rb-fresh"></span>' : '',
  });
}

// The note being written for a moment, above the bar: its time and the words.
const noteField = (at) => /* HTML */ `<form class="rb-note" data-form="bar-note">
  <span class="rb-note-at">${clock(at)}</span
  ><input
    name="note"
    maxlength="500"
    placeholder="Add a note (optional). Enter saves"
    aria-label="Note at ${clock(at)}"
    autocomplete="off"
  /><button class="rb-note-save" aria-label="Save the note">${icon('check')}</button>
</form>`;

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
  if (s.phase === 'stopped') return 'The last recording needs attention. Open Record.md from ⋮.';
  if (s.account.status !== 'signed-in') return 'Finish setup to start recording.';
  if (!s.permissions.screen) return 'Allow screen recording in System Settings to start.';
  if (s.sources.mic && !s.permissions.mic)
    return 'Allow the microphone in System Settings, or turn the mic off.';
  return '';
}

const MARK = `<span class="rb-mark" aria-hidden="true"><svg viewBox="150 126 284 228"><path d="M150 158H364V266H306L368 354H310L248 266H204V354H150Z M204 200H310V224H204Z" fill-rule="evenodd"/></svg><span class="rb-dot"></span></span>`;

// The one strong button: Record, its count-in, "Starting…", Stop with the running time, then
// "Stopping…" until the recording is handed over.
function go(s, { live, starting, stopping, ready }) {
  if (live)
    return /* HTML */ `<button
      class="rb-go stop ${s.phase === 'paused' ? 'paused' : ''}"
      data-command="stop"
      aria-label="Stop recording"
      data-tip="Stop ${keys.record}"
    >
      <span class="rb-square" aria-hidden="true"></span><span class="rb-time" data-clock
        >${clock(s.elapsed || 0)}</span
      >
    </button>`;
  // The count is done or the recorder is opening, or it is finishing: nothing to press.
  const waiting = starting ? 'Starting…' : stopping ? 'Stopping…' : '';
  if (waiting)
    return `<button class="rb-go counting" disabled aria-label="${waiting}"><span>${waiting}</span></button>`;
  const n = counting();
  return /* HTML */ `<button
    class="rb-go ${n ? 'counting' : ''}"
    data-bar="start"
    aria-label="${n ? `Starting in ${n}. Press to cancel` : 'Record'}"
    data-tip="${n ? 'Cancel' : `Record ${keys.record}`}"
    ${ready || n ? '' : 'disabled'}
  >
    ${
      n
        ? `<span class="rb-count" data-enter="${n}" data-enter-kind="rb-count">${n}</span><span>Starting…</span>`
        : `${MARK}<span>Record</span>`
    }
  </button>`;
}

// below: what shows beside the bar goes under it, when there is no room above. said: a short
// line saying what just happened. note: the moment a note is being written for, if one is.
export function recorderBar(s, { below = false, said = '', note = null } = {}) {
  const live = ['recording', 'paused'].includes(s.phase);
  const starting = s.phase === 'starting' || counting() === STARTING;
  const ready = canStart(s);
  // The recorder is closing the recording, or has not yet handed it over.
  const stopping = s.phase === 'stopping' || (s.phase === 'saving' && !ready);
  const blocked = live || starting || stopping ? '' : blocker(s);
  // The screen chooser is for before a recording; the camera's list is there during one too.
  const popped = starting ? null : chooser.current();
  const pop =
    popped === 'camera' ? cameraPop(s) : popped === 'display' && !live ? chooserPop(s) : '';
  const notes = problems(s);
  // Beside the bar: a note being written, what just happened, or what stops a start.
  const tip = blocked
    ? `<p class="rb-tip warn" role="status">${esc(blocked)}</p>`
    : said
      ? `<p class="rb-tip said" role="status" data-enter="${esc(said)}" data-enter-kind="rb-said">${esc(said)}</p>`
      : '';
  const writing = live && note !== null ? noteField(note) : '';
  const beside = `${notes ? `<div class="rb-notes">${notes}</div>` : ''}${pop}${writing}${tip}`;
  const bar = /* HTML */ `<div
    class="rbar"
    role="group"
    aria-label="${live ? 'Recording' : 'New recording'}"
  >
    ${button({
      glyph: 'close',
      label: live ? 'Hide the controls' : 'Close',
      tip: live ? 'Hide' : 'Close',
      attrs: `data-bar="close" ${starting ? 'disabled' : ''}`,
    })}<span class="rb-well" role="group" aria-label="${live ? 'Recording controls' : 'What to record'}" ${starting ? 'inert' : ''}
      >${first(s, live)}${mic(s, live)}${camera(s)}${assist(s, live)}${button({
        glyph: 'window',
        label: s.windowHidden ? 'Show window' : 'Hide window',
        tip: s.windowHidden ? 'Show window' : 'Hide window',
        attrs: `data-command="setWindowHidden" data-flag="${!s.windowHidden}"`,
        off: !!s.windowHidden,
        shown: live && !!s.sources.window,
      })}</span
    >${button({
      glyph: 'more',
      label: 'More',
      tip: 'More',
      attrs: 'data-bar="menu" aria-haspopup="menu"',
    })}${go(s, { live, starting, stopping, ready: ready && !blocked })}
  </div>`;
  // The bar is in the middle of its window; what shows beside it is above, or below when
  // the bar is near the top of the screen.
  return /* HTML */ `<section class="rb-stack" aria-label="Record.md">
    <div class="rb-above">${below ? '' : beside}</div>
    ${bar}
    <div class="rb-below">${below ? beside : ''}</div>
  </section>`;
}

// Folds the chooser away: after `wait` ms (a pick lights first), it shrinks out, then goes.
// Clicking the display button again, a pick and a drag all close it this way.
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
