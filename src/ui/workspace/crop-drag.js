// Dragging frames on the video in Make: the crop, a hidden part's box (a corner resizes,
// the middle moves) and a zoom's frame (it moves). The frame is moved directly while
// dragging; the page is redrawn once it is let go.
import { selected } from './make-focus.js';

const MIN = 0.1; // the smallest box keeps a tenth of the picture each way
const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
const tidy = (n) => Math.round(n * 1000) / 1000; // finer than a pixel at any size

// A box { top, right, bottom, left } moved or resized by dx, dy (parts of the area).
function reshape(start, kind, dx, dy) {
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
    box.left = clamp(start.left + dx, 0, 1 - start.right - MIN);
  if (kind.includes('e'))
    box.right = clamp(start.right - dx, 0, 1 - start.left - MIN);
  if (kind.includes('n'))
    box.top = clamp(start.top + dy, 0, 1 - start.bottom - MIN);
  if (kind.includes('s'))
    box.bottom = clamp(start.bottom - dy, 0, 1 - start.top - MIN);
  return box;
}
const place = (el, box) => {
  for (const side of ['top', 'right', 'bottom', 'left'])
    el.style[side] = `${box[side] * 100}%`;
};

export function bindCropDrag(root, { page, render }) {
  root.addEventListener('pointerdown', (event) => {
    const grip = event.target.closest(
      '[data-crop-handle], [data-drag], [data-drag-corner]',
    );
    const area = grip?.closest('[data-crop-area], [data-drag-area]');
    if (!grip || !area) return;
    const item = selected(page);
    const crop = grip.dataset.cropHandle !== undefined;
    if (crop ? !page.cropping : !item) return;
    event.preventDefault();
    const bounds = area.getBoundingClientRect();
    const from = { x: event.clientX, y: event.clientY };
    const frame = grip.closest('.crop-box, .hide-box, .zoom-frame');
    const kind = crop
      ? grip.dataset.cropHandle
      : grip.dataset.dragCorner || 'move';
    const zoom = !crop && item.id.startsWith('zoom');
    const start = crop ? page.cropping : zoom ? { x: item.x, y: item.y } : item.box;
    let result = start;
    const move = (e) => {
      const dx = (e.clientX - from.x) / bounds.width;
      const dy = (e.clientY - from.y) / bounds.height;
      if (zoom) {
        const half = 0.5 / item.amount;
        result = {
          x: clamp(start.x + dx, half, 1 - half),
          y: clamp(start.y + dy, half, 1 - half),
        };
        frame.style.left = `${(result.x - half) * 100}%`;
        frame.style.top = `${(result.y - half) * 100}%`;
      } else {
        result = reshape(start, kind, dx, dy);
        place(frame, result);
      }
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      const kept = Object.fromEntries(
        Object.entries(result).map(([key, n]) => [key, tidy(n)]),
      );
      if (crop) page.cropping = kept;
      else if (zoom) Object.assign(item, kept);
      else item.box = kept;
      render(true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  });
}
