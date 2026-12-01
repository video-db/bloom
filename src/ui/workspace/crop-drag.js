// Drawing a crop on the video: drag a corner to resize the frame, or its middle to move
// it. The frame is moved directly while dragging; the page is redrawn once it is let go.
const MIN = 0.1; // the smallest crop keeps a tenth of the picture each way

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

export function bindCropDrag(root, { page, render }) {
  root.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('[data-crop-handle]');
    const area = handle?.closest('[data-crop-area]');
    if (!handle || !area || !page.cropping) return;
    event.preventDefault();
    const box = area.querySelector('.crop-box');
    const bounds = area.getBoundingClientRect();
    const start = { ...page.cropping };
    const from = { x: event.clientX, y: event.clientY };
    const kind = handle.dataset.cropHandle;
    let crop = start;
    const move = (e) => {
      const dx = (e.clientX - from.x) / bounds.width;
      const dy = (e.clientY - from.y) / bounds.height;
      crop = { ...start };
      if (kind === 'move') {
        const w = 1 - start.left - start.right;
        const h = 1 - start.top - start.bottom;
        crop.left = clamp(start.left + dx, 0, 1 - w);
        crop.right = 1 - w - crop.left;
        crop.top = clamp(start.top + dy, 0, 1 - h);
        crop.bottom = 1 - h - crop.top;
      } else {
        if (kind.includes('w'))
          crop.left = clamp(start.left + dx, 0, 1 - start.right - MIN);
        if (kind.includes('e'))
          crop.right = clamp(start.right - dx, 0, 1 - start.left - MIN);
        if (kind.includes('n'))
          crop.top = clamp(start.top + dy, 0, 1 - start.bottom - MIN);
        if (kind.includes('s'))
          crop.bottom = clamp(start.bottom - dy, 0, 1 - start.top - MIN);
      }
      for (const side of ['top', 'right', 'bottom', 'left'])
        box.style[side] = `${crop[side] * 100}%`;
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      // Kept to the thousandth, which is finer than a pixel at any window size.
      page.cropping = Object.fromEntries(
        Object.entries(crop).map(([side, part]) => [
          side,
          Math.round(part * 1000) / 1000,
        ]),
      );
      render(true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  });
}
