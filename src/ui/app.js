import { bindThumbnails } from './shared/thumbnail.js';
import { clock } from './shared/dom.js';
import { panel } from './panel/panel.js';
import { createOnboarding } from './onboarding/index.js';
import { workspace } from './workspace/workspace.js';
import { control } from './control/control.js';
import { coachCard } from './control/coach.js';
import { mountCamera } from './camera/bubble.js';
import { releasePlayer, mountPlayer, setPreview } from './workspace/player.js';
import { focusPreview, RAMP } from './workspace/make-focus.js';
import { playable } from './workspace/versions.js';
import { freshCaption, freshLook } from './workspace/make-look.js';
import { bindActions } from './actions.js';
import { motion as animate } from './shared/motion.js';
import { recorderBar, outline } from './bar/bar.js';
import { listen, stop as stopListening } from './bar/level.js';
import { chooser } from './panel/sources.js';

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
let state = null,
  shape = '',
  view = location.hash.slice(1) || 'home', // 'home' | 'recordings' | 'recording/<id>' | 'settings'
  previous = 'home', // where Settings goes back to
  drawn = '', // the view the page was last drawn for
  activeId = null,
  browse = { filter: 'all', order: 'newest' }, // how Recordings is being looked at
  tab = 'summary'; // the open recording's tab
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
});
const page = freshPage();
// Onboarding runs its own flow; the panel and workspace share the renderer below.
const firstRun = surface === 'onboarding' ? createOnboarding(root) : null;
// The camera picture is put up once and never redrawn, so the camera stays open.
const cameraView = surface === 'camera' ? mountCamera(root) : null;

let redrawAfterFullScreen = false;
// The recorder bar: whether it is on screen, and until when it is arriving. A redraw while
// it arrives would restart its entrance, so it waits for the end of it.
let barShown = false;
// The bar's window is exactly the size of what it shows, whenever that changes.
const barSizer = new ResizeObserver(([entry]) => {
  const box = entry?.target.getBoundingClientRect();
  if (box)
    window.bloom.ui('bar-size', {
      width: Math.ceil(box.width),
      height: Math.ceil(box.height),
    });
});
let arrivingUntil = 0;
let arrivalWait = 0;
function render(force = false) {
  if (!state) return;
  if (surface === 'recorder' && Date.now() < arrivingUntil) {
    clearTimeout(arrivalWait);
    arrivalWait = setTimeout(() => render(force), arrivingUntil - Date.now());
    return;
  }
  // A redraw would take the video out of full screen; it waits until full screen ends.
  if (document.fullscreenElement) {
    redrawAfterFullScreen = true;
    return;
  }
  const next = JSON.stringify({
    ...state,
    elapsed: 0,
    view,
    activeId,
    browse,
    tab,
    page,
  });
  if (force || next !== shape) {
    const focused = root.contains(document.activeElement)
      ? document.activeElement
      : null;
    const focusKey = focused?.dataset.focus;
    // A button is found again by what it is: its data attributes, which say what it does.
    const sameAs = (el) => JSON.stringify(Object.entries(el.dataset).sort());
    const focusLike =
      focused && !focusKey && Object.keys(focused.dataset).length
        ? [focused.tagName, sameAs(focused)]
        : null;
    // Columns that scroll by themselves are put back where they were.
    const scrolls = new Map(
      [...root.querySelectorAll('[data-scroll]')].map((el) => [
        el.dataset.scroll,
        el.scrollTop,
      ]),
    );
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
    root.innerHTML =
      surface === 'panel'
        ? panel(state)
        : surface === 'recorder'
          ? recorderBar(state, { floating: true })
          : surface === 'outline'
            ? outline(state)
            : surface === 'control'
          ? control(state)
          : surface === 'coach'
            ? coachCard(state)
            : workspace(state, route(), browse, tab, page);
    for (const el of root.querySelectorAll('details[data-keep]'))
      if (opened.includes(el.dataset.keep)) el.open = true;
    if (note !== undefined && root.querySelector('input[name="note"]'))
      root.querySelector('input[name="note"]').value = note;
    if (focusKey) {
      const target = [...root.querySelectorAll('[data-focus]')].find(
        (el) => el.dataset.focus === focusKey,
      );
      // A field being typed in keeps what was typed.
      if (target && focusValue !== undefined && 'value' in target)
        target.value = focusValue;
      target?.focus();
      if (range && target?.setSelectionRange && target.type !== 'number')
        target.setSelectionRange(...range);
    }
    if (focusLike)
      [...root.querySelectorAll(focusLike[0])]
        .find((el) => sameAs(el) === focusLike[1])
        ?.focus({ preventScroll: true });
    if (drawn === view)
      for (const el of root.querySelectorAll('[data-scroll]'))
        el.scrollTop = scrolls.get(el.dataset.scroll) || 0;
    animate(root);
    shape = next;
    drawn = view;
    if (scrolled) root.querySelector('.view')?.scrollTo(0, scrolled);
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
    // The floating control's window is exactly as tall as its buttons.
    if (surface === 'control')
      window.bloom.ui('float-size', {
        height: (root.firstElementChild?.offsetHeight || 0) + 8,
      });
    if (surface === 'recorder') {
      // Its controls come in one after another; the window is exactly the size of the bar.
      root
        .querySelectorAll('.rbar > *')
        .forEach((el, index) => el.style.setProperty('--i', index));
      const stack = root.querySelector('.rb-stack');
      barSizer.disconnect();
      if (stack) barSizer.observe(stack);
    }
    if (surface === 'panel') {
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
  }
  for (const node of root.querySelectorAll('[data-clock]'))
    node.textContent = clock(state.elapsed);
}

const route = () => {
  const [place, id] = view.split('/');
  return { place, id: id || activeId };
};

function go(name) {
  if (name === 'back') name = previous;
  if (name !== 'settings') previous = name;
  view = name;
  const [, id] = name.split('/');
  if (id) {
    // A recording that is opened, as against one already on screen, starts in Watch on
    // its original with the usual choices.
    // Coming back from Settings is not opening it again.
    if (id !== activeId || (drawn !== name && drawn !== 'settings'))
      Object.assign(page, freshPage());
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
  render,
});
// The bar is told when it is shown and hidden: it arrives each time, and listens to the
// microphone only while it is on screen.
function barView(name) {
  if (name === 'bar-shown') {
    barShown = true;
    root.classList.remove('leaving');
    chooser.close();
    render(true);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      root.classList.remove('arriving');
      void root.offsetWidth; // play the entrance again
      root.classList.add('arriving');
      arrivingUntil = Date.now() + 420;
      setTimeout(() => root.classList.remove('arriving'), 460);
    }
    if (state?.sources.mic && state.permissions?.mic !== false)
      listen(() => render(true));
  }
  if (name === 'bar-hidden') {
    barShown = false;
    stopListening();
    chooser.close();
    root.classList.remove('leaving', 'arriving');
  }
}
window.bloom.onView(surface === 'recorder' ? barView : go);
if (surface === 'recorder')
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (chooser.isOpen()) {
      chooser.close();
      render(true);
    } else root.querySelector('[data-bar="close"]')?.click();
  });
const receive = (next) => {
  if (!next) return;
  if (firstRun) return firstRun.receive(next);
  if (cameraView) return cameraView.receive(next);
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
  // The level follows the microphone switch while the bar is up.
  if (surface === 'recorder' && barShown) {
    if (next.sources.mic) listen(() => render(true));
    else stopListening();
  }
  render();
};
window.bloom.onState(receive);
window.bloom.getState().then((s) => {
  receive(s);
  window.bloom.ui('main-ready');
});
// Devices and recordings change outside this window. The tray panel re-reads its sources
// and the main window its library each time they come forward, at most every 15 s and only
// between recordings. That is why neither has a Refresh button.
let refreshedAt = 0;
if (['panel', 'workspace'].includes(surface))
  window.addEventListener('focus', () => {
    const between = state && ['idle', 'finished'].includes(state.phase);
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
