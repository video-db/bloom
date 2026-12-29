// The open zoom's frame and hidden part's box on the video, from the keyboard (they are dragged
// with the pointer in crop-drag.js). The arrow keys move the frame or box; with Shift they
// resize it: a box by its right or bottom edge, a zoom a step closer (←/↑) or farther (→/↓),
// as do + and −. A move is drawn in place at once and the page once the keys stop.
import { addHide, addZoom, selected, stepAmount, panZoom } from './make-focus.js';
import { editInset, reshape, place, keptBox, MIN_HIDE, STEP, syncCrop } from './crop-drag.js';
import { settler } from '../shared/settle.js';

const tidy = (n) => Math.round(n * 1000) / 1000;
const ARROWS = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

// What a key does to a zoom: 'moved', 'resized' (a step of closeness), or null.
export function zoomKey(zoom, key, shift) {
  if (key === '+' || key === '=') return stepAmount(zoom, 1) ? 'resized' : 'same';
  if (key === '-' || key === '_') return stepAmount(zoom, -1) ? 'resized' : 'same';
  const arrow = ARROWS[key];
  if (!arrow) return null;
  if (shift) return stepAmount(zoom, arrow[0] + arrow[1] < 0 ? 1 : -1) ? 'resized' : 'same';
  panZoom(zoom, arrow[0] * STEP, arrow[1] * STEP);
  zoom.x = tidy(zoom.x);
  zoom.y = tidy(zoom.y);
  return 'moved';
}

// What a key does to a hidden part's box: the new box, or null for a key it does not use.
export function boxKey(box, key, shift) {
  const arrow = ARROWS[key];
  if (!arrow) return null;
  const [dx, dy] = [arrow[0] * STEP, arrow[1] * STEP];
  const side = arrow[0] ? 'e' : 's';
  // As small as a drawn one may be (MIN_HIDE), rounded so it never ends up smaller.
  return keptBox(reshape(box, shift ? side : 'move', dx, dy, MIN_HIDE));
}

export function bindFocusKeys(root, { page, render, now, duration }) {
  const settle = settler(render);
  root.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (page.tool && event.target.hasAttribute('data-draw') && ['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      if (event.repeat) return;
      const add = page.tool === 'zoom' ? addZoom : addHide;
      add(page, now(), duration());
      page.tool = null;
      render(true);
      root.querySelector('[data-drag]')?.focus();
      return;
    }
    const side = event.target.dataset?.inset;
    if (page.cropping && side && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      // Native number steps snap fractional insets to a grid. Step from the actual value.
      editInset(root, page, event.target, event.key === 'ArrowUp' ? STEP : -STEP);
      return settle();
    }
    if (page.cropping && event.target.matches('.crop-box')) {
      const arrow = ARROWS[event.key];
      if (!arrow) return;
      event.preventDefault();
      const [x, y] = arrow;
      const edge = event.shiftKey ? (x ? 'e' : 's') : (x ? 'w' : 'n');
      page.cropping = keptBox(reshape(page.cropping, edge, x * STEP, y * STEP));
      place(event.target, page.cropping);
      syncCrop(root, page.cropping);
      return settle();
    }
    const frame = event.target.closest?.('.zoom-frame[data-drag], .hide-box[data-drag]');
    const item = frame && selected(page);
    if (!item) return;
    if (item.id.startsWith('zoom')) {
      const done = zoomKey(item, event.key, event.shiftKey);
      if (!done) return;
      event.preventDefault();
      if (done === 'same') return; // already as close, or as far, as it goes
      if (done === 'resized') return render(true); // its name says how close
      const half = 50 / item.amount;
      frame.style.left = `${item.x * 100 - half}%`;
      frame.style.top = `${item.y * 100 - half}%`;
      return settle();
    }
    const box = boxKey(item.box, event.key, event.shiftKey);
    if (!box) return;
    event.preventDefault();
    item.box = box;
    place(frame, box);
    settle();
  });
}
