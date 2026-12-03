// The divider between the video and the Make column: dragged, or moved with the arrow keys,
// it sets the column's width; Edit and Agent each keep their own, remembered on this Mac.
// Double-click puts it back. The column is drawn from widthFor(); dragging moves it directly
// and the page is redrawn once the pointer is let go.
import { holdRedraws, releaseRedraws } from '../shared/drag-hold.js';

const KEY = 'record-md.make-width';
export const MIN = 300;
export const MAX = 560;
export const DEFAULT = 340;
const STEP = 20;
const clamp = (n) => Math.min(MAX, Math.max(MIN, Math.round(n)));

function saved() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}
export const widthFor = (panel) => clamp(saved()[panel] ?? DEFAULT);
function remember(panel, width) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...saved(), [panel]: clamp(width) }));
  } catch {
    /* Not kept: the width is only for this window's life. */
  }
}

// The divider's markup, inside the Make column at its left edge.
export const divider = (panel) => {
  const w = widthFor(panel);
  return `<div class="make-divider" role="separator" tabindex="0" aria-orientation="vertical" aria-label="Width of the Make column" aria-valuemin="${MIN}" aria-valuemax="${MAX}" aria-valuenow="${w}" data-make-divider="${panel}" data-focus="make-divider" title="Drag to resize · double-click to reset"></div>`;
};

export function bindMakeSplit(root, { render }) {
  const grid = (el) => el.closest('.watch.make');
  const set = (el, width) => grid(el)?.style.setProperty('--make-w', `${clamp(width)}px`);
  root.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('[data-make-divider]');
    if (!handle || event.button !== 0) return;
    event.preventDefault();
    const panel = handle.dataset.makeDivider;
    const start = widthFor(panel);
    const x0 = event.clientX;
    let width = start;
    document.body.classList.add('resizing');
    const move = (e) => {
      // The column is on the right: moving left makes it wider.
      width = clamp(start + (x0 - e.clientX));
      set(handle, width);
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      document.body.classList.remove('resizing');
      const missed = releaseRedraws();
      // A click is not a resize: redrawing then would take the second click of a double-click,
      // unless new state came while it was held.
      if (width === start) return missed && render();
      remember(panel, width);
      render(true);
    };
    holdRedraws();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop); // so the hold on redraws always ends
  });
  root.addEventListener('dblclick', (event) => {
    const handle = event.target.closest('[data-make-divider]');
    if (!handle) return;
    remember(handle.dataset.makeDivider, DEFAULT);
    render(true);
  });
  root.addEventListener('keydown', (event) => {
    const handle = event.target.closest?.('[data-make-divider]');
    if (!handle || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const panel = handle.dataset.makeDivider;
    const now = widthFor(panel);
    const next = {
      ArrowLeft: now + STEP,
      ArrowRight: now - STEP,
      Home: MAX,
      End: MIN,
    }[event.key];
    remember(panel, next);
    render(true);
  });
}
