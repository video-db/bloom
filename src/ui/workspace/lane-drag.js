// The lanes under the timeline in Make: a block (a zoom, a hidden part or a cut the person
// made) moves by dragging and is stretched by its ends; a click on a block opens it and takes
// the video there. A click on an empty spot of a lane that adds things adds one at that
// moment; on the Cuts lane, dragging across an empty stretch cuts that stretch.
const MIN = 0.5; // seconds: the shortest block
const CLICK = 4; // pixels: less movement than this is a click
const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
const tidy = (n) => Math.round(n * 100) / 100;

// find(id): the item a block stands for. add(kind, at, to?): a new one. pick(id, at): open it.
export function bindLaneDrag(root, { find, add, pick, render }) {
  root.addEventListener('pointerdown', (event) => {
    const lane = event.target.closest('.lane');
    const lanes = lane?.closest('[data-total]');
    if (!lane || !lanes || event.button !== 0) return;
    const block = event.target.closest('[data-span]');
    const kind = lane.dataset.laneAdd;
    if (!block && !kind) return;
    event.preventDefault();
    const total = Number(lanes.dataset.total) || 1;
    const bounds = lane.getBoundingClientRect();
    const timeAt = (x) => clamp(((x - bounds.left) / bounds.width) * total, 0, total);
    const x0 = event.clientX;
    const t0 = timeAt(x0);
    let moved = false;
    let move;
    let finish;
    if (block) {
      const item = find(block.dataset.span);
      if (!item) return;
      const edge = event.target.dataset.spanEdge;
      const start = { from: item.from, to: item.to };
      let span = start;
      move = (e) => {
        moved = moved || Math.abs(e.clientX - x0) > CLICK;
        if (!moved) return;
        const dt = timeAt(e.clientX) - t0;
        const length = start.to - start.from;
        span =
          edge === 'l'
            ? { from: clamp(start.from + dt, 0, start.to - MIN), to: start.to }
            : edge === 'r'
              ? { from: start.from, to: clamp(start.to + dt, start.from + MIN, total) }
              : (() => {
                  const from = clamp(start.from + dt, 0, total - length);
                  return { from, to: from + length };
                })();
        block.style.left = `${(span.from / total) * 100}%`;
        block.style.width = `${((span.to - span.from) / total) * 100}%`;
      };
      finish = () => {
        if (!moved) return pick(item.id, item.from);
        item.from = tidy(span.from);
        item.to = tidy(span.to);
        pick(item.id, item.from);
      };
    } else {
      // An empty spot: a click adds there; on the Cuts lane a drag marks the stretch.
      const ghost = document.createElement('span');
      ghost.className = 'span-block ghost';
      lane.append(ghost);
      let to = t0;
      move = (e) => {
        moved = moved || Math.abs(e.clientX - x0) > CLICK;
        if (!moved || kind !== 'cut') return;
        to = timeAt(e.clientX);
        const a = Math.min(t0, to);
        ghost.style.left = `${(a / total) * 100}%`;
        ghost.style.width = `${(Math.abs(to - t0) / total) * 100}%`;
      };
      finish = () => {
        ghost.remove();
        if (!moved) return add(kind, tidy(t0));
        if (kind === 'cut' && Math.abs(to - t0) >= MIN)
          add(kind, tidy(Math.min(t0, to)), tidy(Math.max(t0, to)));
      };
    }
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      finish();
      render(true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  });
}
