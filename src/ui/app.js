import { bindThumbnails } from './shared/thumbnail.js';
import { clock } from './shared/dom.js';
import { panel } from './panel/panel.js';
import { createOnboarding } from './onboarding/index.js';
import { workspace } from './workspace/workspace.js';
import { coachCard } from './control/coach.js';
import { cornerCard } from './card/card.js';
import { mountCamera } from './camera/bubble.js';
import { releasePlayer, mountPlayer, setPreview } from './workspace/player.js';
import { focusPreview, RAMP } from './workspace/make-focus.js';
import { playable } from './workspace/versions.js';
import { freshCaption, freshLook } from './workspace/make-look.js';
import { bindActions } from './actions.js';
import { motion as animate } from './shared/motion.js';
import { recorderBar } from './bar/bar.js';
import { createBarController } from './bar/controller.js';
import { canStart } from './panel/tray-states.js';
import { morph } from './shared/morph.js';
import { redrawHeld } from './shared/drag-hold.js';
import { watchStatus } from './shared/announce.js';
import { resetGoal, typedGoal } from './shared/typed-goal.js';
import { shapeKey, readingsKey } from './shared/shape.js';
import { readings as coachReadings } from './panel/practice.js';
import { land, menuOf } from './shared/landing.js';
import { focusMark, findAgain } from './shared/keep-focus.js';

// Which system draws the windows: Windows and Linux get small adjustments (shared/platform.css).
const platform = globalThis.navigator?.platform || '';
document.documentElement.dataset.os = /Mac/i.test(platform)
  ? 'mac'
  : /Win/i.test(platform)
    ? 'win'
    : 'linux';
const root = document.querySelector('#root');
bindThumbnails(root);
const surface =
  new URLSearchParams(location.search).get('surface') || 'workspace';
document.body.className = surface;
// Settings can be opened at one of its sections: 'settings/<section>' (the menu's AI Apps…).
const [startView, startSection] = (location.hash.slice(1) || 'home').split('/');
let focusFirst = false; // the tray panel's first control takes the keyboard once drawn
let state = null,
  drawnRest = '', // the last drawing's shape, leaving out AI Assist's goal
  shape = '',
  drawnReadings = '', // AI Assist's live readings as the tray panel last showed them
  anchor = startView === 'settings' ? startSection || null : null, // the section to bring into view
  view = startView === 'settings' ? 'settings' : location.hash.slice(1) || 'home', // 'home' | 'recordings' | 'recording/<id>' | 'settings'
  previous = 'home', // where Settings goes back to
  drawn = '', // the view the page was last drawn for
  activeId = null,
  browse = { filter: 'all', order: 'newest' }, // how Recordings is being looked at
  tab = 'summary', // the open recording's tab
  landing = null; // a view just gone to (go): { record } when it is back from that recording
// The open recording's page: Watch or Make, what is playing, and the Make choices.
const freshPage = () => ({
  mode: 'watch', // 'watch' | 'make'
  playing: 'original', // or a version's id
  recipe: 'walkthrough', // where the choices started; see RECIPES in make.js
  open: 'cut', // the Make section that is open, or null
  kept: [], // where the cuts the person chose to keep start
  selected: null, // the cut whose card is open
  caption: freshCaption(), // how subtitles look
  look: freshLook(), // the frame and crop
  cropping: null, // the crop being drawn, until Done
  zooms: [], // Focus: zooms, each a stretch and a place
  hides: [], // Focus: parts of the screen to blur
  focus: null, // the zoom or hidden part that is open
  tool: null, // the Zoom or Hide tool, while one is chosen
  manual: [], // stretches the person cut: { id, from, to }
  trim: null, // { from, to }: what the version keeps of the start and the end
  panel: 'edit', // the Make column: 'edit' (the cards) or 'agent'
  agentDraft: '', // what is typed in the Agent box
  agentSkip: [], // rows of the plan left out
  agentUndo: null, // what the last applied plan changed, for Undo
  choices: {
    silences: true,
    subtitles: true,
    title: true,
    chapters: true,
    end: false,
  },
  titleText: null, // the title's words; null means the recording's title
  titleStyle: 'over', // 'over' | 'card' | 'third'
  endText: '', // the end card's words
  turn: null, // Turn into: the kind open, or null for the list
});
const page = freshPage();
// Onboarding runs its own flow; the panel and workspace share the renderer below.
const firstRun = surface === 'onboarding' ? createOnboarding(root) : null;
// The camera picture is put up once and never redrawn, so the camera stays open.
const cameraView = surface === 'camera' ? mountCamera(root) : null;

// The surfaces redrawn whole say their status text from the page's announcer; the recorder
// bar is updated in place, so its own regions keep working.
const sayStatus = surface === 'recorder' ? null : watchStatus();

let redrawAfterFullScreen = false;
// The docked controls' place on screen, said to main whenever it changes (main/windows.js).
let dockAt = '';
function reportDock() {
  const box = root.querySelector('.rb-dock .rbar')?.getBoundingClientRect();
  if (!box) return;
  const at = { x: box.left, y: box.top, width: box.width, height: box.height };
  const key = JSON.stringify(at);
  if (key === dockAt) return;
  dockAt = key;
  window.bloom.ui('dock-slot', at);
}
if (surface === 'workspace') window.addEventListener('resize', () => reportDock());

function render(force = false) {
  if (!state) return;
  // A redraw would take the video out of full screen; it waits until full screen ends.
  if (document.fullscreenElement) {
    redrawAfterFullScreen = true;
    return;
  }
  const shapeOf = (s) => shapeKey(surface, s, { view, activeId, browse, tab, page });
  const next = shapeOf(state);
  const readings = surface === 'panel' ? readingsKey(state) : '';
  // A keystroke in AI Assist's goal comes back as a state with only the goal changed: the field
  // already shows it, so the presets are brought up to date and nothing is redrawn under it.
  const rest = state.practice
    ? shapeOf({ ...state, practice: { ...state.practice, goal: '' } })
    : next;
  if (
    !force &&
    next !== shape &&
    rest === drawnRest &&
    surface !== 'recorder' &&
    typedGoal(root, state.practice?.goal)
  )
    shape = next;
  // A drag in Make draws the page itself when it is let go (shared/drag-hold.js).
  if ((force || next !== shape) && !redrawHeld()) {
    const focused = root.contains(document.activeElement)
      ? document.activeElement
      : null;
    // Found again after the redraw (shared/keep-focus.js).
    const mark = focusMark(focused);
    // Columns that scroll by themselves are put back where they were.
    const scrolls = new Map(
      [...root.querySelectorAll('[data-scroll]')].map((el) => [
        el.dataset.scroll,
        el.scrollTop,
      ]),
    );
    // A menu the keyboard was in: a choice in it may redraw the page with the menu closed.
    const menu = menuOf(root, focused);
    const focusValue = focused?.value;
    const range =
      focused?.selectionStart !== undefined
        ? [focused.selectionStart, focused.selectionEnd]
        : null;
    const note = root.querySelector('input[name="note"]')?.value;
    // A redraw of the same page keeps its scroll position.
    const scrolled =
      drawn === view ? root.querySelector('.view')?.scrollTop : 0;
    // An explanation someone has opened stays open through a redraw.
    const opened = [...root.querySelectorAll('details[open][data-keep]')].map(
      (el) => el.dataset.keep,
    );
    releasePlayer();
    // The floating bars are updated in place, so a change does not replay their entrance.
    if (surface === 'recorder') morph(root, recorderBar(state, bar.options()));
    else root.innerHTML =
      surface === 'panel'
        ? panel(state)
        : surface === 'coach'
            ? coachCard(state)
            : surface === 'card'
              ? cornerCard(state)
            : workspace(
                state,
                route(),
                browse,
                tab,
                page,
                dock ? recorderBar(state, dock.options()) : '',
              );
    for (const el of root.querySelectorAll('details[data-keep]'))
      if (opened.includes(el.dataset.keep)) el.open = true;
    if (note !== undefined && root.querySelector('input[name="note"]'))
      root.querySelector('input[name="note"]').value = note;
    dock?.drawn();
    const target = findAgain(root, mark);
    if (mark?.key) {
      // A field being typed in keeps what was typed; a switch has nothing typed.
      if (target && focusValue !== undefined && 'value' in target && target.tagName !== 'BUTTON')
        target.value = focusValue;
      target?.focus();
      if (range && target?.setSelectionRange && target.type !== 'number')
        target.setSelectionRange(...range);
    } else target?.focus({ preventScroll: true });
    land(root, { landing, focused, menu });
    landing = null;
    if (drawn === view)
      for (const el of root.querySelectorAll('[data-scroll]'))
        el.scrollTop = scrolls.get(el.dataset.scroll) || 0;
    animate(root);
    sayStatus?.(root);
    shape = next;
    drawnRest = rest;
    drawn = view;
    if (scrolled) root.querySelector('.view')?.scrollTo(0, scrolled);
    if (anchor && view === 'settings') {
      root.querySelector(`[data-section="${anchor}"]`)?.scrollIntoView({ block: 'start' });
      anchor = null;
    }
    // The video is put back on a recording's page, and let go anywhere else. What plays
    // is the recording or the version of it being watched.
    const open =
      route().place === 'recording' && surface === 'workspace'
        ? state.recordings.find((r) => r.id === activeId) ||
          state.browsing?.recordings.find((r) => r.id === activeId)
        : null;
    // In Make the original plays, zooming and blurring as the version will.
    setPreview(
      open && page.mode === 'make' ? { ...focusPreview(page), ramp: RAMP } : null,
    );
    mountPlayer(open ? playable(open, page) : null);
    // Where the docked controls are, so the floating bar can glide to and from them.
    if (dock) reportDock();
    // The recorder bar's controls come in one after another.
    if (surface === 'recorder') {
      root
        .querySelectorAll('.rbar > *')
        .forEach((el, index) => el.style.setProperty('--i', index));
      bar.drawn();
    }
    drawnReadings = readings;
    if (surface === 'panel') reportPanelHeight();
    if (focusFirst) firstControl();
  } else if (readings !== drawnReadings && !redrawHeld()) {
    // Only AI Assist's readings changed: the tray panel puts them in place of the old ones.
    const shown = root.querySelector('.coach-metrics');
    if (shown && state.coach) shown.outerHTML = coachReadings(state.coach);
    drawnReadings = readings;
    reportPanelHeight();
  }
  showClock();
}

function showClock() {
  for (const node of root.querySelectorAll('[data-clock]'))
    node.textContent = clock(state.elapsed);
}

function reportPanelHeight() {
  const header = root.querySelector('.ph'),
    body = root.querySelector('.pb'),
    footer = root.querySelector('.pf');
  window.bloom.ui('panel-height', {
    height: Math.min(
      640,
      (header?.offsetHeight || 0) +
        (body?.scrollHeight || 0) +
        (footer?.offsetHeight || 0) +
        4,
    ),
  });
}

const route = () => {
  const [place, id] = view.split('/');
  return { place, id: id || activeId };
};

function go(name) {
  const from = route();
  landing = from.place === 'recording' && from.id ? { record: from.id } : {};
  if (name === 'back') name = previous;
  if (name.startsWith('settings/')) {
    anchor = name.split('/')[1] || null;
    name = 'settings';
  }
  // 'recording/<id>/make' opens a recording straight in Make (the corner card's Make).
  const [, id, mode] = name.split('/');
  if (id) name = `recording/${id}`;
  if (name !== 'settings') previous = name;
  view = name;
  if (id) {
    // A recording that is opened, as against one already on screen, starts in Watch on
    // its original with the usual choices.
    // Coming back from Settings is not opening it again.
    if (id !== activeId || (drawn !== name && drawn !== 'settings'))
      Object.assign(page, freshPage());
    if (mode === 'make') page.mode = 'make';
    activeId = id;
    window.bloom.command('openRecording', { id });
  }
  render(true);
}
bindActions(root, {
  state: () => state,
  browse,
  go,
  setTab(name) {
    tab = name;
    render(true);
  },
  page,
  activeId: () => activeId,
  onRecording: () => surface === 'workspace' && route().place === 'recording',
  render,
  closeOnEscape: surface === 'panel',
});
// The recorder bar's window has its own controller, and so do its controls docked in the main
// window's title bar; every window but the bar's takes a view to go to.
const bar =
  surface === 'recorder'
    ? createBarController(root, { state: () => state, render })
    : null;
const dock =
  surface === 'workspace'
    ? createBarController(root, { state: () => state, render, docked: true })
    : null;
// Opened with its shortcut, the tray panel puts the keyboard on its first control, past Open
// Home in its header: what to record, or Stop. Once drawn, if it is not yet (focusFirst).
function firstControl() {
  focusFirst = !state;
  if (focusFirst) return;
  const body = root.querySelector('.pb') || root;
  const first = [...body.querySelectorAll('button, input, [tabindex="0"]')].find(
    (el) => !el.disabled && !el.closest('[hidden], [inert], [aria-hidden="true"]'),
  );
  first?.focus();
}
if (bar) window.bloom.onBar(bar.message);
else
  window.bloom.onView((name) =>
    surface === 'panel' && name === 'first-control' ? firstControl() : go(name),
  );
if (dock) window.bloom.onBar(dock.message);
const receive = (next) => {
  if (!next) return;
  if (firstRun) return firstRun.receive(next);
  if (cameraView) return cameraView.receive(next);
  // The corner card is told about its one recording, and the tip card about the coach, and
  // nothing else.
  if (surface === 'card' || surface === 'coach') {
    state = next;
    return render();
  }
  if (state && state.practiceRevision !== next.practiceRevision) resetGoal(root);
  // A version that has just been made: back to Watch, with it playing.
  const made = (s) =>
    s?.recordings.find((r) => r.id === activeId)?.making || null;
  if (
    made(state)?.status === 'working' &&
    made(next)?.status === 'ready' &&
    route().place === 'recording'
  ) {
    page.mode = 'watch';
    page.playing = made(next).version;
  }
  // A take joined or let go changes the video Make works on: what was placed after the
  // take's start belonged to the other video, so it goes.
  const takeOf = (s) => s?.recordings.find((r) => r.id === activeId)?.take;
  const was = takeOf(state);
  const now = takeOf(next);
  const shown = (t) => (t?.status === 'ready' ? t.videoId : null);
  if (state && shown(was) !== shown(now)) {
    const from = (now || was)?.from ?? 0;
    const before = (list) => list.filter((item) => item.to <= from);
    page.manual = before(page.manual);
    page.zooms = before(page.zooms);
    page.hides = before(page.hides);
    page.kept = page.kept.filter((at) => at < from);
    page.trim = null;
    page.focus = null;
    page.selected = null;
  }
  state = next;
  bar?.stateChanged();
  dock?.stateChanged();
  render();
};
window.bloom.onState(receive);
// Once a second while recording, the time alone (main/state.js). Only the clocks change, as
// when the whole state came with it: the time is never part of a page's shape.
window.bloom.onElapsed?.((elapsed) => {
  if (!state || firstRun || cameraView || surface === 'card') return;
  state = { ...state, elapsed };
  bar?.stateChanged();
  dock?.stateChanged();
  if (document.fullscreenElement) {
    redrawAfterFullScreen = true;
    return;
  }
  showClock();
});
window.bloom.getState().then((s) => {
  receive(s);
  window.bloom.ui('main-ready');
});
// Devices and recordings change outside this window. The tray panel re-reads its sources
// and the main window its library each time they come forward, at most every 15 s and only
// whenever a recording may start. That is why neither has a Refresh button.
let refreshedAt = 0;
if (['panel', 'workspace'].includes(surface))
  window.addEventListener('focus', () => {
    const between = state && canStart(state);
    if (
      !between ||
      state.account.status !== 'signed-in' ||
      Date.now() - refreshedAt < 15000
    )
      return;
    refreshedAt = Date.now();
    window.bloom.command(surface === 'panel' ? 'checkConnection' : 'refresh');
  });
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const syncMotion = () =>
  window.bloom.ui('reduced-motion', { value: motion.matches });
motion.addEventListener('change', syncMotion);
syncMotion();
window.addEventListener('beforeunload', releasePlayer);
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement || !redrawAfterFullScreen) return;
  redrawAfterFullScreen = false;
  render(true);
});
