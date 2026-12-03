// The recorder bar's own behaviour, apart from drawing it (bar.js): its buttons, the chooser,
// arriving and leaving, the count-in, the microphone level's life and the chooser's pictures.
// app.js creates one for the bar's window and passes it what main says and each new state.
// Its click listener runs before the shared one in actions.js and stops there for the chooser,
// so that is handled once, here. The bar's window never takes focus (main/bar-window.js), so
// there are no keys to handle: everything is done with the pointer.
import { chooser } from '../panel/sources.js';
import { foldChooser } from './bar.js';
import { listen, stop as stopListening } from './level.js';
import { countIn, counting, cancelCount, endCount, STARTING } from './countdown.js';
import { chime, CHIME_MS } from './chime.js';
import { bindBarPointer } from './pointer.js';
import { loadPreviews } from './previews.js';
import { loadCameras } from './cameras.js';

// Phases in which the microphone is the recorder's and the bar shows the recording's controls.
const BUSY = ['starting', 'recording', 'paused', 'stopping'];
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// state(): the latest app state. render(force): redraw the bar.
export function createBarController(root, { state, render }) {
  let shown = false;
  // Where the capsule's centre is in the window, from its top (main/bar-window.js): the
  // middle, except near the top of the screen, where the window can go no higher.
  let barY = 440;
  // What shows beside the bar needs this much room above it; otherwise it goes below.
  const ROOM = 400;
  let windowsShown = ''; // the open windows the chooser's pictures were asked for
  const redraw = () => render(true);
  let dragging = false; // while dragged, what shows beside the bar does not change sides
  const busy = () => BUSY.includes(state()?.phase);

  // The level is heard only while the bar is up between recordings with the microphone on
  // and allowed, and never in an automated run (livePreviews) or once the count is done.
  function syncLevel() {
    const s = state();
    const wanted =
      shown &&
      !!s?.livePreviews &&
      s.sources.mic &&
      s.permissions?.mic !== false &&
      !busy() &&
      counting() !== STARTING;
    if (wanted) listen(redraw);
    else stopListening();
  }
  // A count that moves or ends: the bar is redrawn, and the level follows.
  const counted = () => {
    redraw();
    syncLevel();
  };

  // name: 'display' (what to record) or 'camera' (which camera, or none).
  function openChooser(name) {
    chooser.close();
    chooser.toggle(name);
    if (name === 'camera') loadCameras(redraw);
    else {
      // It opens on what is being recorded now, with fresh windows and their pictures.
      chooser.show(state()?.sources.window ? 'windows' : 'displays');
      window.bloom.command('refreshWindows');
      loadPreviews(redraw);
    }
    redraw();
  }
  // wait: how long a pick stays lit before the chooser folds away.
  function closeChooser(wait = 0) {
    if (chooser.isOpen()) foldChooser(root, render, wait);
  }

  // Closing lets the bar slide away first.
  function close() {
    endCount(); // a count must not start a recording behind a bar that has gone
    const gone = () => window.bloom.ui('bar-close');
    if (reduced()) return gone();
    root.classList.add('leaving');
    setTimeout(gone, 150);
  }
  // Record counts in on its own button, chimes (unless Settings turned it off) and starts;
  // the bar stays as the recording's controls. Pressed during the count, it stops the count.
  function record() {
    if (cancelCount(counted)) return;
    countIn(counted, {
      chime() {
        stopListening(); // the microphone is the recorder's from here
        if (state()?.prefs?.startChime === false) return 0;
        chime();
        return CHIME_MS;
      },
      start: () => window.bloom.command('start'),
    });
  }

  bindBarPointer(root, {
    // Dragging folds the chooser; once dropped the bar is redrawn, as what shows beside it
    // may now belong on its other side.
    dragStart() {
      dragging = true;
      closeChooser();
    },
    dragEnd() {
      dragging = false;
      redraw();
    },
  });

  root.addEventListener(
    'click',
    (event) => {
      const target = event.target.closest('button');
      if (!target || target.disabled) return;
      const { bar, chooser: opens, pick, id, camera, cameraOff } = target.dataset;
      if (bar === 'close') close();
      if (bar === 'menu') {
        closeChooser();
        window.bloom.ui('bar-menu');
      }
      if (bar === 'start') record();
      if (opens) {
        if (chooser.current() === opens) closeChooser();
        else openChooser(opens);
      }
      // A camera turns the picture on with that camera; "Camera off" takes it away.
      if (camera !== undefined) window.bloom.ui('camera-pick', { id: camera });
      if (cameraOff !== undefined) window.bloom.command('setCamera', { value: false });
      if (camera !== undefined || cameraOff !== undefined) closeChooser(350);
      if (pick) {
        if (pick === 'window') window.bloom.command('chooseWindow', { id });
        else window.bloom.command('setSource', { key: pick, value: id });
        closeChooser(550); // the choice lights first
      }
      if (opens || pick) event.stopPropagation(); // not for actions.js as well
    },
    true,
  );

  return {
    // Whether what shows beside the bar goes under it.
    below: () => barY < ROOM,
    // What main says about the window: 'shown' each time it appears, 'hidden' when it goes,
    // and 'at' with where the capsule sits in it.
    message({ type, x, y }) {
      if (type === 'at') {
        barY = y;
        root.style.setProperty('--bar-x', `${x}px`);
        root.style.setProperty('--bar-y', `${y}px`);
        if (!dragging) redraw();
      }
      if (type === 'shown') {
        shown = true;
        redraw();
        if (!reduced()) {
          root.classList.remove('arriving');
          void root.offsetWidth; // play the entrance again
          root.classList.add('arriving');
          setTimeout(() => root.classList.remove('arriving'), 460);
        }
        syncLevel();
      }
      // Hidden, the page is left at rest, so nothing stale shows when it next appears.
      if (type === 'hidden') {
        shown = false;
        endCount();
        chooser.close();
        root.classList.remove('leaving', 'arriving');
        root.querySelector('.is-hover')?.classList.remove('is-hover');
        syncLevel();
        redraw();
        window.bloom.ui('bar-hidden'); // main lets the chooser's pictures go
      }
    },
    // Called with each new state, before it is drawn.
    stateChanged() {
      const s = state();
      if (busy()) {
        // The recording began: the button is Stop now, and the screen chooser has gone.
        endCount();
        if (chooser.current() === 'display') chooser.close();
      }
      // A start that was refused: the reason shows, so the button comes back with it.
      if (s.problem && counting() === STARTING) endCount();
      syncLevel();
      // New windows while the chooser is open: their pictures are asked for.
      const windows = s.windows.list.map((w) => w.id).join();
      if (chooser.isOpen() && windows !== windowsShown) {
        windowsShown = windows;
        loadPreviews(redraw);
      }
    },
  };
}
