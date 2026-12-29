// The recorder bar: one capsule that floats on the screen, first to choose what a recording
// captures and start it, then as that recording's controls. Its layout is the same in every
// state, so nothing changes place: Close, then a section whose first place is the screen
// chooser before a recording and Pause during one, then the microphone and the camera in the
// same places throughout; AI Assist (when on) and Hide window (while recording one) join after
// the camera, and while recording a rule, Start over and Discard close the section (collapsed
// otherwise, so the bar grows smoothly); then ⋮, a short menu (Add a note,
// AI Assist mode, Speaker notes, Home, Settings, Quit: menuPop below); then the one strong button:
// Record, its count-in, Stop with the time. Every element is always in the markup, so app.js
// can update it in place (shared/morph.js). System audio and AI Assist mode's switch stay in
// the tray panel.
import { esc, keys, problems, clock } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { chooser } from '../panel/sources.js';
import { sourceChooser } from '../shared/source-chooser.js';
import { cameras } from './cameras.js';
import { canStart } from '../panel/tray-states.js';
import { PRESETS } from '../panel/practice.js';
import { micName } from './level.js';
import { counting, cancellable, STARTING } from './countdown.js';

// The tick on a chosen camera, as on a chosen screen (shared/source-chooser.js).
const tick = `<span class="rbp-tick" aria-hidden="true">${icon('check')}</span>`;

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
      attrs: `data-command="${paused ? 'resume' : 'pause'}" data-focus="pause"`,
      extra: 'first',
    });
  }
  const win = chosenWindow(s);
  const display =
    s.channels.displays.find((d) => d.id === s.sources.screen) || s.channels.displays[0];
  const name = win ? `${win.app} · ${win.title}` : display?.name || 'Display';
  const several =
    canStart(s) && (s.reselect || s.channels.displays.length > 1 || s.windows.supported);
  const open = chooser.current() === 'display';
  return /* HTML */ `<button
    class="rb on first" data-focus="bar-display"
    ${several ? `data-chooser="display" aria-expanded="${open}" aria-controls="source-chooser"` : 'disabled'}
    aria-label="${s.reselect ? 'Choose what to record' : `Recording ${esc(name)}${several ? '. Choose what to record' : ''}`}"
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
      ? `data-command="setSource" data-key="mic" data-value="${!on}" data-focus="source-mic" data-optimistic aria-pressed="${on}"`
      : `disabled aria-pressed="${on}"`
    : inRecording
      ? `data-command="setMuted" data-key="mic" data-value="${!muted}" data-focus="source-mic" data-optimistic aria-pressed="${on}"`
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
    attrs: `data-chooser="camera" aria-haspopup="dialog" aria-expanded="${chooser.current() === 'camera'}"`,
    on,
    off: !on,
  });
}

// The camera picture's shapes and sizes, as main/prefs.js takes them.
const SHAPES = [
  ['circle', 'Circle'],
  ['rounded', 'Rounded'],
  ['wide', 'Wide'],
  ['tall', 'Tall'],
];
const SIZES = [
  ['s', 'Small'],
  ['m', 'Medium'],
  ['l', 'Large'],
];

function cameraPosition(selected) {
  const corners = [
    ['top-left', 'Top left', 4.75, 5.75],
    ['top-right', 'Top right', 11.25, 5.75],
    ['bottom-left', 'Bottom left', 4.75, 10.25],
    ['bottom-right', 'Bottom right', 11.25, 10.25],
  ];
  const buttons = corners.map(([corner, label, cx, cy]) => /* HTML */ `
    <button type="button" class="rbp-pos-btn${selected === corner ? ' on' : ''}" data-cam-corner="${corner}"
      aria-label="${label}" title="${label}" aria-pressed="${selected === corner}" aria-describedby="cam-pos-keys">
      <svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2.2"/>
        <circle cx="${cx}" cy="${cy}" r="2" fill="currentColor" stroke="none"/>
      </svg>
    </button>`);
  return /* HTML */ `<div class="rbp-field-wrap">
    <div class="rbp-field">
      <span>Position</span>
      <span class="rbp-opts" role="group" aria-label="Position">${buttons.join('')}</span>
    </div>
    <p class="rbp-hint" id="cam-pos-keys">Arrows move · Shift moves further</p>
  </div>`;
}

// Which camera, or none. The one in use is ticked: the one chosen, or the system's own (the
// first) when none has been. While the camera is on, the picture's shape, size and mirroring
// too: everything the camera offers is here, on the bar, which is kept out of recordings (the
// picture's own window is recorded, so it opens this list rather than a menu of its own).
function cameraPop(s, docked) {
  const on = !!s.sources.camera;
  const p = s.prefs || {};
  const list = cameras();
  const chosen = list.some((c) => c.id === p.camDevice) ? p.camDevice : list[0]?.id;
  const row = (attrs, label, ticked) =>
    /* HTML */ `<button class="rbp-row ${ticked ? 'on' : ''}" ${attrs} aria-pressed="${ticked}">
      <span class="rbp-meta"><b>${esc(label)}</b></span>${ticked ? tick : ''}
    </button>`;
  const field = (key, name, choices) => /* HTML */ `<div class="rbp-field">
      <span>${name}</span
      ><span class="rbp-opts" role="group" aria-label="${name}"
        >${choices
          .map(
            ([value, label]) =>
              `<button class="${p[key] === value ? 'on' : ''}" data-cam-set="${key}" data-value="${value}" aria-pressed="${p[key] === value}">${label}</button>`,
          )
          .join('')}</span
      >
    </div>`;
  const looks = on
    ? `<hr class="rbp-rule" />${field('camShape', 'Shape', SHAPES)}${field('camSize', 'Size', SIZES)}
      ${docked ? cameraPosition(s.camCorner) : ''}${row(
        `data-cam-set="camMirror" data-value="${!p.camMirror}" data-focus="cam-mirror"`,
        'Mirror',
        !!p.camMirror,
      )}`
    : '';
  return /* HTML */ `<div class="rb-pop cams" role="dialog" aria-label="Camera" data-enter="cams" data-enter-kind="rb-pop">
    <div class="rbp-rows">
      ${
        list.map((c) => row(`data-camera="${esc(c.id)}"`, c.label, on && c.id === chosen)).join('') ||
        '<p class="rbp-none">No camera found.</p>'
      }${row('data-camera-off', 'Camera off', !on)}${looks}
    </div>
  </div>`;
}

// The ⋮ menu: what the menu-bar icon offers, for when that icon cannot be seen (a MacBook's
// notch can hide it), kept short. It is drawn here, in the bar's own window, and is not the
// system's menu: the system records its menus with the screen, and this window is kept out.
// It shows no shortcuts for Settings or Quit: the bar never has the keyboard. Like the app's
// other menus it is a list of buttons, not an ARIA menu (shared/menus.js): Tab moves through
// it, and so do the arrow keys (controller.js). A ticked row is pressed.
function menuPop(s, { live, notesOpen }) {
  const assist = s.practice; // only with an engine that has AI Assist mode
  const row = (attrs, label, { ticked, hint = '', disabled = false } = {}) =>
    /* HTML */ `<button
      class="rbp-row"
      ${ticked === undefined ? '' : `aria-pressed="${ticked}"`}
      ${attrs}
      ${disabled ? 'disabled' : ''}
    >
      <span class="rbp-meta"><b>${label}</b></span>${hint ? `<kbd>${hint}</kbd>` : ''}${ticked ? tick : ''}
    </button>`;
  const rule = '<hr class="rbp-rule" />';
  return /* HTML */ `<div class="rb-pop menu" role="group" aria-label="More" data-enter="menu" data-enter-kind="rb-pop">
    <div class="rbp-rows">
      ${live ? row('data-menu="note"', 'Add a note…', { hint: keys.mark }) : ''}${
        assist
          ? // For the next recording: chosen before it starts.
            row('data-menu="assist"', 'AI Assist mode…', { ticked: !!assist.on, disabled: !canStart(s) })
          : ''
      }${row('data-menu="notes"', 'Speaker notes', { ticked: notesOpen })}${rule}${row(
        'data-ui="open-main" data-view="home"',
        'Open Home',
      )}${row('data-ui="open-main" data-view="settings"', 'Settings…')}${rule}${row('data-ui="quit"', 'Quit Record.md')}
    </div>
  </div>`;
}

// AI Assist mode before a recording, as the tray panel has it: the switch, then the goal and
// the presets once it is on, so the bar alone is enough to set it up. The switch, the presets
// and the goal's typing are actions.js's, as in the panel.
function assistPop(s) {
  const { on, goal } = s.practice;
  return /* HTML */ `<div class="rb-pop assist" role="dialog" aria-label="AI Assist mode" data-enter="assist" data-enter-kind="rb-pop">
    <div class="rbp-switch">
      <span class="rbp-meta"><b>AI Assist mode</b><small>Live tips, only you see them</small></span>
      <button class="tgl" role="switch" aria-checked="${on}" data-practice="${!on}" data-focus="practice" aria-label="AI Assist mode"></button>
    </div>
    ${
      on
        ? /* HTML */ `<input
            class="field rbp-goal"
            data-practice-goal
            data-focus="assist-goal"
            maxlength="500"
            placeholder="Your goal, for example: 60 seconds, hook early"
            aria-label="Your goal"
            value="${esc(goal)}"
          />
          <div class="practice-presets rbp-presets" role="group" aria-label="Goal presets">
            ${PRESETS.map(
              ([name, text], index) =>
                `<button class="chip ${goal === text ? 'on' : ''}" data-preset="${index}" aria-pressed="${goal === text}">${name}</button>`,
            ).join('')}
          </div>`
        : ''
    }
  </div>`;
}

// AI Assist mode, shown whenever it is on, lit, so the bar says so. Before a recording a press
// opens its goal and presets (assistPop); during one it works the live tips: mutes them while one shows, turns them back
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
      attrs: `data-chooser="assist" aria-haspopup="dialog" aria-expanded="${chooser.current() === 'assist'}"`,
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
    // What a press does changes with the tips; data-focus keeps the keyboard on it.
    attrs: `${attrs} data-focus="assist"`,
    on: !c.muted,
    off: !!c.muted,
    extra: `coach ${c.fresh ? 'fresh' : ''}`,
    inner: c.fresh ? '<span class="rb-fresh"></span>' : '',
  });
}

// What ends the recording early, at the end of the section, set apart by a rule: each asks
// first (askPop). Only while recording; collapsed otherwise.
function endings(live) {
  const open = chooser.current();
  const ask = (name, glyph, label, extra = '') =>
    button({
      glyph,
      label,
      attrs: `data-chooser="${name}" aria-haspopup="dialog" aria-expanded="${open === name}"`,
      extra: `ask ${extra}`,
      shown: live,
    });
  return `<span class="rb-div ${live ? '' : 'gone'}" aria-hidden="true"></span>${ask('restart', 'restart', 'Start over')}${ask('discard', 'trash', 'Discard', 'danger')}`;
}

// Asking before the recording is thrown away, in a card drawn in the bar's own window: a
// system dialog would be recorded. Keep recording comes first, as the app's other asks have
// it. controller.js points the card at its button.
const ASKS = {
  discard: {
    title: 'Discard this recording?',
    line: 'You can bring it back from Recordings for 7 days.',
    yes: 'Discard',
  },
  restart: {
    title: 'Start over?',
    line: 'This recording is discarded and a new one starts.',
    yes: 'Start over',
  },
};
function askPop(name) {
  const { title, line, yes } = ASKS[name];
  return /* HTML */ `<div
    class="rb-pop ask"
    role="alertdialog"
    aria-labelledby="rb-ask-title"
    aria-describedby="rb-ask-line"
    data-enter="ask-${name}"
    data-enter-kind="rb-pop"
  >
    <b id="rb-ask-title">${title}</b>
    <p id="rb-ask-line">${line}</p>
    <div class="rbp-ask-row">
      <button class="btn sm" data-confirm="keep">Keep recording</button
      ><button class="btn sm danger" data-confirm="${name}">${yes}</button>
    </div>
  </div>`;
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

function chooserPop(s) {
  return /* HTML */ `<div
    class="rb-pop"
    id="source-chooser"
    role="dialog"
    aria-label="Choose what to record"
    data-enter="pop"
    data-enter-kind="rb-pop"
  >
    ${sourceChooser(s, chooser.tab())}
  </div>`;
}

// Why Start is not available right now, in the bar's own words.
function blocker(s) {
  if (s.phase === 'stopped') return 'The last recording needs attention. Open Home from ⋮.';
  if (s.account.status !== 'signed-in') return 'Finish setup to start recording.';
  if (!s.permissions.screen) return 'Allow screen recording in System Settings to start.';
  if (s.sources.mic && !s.permissions.mic)
    return 'Allow the microphone in System Settings, or turn the mic off.';
  return '';
}

const MARK = `<span class="rb-mark" aria-hidden="true"><svg viewBox="150 126 284 228"><path d="M150 158H364V266H306L368 354H310L248 266H204V354H150Z M204 200H310V224H204Z" fill-rule="evenodd"/></svg><span class="rb-dot"></span></span>`;

// The one strong button: Record, its count-in, "Starting…", Stop with the running time, then
// "Stopping…" until the recording is handed over.
function go(s, { docked, live, starting, stopping, ready }) {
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
  // The chime still leaves time to cancel, until Start is sent.
  if (docked && starting && cancellable())
    return '<button class="rb-go counting" data-bar="start" data-focus="record" aria-label="Starting… Press to cancel"><span>Starting…</span></button>';
  const waiting = starting ? 'Starting…' : stopping ? 'Stopping…' : '';
  if (waiting)
    return `<button class="rb-go counting" disabled aria-label="${waiting}"><span>${waiting}</span></button>`;
  const n = counting();
  return /* HTML */ `<button
    class="rb-go ${n ? 'counting' : ''}"
    data-bar="start"
    data-focus="record"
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

// The speaker notes: a glass notepad of what the person wants to say. The floating bar's window
// and, while recording, the main window, whose title bar holds the docked bar, are kept out of
// recordings unless the controls are set to show in them; on Linux neither can be
// (main/bar-window.js, main/windows.js).
const pad = (text) => /* HTML */ `<section class="rb-pad" aria-label="Speaker notes">
  <header class="rb-pad-head">
    ${icon('private')}<span>Notes hidden in video</span
    ><button class="rb-pad-close" data-pad="close" aria-label="Close speaker notes">${icon('close')}</button>
  </header>
  <textarea
    data-speaker-notes
    data-focus="speaker-notes"
    maxlength="5000"
    placeholder="What you want to say. # starts a section."
    aria-label="Speaker notes"
  >${esc(text)}</textarea>
  <footer class="rb-pad-foot">Only you see this</footer>
</section>`;

// below: what shows beside the bar goes under it, when there is no room above. said: a short
// line saying what just happened. note: the moment a note is being written for, if one is.
// notes: whether the speaker notes are open. docked: drawn in the main window's title bar:
// no Close, and what shows beside it opens below.
export function recorderBar(s, { below = false, said = '', note = null, notes: notesOpen = false, docked = false } = {}) {
  const live = ['recording', 'paused'].includes(s.phase);
  const starting = s.phase === 'starting' || counting() === STARTING;
  const ready = canStart(s);
  // The recorder is closing the recording, or has not yet handed it over.
  const stopping = s.phase === 'stopping' || (s.phase === 'saving' && !ready);
  const blocked = live || starting || stopping ? '' : blocker(s);
  // The screen chooser is for before a recording; the camera's list and the menu are there
  // during one too.
  const popped = starting ? null : chooser.current();
  const pop =
    live && ASKS[popped]
      ? askPop(popped)
      : popped === 'camera'
      ? cameraPop(s, docked)
      : popped === 'menu'
        ? menuPop(s, { live, notesOpen })
        : popped === 'assist' && !live && s.practice
          ? assistPop(s)
        : popped === 'display' && !live
          ? chooserPop(s)
          : '';
  // Docked, the window shows notices itself.
  const notes = docked ? '' : problems(s, { inPlace: true });
  // Beside the bar: a note being written, what just happened, or what stops a start.
  const tip = blocked
    ? `<p class="rb-tip warn" role="status">${esc(blocked)}</p>`
    : said
      ? `<p class="rb-tip said" role="status" data-enter="${esc(said)}" data-enter-kind="rb-said">${esc(said)}</p>`
      : '';
  const writing = live && note !== null ? noteField(note) : '';
  const padOpen = notesOpen ? pad(s.prefs?.speakerNotes || '') : '';
  const beside = `${notes ? `<div class="rb-notes">${notes}</div>` : ''}${padOpen}${pop}${writing}${tip}`;
  const bar = /* HTML */ `<div
    class="rbar"
    role="group"
    aria-label="${live ? 'Recording' : 'New recording'}"
  >
    ${
      docked
        ? ''
        : button({
            glyph: 'close',
            label: live ? 'Hide the controls' : 'Close',
            tip: live ? 'Hide' : 'Close',
            attrs: `data-bar="close" ${starting ? 'disabled' : ''}`,
          })
    }<span class="rb-well" role="group" aria-label="${live ? 'Recording controls' : 'What to record'}" ${starting ? 'inert' : ''}
      >${first(s, live)}${mic(s, live)}${camera(s)}${assist(s, live)}${button({
        glyph: 'window',
        label: s.windowHidden ? 'Show window' : 'Hide window',
        tip: s.windowHidden ? 'Show window' : 'Hide window',
        attrs: `data-command="setWindowHidden" data-flag="${!s.windowHidden}" data-focus="hide-window"`,
        off: !!s.windowHidden,
        shown: live && !!s.sources.window,
      })}${endings(live)}</span
    >${button({
      glyph: 'more',
      label: 'More',
      tip: 'More',
      attrs: `data-chooser="menu" aria-expanded="${popped === 'menu'}"`,
    })}${go(s, { docked, live, starting, stopping, ready: ready && !blocked && !s.reselect })}
  </div>`;
  if (docked)
    return /* HTML */ `<div class="rb-dock nodrag" aria-label="Record.md">
      ${bar}<div class="rb-dock-beside">${beside}</div>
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
    chooser.dismiss(root, render);
  };
  if (!pop || matchMedia('(prefers-reduced-motion: reduce)').matches) return close();
  if (folding) return;
  folding = setTimeout(() => {
    pop.classList.add('closing');
    folding = setTimeout(close, 170);
  }, wait);
}

// Another chooser opening while one folds: the fold is called off, or it would close the new
// one, which is drawn in the same place (morph keeps the element and its 'closing').
export function stopFolding(root) {
  if (!folding) return;
  clearTimeout(folding);
  folding = 0;
  root.querySelector('.rb-pop')?.classList.remove('closing');
}
