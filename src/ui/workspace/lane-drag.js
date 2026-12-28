// Make's timeline and lanes. The timeline's ends are trim handles. A block on a lane (a zoom,
// a hidden part or a cut the person made) moves by dragging and is stretched by its ends; a
// click on a block opens it and takes the video there. A click on an empty spot of a lane that adds things adds one at that
// moment; on the Cuts lane, dragging across an empty stretch cuts that stretch. From the
// keyboard, a focused block moves with the arrow keys and its end with Shift and the arrows.
import { holdRedraws, releaseRedraws } from '../shared/drag-hold.js';
import { settler } from '../shared/settle.js';
import { clock } from '../shared/dom.js';
import { announce } from '../shared/announce.js';
import { trimBounds } from './timeline.js';

const MIN = 0.5; // seconds: the shortest block
const CLICK = 4; // pixels: less movement than this is a click
const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
const tidy = (n) => Math.round(n * 100) / 100;

// A trim handle moved from the keyboard: a second at a time, keeping a second between the ends.
// Returns Make's next trim (null when it keeps it all), or undefined for a key it does not use.
const STEPS = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 };
export function nudgeTrim(trim, side, key, total) {
  const step = STEPS[key];
  if (!step || !total) return undefined;
  const start = trim || { from: 0, to: total };
  const next =
    side === 'l'
      ? { from: clamp(start.from + step, 0, start.to - 1), to: start.to }
      : { from: start.from, to: clamp(start.to + step, start.from + 1, total) };
  const from = tidy(next.from);
  const to = tidy(next.to);
  return from <= 0.05 && to >= total - 0.05 ? null : { from, to };
}

// A block moved from the keyboard: ←/→ move it a second, Shift+←/→ move its end a second,
// keeping it on the timeline and at least MIN long. Returns { from, to }, or undefined for a
// key it does not use.
const SIDEWAYS = { ArrowLeft: -1, ArrowRight: 1 };
export function nudgeSpan(span, key, stretch, total) {
  const step = SIDEWAYS[key];
  if (!step || !total) return undefined;
  if (stretch)
    return { from: span.from, to: tidy(clamp(span.to + step, span.from + MIN, total)) };
  const length = span.to - span.from;
  const from = tidy(clamp(span.from + step, 0, Math.max(0, total - length)));
  return { from, to: tidy(from + length) };
}
// The times at the end of a block's name ("Zoom 1 · 2×, 0:04 to 0:09"), for its new place.
const renamed = (label, span) =>
  label.replace(/\d+:\d\d to \d+:\d\d$/, `${clock(span.from)} to ${clock(span.to)}`);

// Keep both trim sliders' values and one-second limits in sync as either handle moves.
function syncTrimAria(line, kept, total) {
  if (!line?.querySelector) return;
  const { startMax, endMin } = trimBounds(kept.from, kept.to, total);
  const left = line.querySelector('[data-trim="l"]');
  const right = line.querySelector('[data-trim="r"]');
  if (left) {
    left.setAttribute('aria-valuemax', String(startMax));
    left.setAttribute('aria-valuenow', String(Math.round(kept.from)));
    left.setAttribute('aria-valuetext', clock(kept.from));
  }
  if (right) {
    right.setAttribute('aria-valuemin', String(endMin));
    right.setAttribute('aria-valuenow', String(Math.round(kept.to)));
    right.setAttribute('aria-valuetext', clock(kept.to));
  }
}

// find(id): the item a block stands for. add(kind, at, to?): a new one. pick(id, at): open it.
// remove(id): take it off its lane. trim(): Make's trim or null; setTrim({ from, to }): a new one
// (null when it keeps it all).
export function bindLaneDrag(root, { find, add, pick, remove, trim, setTrim, render }) {
  // A block moved from the keyboard: its new place is said once the keys stop, as its name
  // changing in place is not read out.
  let moved = '';
  const settle = settler((force) => {
    render(force);
    announce(moved);
    moved = '';
  });
  root.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('[data-trim]');
    if (handle) return dragTrim(event, handle);
    // A silence or filler word on the Cuts lane is its own button.
    if (event.target.closest('button')) return;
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
    follow(move, finish);
  });

  // From the keyboard: the arrow keys move a trim handle. On a block, Enter or Space opens it,
  // as a click does; Delete removes it; the arrow keys move it, and with Shift its end. A move
  // is drawn in place at once and the page once the keys stop (shared/settle.js).
  root.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const total = Number(root.querySelector('.lanes[data-total]')?.dataset.total) || 0;
    const handle = event.target.closest?.('[data-trim]');
    if (handle) {
      const next = nudgeTrim(trim(), handle.dataset.trim, event.key, total);
      if (next === undefined) return;
      event.preventDefault();
      setTrim(next);
      const line = handle.closest('[data-timeline]');
      const kept = next || { from: 0, to: total };
      const side = handle.dataset.trim === 'l' ? kept.from : kept.to;
      handle.style.left = `${(side / total) * 100}%`;
      handle.setAttribute('aria-valuenow', String(Math.round(side)));
      handle.setAttribute('aria-valuetext', clock(side));
      syncTrimAria(line, kept, total);
      const outs = line?.querySelectorAll('.tl-trim-out') || [];
      if (outs[0]) outs[0].style.width = `${(kept.from / total) * 100}%`;
      if (outs[1]) outs[1].style.left = `${(kept.to / total) * 100}%`;
      settle();
      return;
    }
    const block = event.target.closest?.('[data-span]');
    const item = block && find(block.dataset.span);
    if (!item) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pick(item.id, item.from);
      render(true);
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      remove(item.id);
      render(true);
      return;
    }
    const next = nudgeSpan(item, event.key, event.shiftKey, total);
    if (!next) return;
    event.preventDefault();
    item.from = next.from;
    item.to = next.to;
    block.style.left = `${(next.from / total) * 100}%`;
    block.style.width = `${((next.to - next.from) / total) * 100}%`;
    const label = block.getAttribute('aria-label');
    if (label) {
      moved = renamed(label, next);
      block.setAttribute('aria-label', moved);
    }
    settle();
  });

  const follow = (move, finish) => {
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
  };

  // A trim handle: the start or the end moves; the timeline under it also shows the frame.
  function dragTrim(event, handle) {
    const line = handle.closest('[data-timeline]');
    const total = Number(root.querySelector('.lanes[data-total]')?.dataset.total) || 0;
    if (!line || !total) return;
    const bounds = line.getBoundingClientRect();
    const side = handle.dataset.trim;
    const start = trim() || { from: 0, to: total };
    let next = start;
    const outs = line.querySelectorAll('.tl-trim-out');
    const move = (e) => {
      const at = clamp(((e.clientX - bounds.left) / bounds.width) * total, 0, total);
      next =
        side === 'l'
          ? { from: clamp(at, 0, start.to - 1), to: start.to }
          : { from: start.from, to: clamp(at, start.from + 1, total) };
      handle.style.left = `${((side === 'l' ? next.from : next.to) / total) * 100}%`;
      syncTrimAria(line, next, total);
      if (outs[0]) outs[0].style.width = `${(next.from / total) * 100}%`;
      if (outs[1]) outs[1].style.left = `${(next.to / total) * 100}%`;
    };
    const finish = () => {
      const from = tidy(next.from);
      const to = tidy(next.to);
      setTrim(from <= 0.05 && to >= total - 0.05 ? null : { from, to });
    };
    follow(move, finish);
  }
}
