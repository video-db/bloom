// Dragging on the video in Make: the crop, a hidden part's box (a corner resizes, the
// middle moves), a zoom's frame (it moves; a corner changes how close), and a new box drawn
// with the Zoom or Hide tool. Frames move directly while dragging; the page is redrawn once
// the pointer is let go.
import { selected, addDrawn, setAmount, amountFor } from './make-focus.js';
import { pendingEdits } from '../shared/keep-focus.js';
import { holdRedraws, releaseRedraws } from '../shared/drag-hold.js';

const MIN = 0.1; // the smallest crop keeps a tenth of the picture each way
// The smallest hidden part, each way: a smaller drag than this is a click, not a box. The
// engine's focus.js refuses anything smaller and agrees; a test holds them together.
export const MIN_HIDE = 0.03;
const DRAWN = MIN_HIDE;
const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
const tidy = (n) => Math.round(n * 1000) / 1000; // finer than a pixel at any size

// A box { top, right, bottom, left } moved or resized by dx, dy (parts of the area), never
// smaller than min each way. kind: 'move', or the corner or side being pulled ('se', 'e', …).
export function reshape(start, kind, dx, dy, min = MIN) {
  const box = { ...start };
  if (kind === 'move') {
    const w = 1 - start.left - start.right;
    const h = 1 - start.top - start.bottom;
    box.left = clamp(start.left + dx, 0, 1 - w);
    box.right = 1 - w - box.left;
    box.top = clamp(start.top + dy, 0, 1 - h);
    box.bottom = 1 - h - box.top;
    return box;
  }
  if (kind.includes('w'))
    box.left = clamp(start.left + dx, 0, 1 - start.right - min);
  if (kind.includes('e'))
    box.right = clamp(start.right - dx, 0, 1 - start.left - min);
  if (kind.includes('n'))
    box.top = clamp(start.top + dy, 0, 1 - start.bottom - min);
  if (kind.includes('s'))
    box.bottom = clamp(start.bottom - dy, 0, 1 - start.top - min);
  return box;
}
export const place = (el, box) => {
  for (const side of ['top', 'right', 'bottom', 'left'])
    el.style[side] = `${box[side] * 100}%`;
};
export const kept = (obj) =>
  Object.fromEntries(Object.entries(obj).map(([key, n]) => [key, tidy(n)]));
// A box's sides, tidied down so the box never ends up smaller than reshape() left it.
export const keptBox = (box) =>
  Object.fromEntries(
    Object.entries(box).map(([side, n]) => [side, Math.floor(n * 1000 + 1e-6) / 1000]),
  );

export const STEP = 0.02; // a fiftieth of the picture per press
const edges = {
  top: ['n', 'bottom'],
  right: ['e', 'left'],
  bottom: ['s', 'top'],
  left: ['w', 'right'],
};
const percent = (part) => Math.round(part * 1000) / 10;

export function cropInsets(box) {
  return Object.entries(edges).map(([side, [, opposite]]) => {
    const value = percent(box[side]);
    const max = percent(1 - MIN - box[opposite]);
    return { side, value, max, limited: value >= max };
  });
}

export function adjustCrop(box, side, delta) {
  const [kind] = edges[side];
  const dx = kind === 'w' ? delta : kind === 'e' ? -delta : 0;
  const dy = kind === 'n' ? delta : kind === 's' ? -delta : 0;
  return keptBox(reshape(box, kind, dx, dy));
}

export function withInset(box, field, step = 0) {
  const side = field.dataset.inset;
  const start = box[side];
  const typed = Number(field.value);
  const value = field.value && Number.isFinite(typed) ? typed / 100 : start;
  return adjustCrop(box, side, value + step - start);
}

// Apply a typed percentage or step from it without replacing the focused field.
export function editInset(root, page, field, step = 0) {
  pendingEdits.delete(field);
  page.cropping = withInset(page.cropping, field, step);
  const frame = root.querySelector('.crop-box');
  if (frame) place(frame, page.cropping);
  syncCrop(root, page.cropping);
}

// The tag normally sits above the frame. Keep it inside the player near its edges.
export const cropTagStyle = (box) =>
  `--crop-top:${box.top * 100}cqh;--crop-left:${box.left * 100}cqw`;

// Dragging and held keys defer the page redraw. Keep the open panel current meanwhile.
export function syncCrop(root, box) {
  const insets = cropInsets(box);
  const limited = insets.some((edge) => edge.limited);
  const tag = root.querySelector('.crop-min-tag');
  if (tag) {
    tag.hidden = !limited;
    if (limited) tag.setAttribute('style', cropTagStyle(box));
  }
  const panel = root.querySelector('.crop-edges');
  if (!panel) return;
  for (const { side, value, max, limited } of insets) {
    const field = panel.querySelector(`[data-inset="${side}"]`);
    if (!pendingEdits.has(field)) field.value = String(value);
    field.max = String(max);
    panel.querySelector(`[data-crop-in="${side}"]`).setAttribute('aria-disabled', limited);
  }
  root.querySelector('.crop-limit').hidden = !limited;
}

// now: where the original is playing; duration: the recording's length.
export function bindCropDrag(root, { page, render, now, duration }) {
  root.addEventListener('pointerdown', (event) => {
    const grip = event.target.closest(
      '[data-crop-handle], [data-drag], [data-drag-corner], [data-zoom-corner], [data-draw]',
    );
    const area = grip?.closest('[data-crop-area], [data-drag-area]');
    if (!grip || !area) return;
    const crop = grip.dataset.cropHandle !== undefined;
    const draw = grip.dataset.draw !== undefined;
    const item = selected(page);
    if (crop ? !page.cropping : !draw && !item) return;
    event.preventDefault();
    const bounds = area.getBoundingClientRect();
    const at = (e) => ({
      x: clamp((e.clientX - bounds.left) / bounds.width, 0, 1),
      y: clamp((e.clientY - bounds.top) / bounds.height, 0, 1),
    });
    const from = at(event);
    let finish = () => {};
    let move = () => {};
    if (draw) {
      // A new box, from where the pointer went down to where it is.
      const box = document.createElement('div');
      box.className = `drawn ${page.tool}`;
      area.append(box);
      let rect = null;
      move = (e) => {
        const to = at(e);
        rect = {
          left: Math.min(from.x, to.x),
          top: Math.min(from.y, to.y),
          w: Math.abs(to.x - from.x),
          h: Math.abs(to.y - from.y),
        };
        Object.assign(box.style, {
          left: `${rect.left * 100}%`,
          top: `${rect.top * 100}%`,
          width: `${rect.w * 100}%`,
          height: `${rect.h * 100}%`,
        });
        box.dataset.label =
          page.tool === 'zoom' ? `${amountFor(rect.w, rect.h)}× zoom` : 'Hidden';
      };
      finish = () => {
        if (rect && rect.w >= DRAWN && rect.h >= DRAWN)
          addDrawn(page, kept(rect), now(), duration());
        else box.remove();
      };
    } else if (!crop && item.id.startsWith('zoom')) {
      const frame = grip.closest('.zoom-frame');
      const corner = grip.dataset.zoomCorner;
      const start = { x: item.x, y: item.y, amount: item.amount };
      move = (e) => {
        const to = at(e);
        if (corner) {
          // The frame grows or shrinks round its middle; the corner sets its size.
          const half = clamp(
            Math.max(Math.abs(to.x - start.x), Math.abs(to.y - start.y)),
            0.1,
            0.5,
          );
          item.amount = 1 / (half * 2);
          Object.assign(frame.style, {
            left: `${(start.x - half) * 100}%`,
            top: `${(start.y - half) * 100}%`,
            width: `${half * 200}%`,
            height: `${half * 200}%`,
          });
          return;
        }
        const half = 0.5 / item.amount;
        item.x = clamp(start.x + to.x - from.x, half, 1 - half);
        item.y = clamp(start.y + to.y - from.y, half, 1 - half);
        frame.style.left = `${(item.x - half) * 100}%`;
        frame.style.top = `${(item.y - half) * 100}%`;
      };
      finish = () => {
        // Let go, a zoom is one of its three steps of closeness.
        setAmount(item, corner ? amountFor(1 / item.amount, 1 / item.amount) : start.amount);
        item.x = tidy(item.x);
        item.y = tidy(item.y);
      };
    } else {
      const frame = grip.closest('.crop-box, .hide-box');
      const kind = crop
        ? grip.dataset.cropHandle
        : grip.dataset.dragCorner || 'move';
      const start = crop ? page.cropping : item.box;
      let result = start;
      move = (e) => {
        const to = at(e);
        result = reshape(start, kind, to.x - from.x, to.y - from.y, crop ? MIN : MIN_HIDE);
        place(frame, result);
        if (crop) syncCrop(root, keptBox(result));
      };
      finish = () => {
        if (crop) page.cropping = keptBox(result);
        else item.box = keptBox(result);
      };
    }
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      releaseRedraws();
      finish();
      render(true);
    };
    holdRedraws();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop); // so the hold on redraws always ends
  });
}
