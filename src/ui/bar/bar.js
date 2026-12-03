// The recorder bar: one capsule that floats on the screen, first to choose what a recording
// captures and start it, then as that recording's controls. Its layout is the same in every
// state, so nothing changes place: Close, then a section whose first place is the screen
// chooser before a recording and Pause during one, then the microphone and the camera in the
// same places throughout; the coach and Hide window join after the camera while recording
// when they apply (collapsed otherwise, so the bar grows smoothly); then ⋮, a short menu (Mark,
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
// shown: false keeps its place in the markup but collapses it to nothing.
function button({ glyph, label, title = label, attrs = '', on, off, extra = '', shown = true, inner = '' }) {
  return /* HTML */ `<button
    class="rb ${on ? 'on' : ''} ${off ? 'off' : ''} ${extra} ${shown ? '' : 'gone'}"
    ${shown ? attrs : 'tabindex="-1" aria-hidden="true"'}
    aria-label="${esc(label)}"
    title="${esc(title)}"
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
    title="${esc(name)}"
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
    title: live ? label : `${micName() || 'Microphone'}: ${on ? 'On' : 'Off'}`,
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

// AI Assist mode's Coach button. With tips above the bar it shows the last tip again, mutes
// tips while one is showing, and turns them back on; with tips in the panel it opens the panel.
// A dot says a tip has arrived.
function coach(s, live) {
  const c = s.coach;
  const shown = live && !!c && c.status !== 'hidden';
  if (!shown) return button({ glyph: 'coach', label: 'Coach', shown: false });
  const inPanel = s.prefs?.practiceTips === 'panel';
  const [action, label] = inPanel
    ? ['data-ui="show-panel"', 'Open the coach']
    : c.muted
      ? ['data-command="muteCoach" data-flag="false"', 'Turn tips back on']
      : c.tip
        ? ['data-command="muteCoach" data-flag="true"', 'Mute tips for this recording']
        : ['data-command="showLastTip"', c.tips?.length ? 'Show the last tip' : 'No tips yet'];
  const idle = !inPanel && !c.muted && !c.tip && !c.tips?.length;
  const disabled = !inPanel && (idle || c.status !== 'live');
  return button({
    glyph: 'coach',
    label,
    attrs: `${action} ${disabled ? 'disabled' : ''}`,
    off: c.muted,
    extra: `coach ${c.fresh ? 'fresh' : ''}`,
    inner: c.fresh ? '<span class="rb-fresh"></span>' : '',
  });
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
      title="Stop recording (${keys.record})"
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

// below: what shows beside the bar goes under it, when there is no room above.
export function recorderBar(s, { below = false } = {}) {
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
  // Only something that stops a start is said beside the bar.
  const tip = blocked ? `<p class="rb-tip warn" role="status">${esc(blocked)}</p>` : '';
  const beside = `${notes ? `<div class="rb-notes">${notes}</div>` : ''}${pop}${tip}`;
  const bar = /* HTML */ `<div
    class="rbar"
    role="group"
    aria-label="${live ? 'Recording' : 'New recording'}"
  >
    ${button({
      glyph: 'close',
      label: live ? 'Hide the controls' : 'Close',
      title: live ? 'Hide the controls; the recording goes on' : 'Close',
      attrs: `data-bar="close" ${starting ? 'disabled' : ''}`,
    })}<span class="rb-well" role="group" aria-label="${live ? 'Recording controls' : 'What to record'}" ${starting ? 'inert' : ''}
      >${first(s, live)}${mic(s, live)}${camera(s)}${coach(s, live)}${button({
        glyph: 'window',
        label: s.windowHidden ? 'Show window' : 'Hide window',
        title: s.windowHidden ? 'Show the window in the recording' : 'Hide the window from the recording',
        attrs: `data-command="setWindowHidden" data-flag="${!s.windowHidden}"`,
        off: !!s.windowHidden,
        shown: live && !!s.sources.window,
      })}</span
    >${button({
      glyph: 'more',
      label: 'More',
      title: live ? 'Mark this moment, Settings and more' : 'AI Assist mode, Settings and more',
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
