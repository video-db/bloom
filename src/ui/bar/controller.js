// The recorder bar's own behaviour, apart from drawing it (bar.js): its buttons, the chooser,
// arriving and leaving, Esc, the count-in, the microphone level's life and the chooser's
// pictures. app.js creates one for the bar's window and passes it what main says and each new
// state. Its listeners run before the shared ones in actions.js and stop there, so the bar's
// chooser and Esc are handled once, here.
import { chooser } from '../panel/sources.js';
import { foldChooser } from './bar.js';
import { listen, stop as stopListening } from './level.js';
import { countIn, counting, cancelCount, endCount, STARTING } from './countdown.js';
import { chime, CHIME_MS } from './chime.js';
import { bindBarPointer } from './pointer.js';
import { loadPreviews } from './previews.js';

// Phases in which the microphone is the recorder's and the bar shows the recording's controls.
const BUSY = ['starting', 'recording', 'paused', 'stopping'];
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// state(): the latest app state. render(force): redraw the bar.
export function createBarController(root, { state, render }) {
  let shown = false;
  let windowsShown = ''; // the open windows the chooser's pictures were asked for
  const redraw = () => render(true);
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

  function openChooser() {
    chooser.toggle('display');
    // It opens on what is being recorded now, with fresh windows and their pictures.
    chooser.show(state()?.sources.window ? 'windows' : 'displays');
    window.bloom.command('refreshWindows');
    loadPreviews(redraw);
    redraw();
    root.querySelector('.rb-pop [aria-pressed="true"]')?.focus({ preventScroll: true });
  }
  // wait: how long a pick stays lit before the chooser folds away.
  function closeChooser(wait = 0) {
    if (!chooser.isOpen()) return;
    foldChooser(root, render, wait, () =>
      root.querySelector('[data-chooser]')?.focus({ preventScroll: true }),
    );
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
    dragStart: () => closeChooser(),
    dragEnd: redraw,
  });

  root.addEventListener(
    'click',
    (event) => {
      const target = event.target.closest('button');
      if (!target || target.disabled) return;
      const { bar, chooser: opens, pick, id } = target.dataset;
      if (bar === 'close') close();
      if (bar === 'start') record();
      if (opens) {
        if (chooser.isOpen()) closeChooser();
        else openChooser();
      }
      if (pick) {
        if (pick === 'window') window.bloom.command('chooseWindow', { id });
        else window.bloom.command('setSource', { key: pick, value: id });
        closeChooser(550); // the choice lights first
      }
      if (opens || pick) event.stopPropagation(); // not for actions.js as well
    },
    true,
  );

  // Esc undoes one thing at a time: the count, then the chooser, then the bar itself. Never
  // while recording: the bar may still hold the keyboard from the press on Record.
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (busy()) return;
      if (cancelCount(counted)) return;
      if (chooser.isOpen()) closeChooser();
      else close();
    },
    true,
  );

  return {
    // What main says about the window: 'bar-shown' each time it appears, 'bar-hidden' when
    // it goes.
    view(name) {
      if (name === 'bar-shown') {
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
      if (name === 'bar-hidden') {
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
        // The recording began: the button is Stop now, nothing else is open, and whatever
        // was pressed lets go of the keyboard.
        endCount();
        chooser.close();
        document.activeElement?.blur?.();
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
