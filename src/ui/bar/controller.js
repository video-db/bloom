// The recorder bar's own behaviour, apart from drawing it (bar.js): arriving and leaving,
// Esc, the microphone level's life, and the chooser's pictures. app.js creates one for the
// bar's window and passes it what main says and each new state.
import { chooser } from '../panel/sources.js';
import { foldChooser } from './bar.js';
import { listen, stop as stopListening } from './level.js';
import { counting, cancelCount, endCount, STARTING } from './countdown.js';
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

  // The level is heard only while the bar is up between recordings with the microphone on
  // and allowed, and never in an automated run (livePreviews) or once the count is done.
  function syncLevel() {
    const s = state();
    const wanted =
      shown &&
      !!s?.livePreviews &&
      s.sources.mic &&
      s.permissions?.mic !== false &&
      !BUSY.includes(s.phase) &&
      counting() !== STARTING;
    if (wanted) listen(redraw);
    else stopListening();
  }

  bindBarPointer(root);
  // Esc undoes one thing at a time: the count, then the chooser, then the bar itself.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (cancelCount(redraw)) return;
    if (chooser.isOpen()) foldChooser(root, render);
    else root.querySelector('[data-bar="close"]:not([hidden])')?.click();
  });

  return {
    // What main says about the window: 'bar-shown' each time it appears, 'bar-hidden' when
    // it goes.
    view(name) {
      if (name === 'bar-shown') {
        shown = true;
        root.classList.remove('leaving');
        chooser.close();
        redraw();
        if (!reduced()) {
          root.classList.remove('arriving');
          void root.offsetWidth; // play the entrance again
          root.classList.add('arriving');
          setTimeout(() => root.classList.remove('arriving'), 460);
        }
        syncLevel();
      }
      if (name === 'bar-hidden') {
        shown = false;
        endCount();
        chooser.close();
        root.classList.remove('leaving', 'arriving');
        syncLevel();
        window.bloom.ui('bar-hidden'); // main lets the chooser's pictures go
      }
    },
    // Called with each new state, before it is drawn.
    stateChanged() {
      const s = state();
      if (BUSY.includes(s.phase)) endCount(); // the recording began: the button is Stop now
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
