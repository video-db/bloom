// Make: Focus. Zooms and hidden parts of the screen, each a stretch of the original with a
// place in the picture. Added by drawing a box on the video (the Zoom and Hide tools) or by
// clicking a lane; each is a row in the Focus card and a block on its lane, moved and
// stretched there; while the video plays the player shows them as the version will.
// The engine's focus.js turns them into VideoDB's settings; the sums here match it.
import { clock, esc } from '../shared/dom.js';
import { seg } from './make-controls.js';

const AMOUNTS = [1.5, 2, 2.5];
const LENGTH = 5; // seconds a new zoom or hidden part lasts
const PADDING = { S: 0.92, M: 0.86, L: 0.8 }; // as editing.js
export const RAMP = { smooth: 0.6, quick: 0.25 }; // as focus.js

// The picture's place in the player once cropped and framed, as parts of the player.
export function pictureBox(look) {
  const c = look.crop;
  const cw = c ? 1 - c.left - c.right : 1;
  const ch = c ? 1 - c.top - c.bottom : 1;
  const fit = Math.min(1 / cw, 1 / ch);
  const p = look.frame ? PADDING[look.padding] : 1;
  const w = cw * fit * p;
  const h = ch * fit * p;
  return { left: (1 - w) / 2, top: (1 - h) / 2, w, h, base: p };
}

let serial = 0;
const id = (kind) => `${kind}-${++serial}`;
const clamp = (n, low, high) => Math.min(Math.max(n, low), high);
const isZoom = (item) => item.id.startsWith('zoom');
// How close a zoom is for a box of this size: the box fills the frame, to the nearest step.
export const amountFor = (w, h) => {
  const want = 1 / Math.max(w, h, 0.01);
  return AMOUNTS.reduce((best, a) =>
    Math.abs(a - want) < Math.abs(best - want) ? a : best,
  );
};
// A zoom's frame keeps inside the picture.
const placeZoom = (zoom) => {
  const half = 0.5 / zoom.amount;
  zoom.x = clamp(zoom.x, half, 1 - half);
  zoom.y = clamp(zoom.y, half, 1 - half);
  return zoom;
};
const stretch = (at, duration) => {
  const from = clamp(at, 0, Math.max(0, duration - 1));
  return { from, to: Math.min(from + LENGTH, duration) };
};

// A new zoom at a moment, on an area of the picture (by default its middle at 2×).
export function addZoom(page, at, duration, area = {}) {
  const zoom = placeZoom({
    id: id('zoom'),
    ...stretch(at, duration),
    amount: area.amount || 2,
    speed: 'smooth',
    x: area.x ?? 0.5,
    y: area.y ?? 0.5,
  });
  page.zooms = [...page.zooms, zoom].sort((a, b) => a.from - b.from);
  page.focus = zoom.id;
  page.open = 'focus';
}
// A new hidden part at a moment, over a box (by default a box in the middle).
export function addHide(page, at, duration, box) {
  const hide = {
    id: id('hide'),
    ...stretch(at, duration),
    box: box || { top: 0.4, right: 0.35, bottom: 0.4, left: 0.35 },
  };
  page.hides = [...page.hides, hide].sort((a, b) => a.from - b.from);
  page.focus = hide.id;
  page.open = 'focus';
}
// A drawn rect as a box inside the picture, its size kept: a drag to the edge, once rounded,
// can reach a hair past it, and the engine refuses a side below 0.
export function boxFor({ left, top, w, h }) {
  const x = Math.min(Math.max(left, 0), 1 - w);
  const y = Math.min(Math.max(top, 0), 1 - h);
  return {
    top: y,
    left: x,
    right: Math.max(0, 1 - x - w),
    bottom: Math.max(0, 1 - y - h),
  };
}
// What was drawn with a tool: rect { left, top, w, h } as parts of the picture.
export function addDrawn(page, rect, at, duration) {
  if (page.tool === 'zoom')
    addZoom(page, at, duration, {
      amount: amountFor(rect.w, rect.h),
      x: rect.left + rect.w / 2,
      y: rect.top + rect.h / 2,
    });
  else addHide(page, at, duration, boxFor(rect));
  page.tool = null;
}
// A zoom at each of the person's marks that has none yet.
export function zoomMarks(page, r) {
  for (const m of r.marks || [])
    if (!page.zooms.some((z) => m.at >= z.from && m.at < z.to))
      addZoom(page, m.at, r.duration || 0);
}
export const selected = (page) =>
  page.zooms.find((z) => z.id === page.focus) ||
  page.hides.find((h) => h.id === page.focus) ||
  null;
export const setAmount = (zoom, amount) => placeZoom(Object.assign(zoom, { amount }));
// The next step of closeness: by +1 closer, by -1 farther; the same at either end.
export const stepAmount = (zoom, by) => {
  const at = AMOUNTS.indexOf(zoom.amount);
  const next = AMOUNTS[Math.min(Math.max(at + by, 0), AMOUNTS.length - 1)];
  if (at < 0 || next === zoom.amount) return false;
  setAmount(zoom, next);
  return true;
};
// A zoom's frame moved by dx, dy (parts of the picture), kept inside the picture.
export const panZoom = (zoom, dx, dy) =>
  placeZoom(Object.assign(zoom, { x: zoom.x + dx, y: zoom.y + dy }));

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const focusSummary = (page) =>
  [
    page.zooms.length && count(page.zooms.length, 'zoom', 'zooms'),
    page.hides.length && `${page.hides.length} hidden`,
  ]
    .filter(Boolean)
    .join(' · ') || 'Off';

// Where in the recording a stretch is: its chapter, or a mark inside it.
const whereIn = (r, item) => {
  const mark = (r.marks || []).find((m) => m.at >= item.from && m.at < item.to);
  if (mark?.text) return mark.text;
  const chapters = r.summary?.chapters || [];
  return [...chapters].reverse().find((c) => c.at <= item.from)?.title || '';
};
const name = (page, item) =>
  isZoom(item)
    ? `Zoom ${page.zooms.indexOf(item) + 1} · ${item.amount}×`
    : `Hidden ${page.hides.indexOf(item) + 1}`;

// The Focus card: how to start when there is nothing yet, otherwise the list, with the
// open one's settings under its row.
export function focusChoices(page, r) {
  const marks = (r.marks || []).length;
  const atMarks = marks
    ? `<div class="make-set-actions"><button class="btn" data-focus-add="marks">Zoom at my ${count(marks, 'mark', 'marks')}</button></div>`
    : '';
  const items = [...page.zooms, ...page.hides].sort((a, b) => a.from - b.from);
  if (!items.length)
    return /* HTML */ `<div class="focus-empty">
      <p class="focus-lede">
        Show part of the screen bigger, or blur something private.
      </p>
      <ol class="focus-steps">
        <li><b>1</b><span>Pause where it matters</span></li>
        <li>
          <b>2</b><span>Choose <em>Zoom</em> or <em>Hide</em> on the video</span>
        </li>
        <li><b>3</b><span>Drag over the area</span></li>
      </ol>
      ${atMarks}
    </div>`;
  const open = selected(page);
  const row = (item) => {
    const on = item === open;
    const where = whereIn(r, item);
    return /* HTML */ `<button
        class="frow ${on ? 'on' : ''}"
        data-focus-pick="${item.id}"
        aria-pressed="${on}"
      >
        <span class="fdot ${isZoom(item) ? 'z' : 'h'}"></span
        ><span
          ><b>${name(page, item)}</b
          ><span class="caption"
            >${clock(item.from)} to ${clock(item.to)}${where ? ` · ${esc(where)}` : ''}</span
          ></span
        >
      </button>
      ${on ? edit(item) : ''}`;
  };
  return /* HTML */ `<div class="focus-list">${items.map(row).join('')}</div>
    ${atMarks}`;
}
function edit(item) {
  const zoom = isZoom(item);
  return /* HTML */ `<div class="fedit">
    ${
      zoom
        ? `${seg(
            'How close',
            'zoom-amount',
            AMOUNTS.map((a) => [a, `${a}×`]),
            item.amount,
          )}${seg(
            'Movement',
            'zoom-speed',
            [
              ['smooth', 'Smooth'],
              ['quick', 'Quick'],
            ],
            item.speed,
          )}`
        : ''
    }
    <div class="fedit-foot">
      <span class="caption"
        >${zoom ? 'Drag the frame on the video to move it, a corner to change how close.' : 'Drag the box on the video to move it, a corner to change its size.'}
        Drag the block's ends on the lane to change when.</span
      >
      <button class="btn quiet destructive" data-focus-remove="${item.id}">
        Delete
      </button>
    </div>
  </div>`;
}

// The Zoom and Hide tools, on the video whenever Make is open.
export const focusTools = (page) =>
  /* HTML */ `<div class="focus-tools" role="toolbar" aria-label="Focus tools">
    <button
      class="${page.tool === 'zoom' ? 'on' : ''}"
      aria-pressed="${page.tool === 'zoom'}"
      data-focus-tool="zoom"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="11" cy="11" r="6" />
        <path d="M20 20l-4.2-4.2M11 8.5v5M8.5 11h5" />
      </svg>
      Zoom
    </button>
    <button
      class="${page.tool === 'hide' ? 'on' : ''}"
      aria-pressed="${page.tool === 'hide'}"
      data-focus-tool="hide"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="6" width="16" height="12" rx="2" />
        <path d="M4 6l16 12" />
      </svg>
      Hide
    </button>
    ${
      page.tool
        ? ''
        : '<span class="tool-sep"></span><button class="rr" data-take-record><i></i>Re-record from here</button>'
    }
    ${
      page.tool
        ? `<span class="tool-hint">${page.tool === 'zoom' ? 'Drag over what to show bigger' : 'Drag over what to blur'}<kbd>Esc</kbd></span>`
        : ''
    }
  </div>`;

// On the video: while a tool is chosen, the area to draw on; otherwise the open zoom's frame
// or hidden part's box (only while paused), and the hidden parts and the zoom label the
// player shows while it plays.

// The keys the zoom's frame and the hidden part's box take (focus-keys.js), for screen readers:
// nothing on screen says them.
const KEYS_SAID = {
  zoom: '<span class="sr-only" id="zoom-keys">Arrows move · Shift+arrows, + and − zoom in or out</span>',
  hide: '<span class="sr-only" id="hide-keys">Arrows move · Shift+arrows resize</span>',
};

export function focusOverlay(page) {
  if (page.cropping) return '';
  const pic = pictureBox(page.look);
  const place = `left:${pic.left * 100}%;top:${pic.top * 100}%;width:${pic.w * 100}%;height:${pic.h * 100}%`;
  const live = page.hides
    .map(
      (h) =>
        `<i class="live-hide" data-hide-from="${h.from}" data-hide-to="${h.to}" style="top:${h.box.top * 100}%;right:${h.box.right * 100}%;bottom:${h.box.bottom * 100}%;left:${h.box.left * 100}%"></i>`,
    )
    .join('');
  const playing = `<div class="focus-live" style="${place}">${live}</div><div class="zbadge" data-zoom-badge></div>`;
  if (page.tool)
    return `${playing}<div class="focus-pic draw-area" style="${place}" data-drag-area data-draw
      role="button" tabindex="0" aria-label="Place ${page.tool === 'zoom' ? 'Zoom' : 'Hide'} at the playhead"></div>`;
  const item = selected(page);
  if (!item) return playing;
  if (isZoom(item)) {
    const half = 50 / item.amount;
    return /* HTML */ `${playing}<div class="focus-pic editing" style="${place}" data-drag-area>
      ${KEYS_SAID.zoom}
      <div
        class="zoom-frame"
        data-drag="zoom"
        role="group"
        tabindex="0"
        aria-label="${esc(name(page, item))}"
        aria-describedby="zoom-keys"
        style="left:${item.x * 100 - half}%;top:${item.y * 100 - half}%;width:${half * 2}%;height:${half * 2}%"
      >
        <span>${name(page, item)}</span>
        ${['nw', 'ne', 'sw', 'se']
          .map(
            (corner) =>
              `<i class="crop-handle ${corner}" data-zoom-corner="${corner}"></i>`,
          )
          .join('')}
      </div>
    </div>`;
  }
  const b = item.box;
  return /* HTML */ `${playing}<div class="focus-pic editing" style="${place}" data-drag-area>
    ${KEYS_SAID.hide}
    <div
      class="hide-box"
      data-drag="hide"
      role="group"
      tabindex="0"
      aria-label="${esc(name(page, item))}"
      aria-describedby="hide-keys"
      style="top:${b.top * 100}%;right:${b.right * 100}%;bottom:${b.bottom * 100}%;left:${b.left * 100}%"
    >
      ${['nw', 'ne', 'sw', 'se']
        .map(
          (corner) =>
            `<i class="crop-handle ${corner}" data-drag-corner="${corner}"></i>`,
        )
        .join('')}
    </div>
  </div>`;
}

// The Zoom and Hidden lanes, always there in Make: a block for each, moved by dragging and
// stretched by its ends; an empty spot adds one at that moment.
// extra: blocks a plan would add, drawn dashed (make-agent.js).
export function focusLanes(page, total, lane, extra = { zooms: '', hides: '' }) {
  const blocks = (list, kind) =>
    list
      .map(
        (item) =>
          `<span class="span-block ${kind} ${item.id === page.focus ? 'sel' : ''}" role="button" tabindex="0" data-span="${item.id}" style="left:${(item.from / total) * 100}%;width:${((item.to - item.from) / total) * 100}%" aria-label="${esc(name(page, item))}, ${clock(item.from)} to ${clock(item.to)}" aria-pressed="${item.id === page.focus}"><i class="span-edge l" data-span-edge="l"></i><i class="span-edge r" data-span-edge="r"></i></span>`,
      )
      .join('');
  const empty = (list, what) =>
    list.length ? '' : `<span class="lane-hint">Click to add ${what} here</span>`;
  return (
    lane(
      'Zoom',
      blocks(page.zooms, 'z') + extra.zooms + (extra.zooms ? '' : empty(page.zooms, 'a zoom')),
      'data-lane-add="zoom"',
    ) +
    lane(
      'Hidden',
      blocks(page.hides, 'h') + extra.hides + (extra.hides ? '' : empty(page.hides, 'a hidden part')),
      'data-lane-add="hide"',
    )
  );
}

// The picture at a moment of a zoom, as a CSS transform: in and out over the same time as
// the version, eased; null outside every zoom. preview: focusPreview() and ramp.
const ease = (k) => k * k * (3 - 2 * k);
export function zoomAt(preview, t) {
  const zoom = preview.zooms.find((z) => t >= z.from && t < z.to);
  if (!zoom) return null;
  const ramp = Math.min(preview.ramp[zoom.speed] || RAMP.smooth, (zoom.to - zoom.from) / 2);
  const k = ease(Math.min(1, (t - zoom.from) / ramp, (zoom.to - t) / ramp));
  const { pic } = preview;
  const x = (0.5 - zoom.x) * pic.w * zoom.amount * k;
  const y = (0.5 - zoom.y) * pic.h * zoom.amount * k;
  const scale = pic.base * (1 + (zoom.amount - 1) * k);
  const pc = (n) => `${Math.round(n * 10000) / 100}%`;
  return {
    zoom,
    transform: `translate(${pc(x)}, ${pc(y)}) scale(${Math.round(scale * 1000) / 1000})`,
  };
}

// What the player needs to show zooms and hidden parts while it plays.
export const focusPreview = (page) => ({
  zooms: page.zooms.map(({ from, to, amount, speed, x, y }) => ({
    from,
    to,
    amount,
    speed,
    x,
    y,
  })),
  pic: pictureBox(page.look),
});

// What the engine is asked for: the stretches and places, without the window's ids.
export const focusArgs = (page) => ({
  zooms: page.zooms.map(({ from, to, amount, speed, x, y }) => ({
    from,
    to,
    amount,
    speed,
    x,
    y,
  })),
  hides: page.hides.map(({ from, to, box }) => ({ from, to, box })),
});
