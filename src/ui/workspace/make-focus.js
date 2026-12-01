// Make: Focus. Zooms and hidden parts of the screen, each a stretch of the original with a
// place in the picture. The panel's section, the Zoom and Hidden lanes, and the frame
// drawn on the video while one is open. The engine's focus.js turns them into VideoDB's
// settings; the picture's size here follows the same sum.
import { clock } from '../shared/dom.js';

export const LENGTHS = [3, 5, 8];
const AMOUNTS = [1.5, 2, 2.5];
const PADDING = { S: 0.92, M: 0.86, L: 0.8 }; // as editing.js

// The picture's place in the player once cropped and framed, as parts of the player.
export function pictureBox(look) {
  const c = look.crop;
  const cw = c ? 1 - c.left - c.right : 1;
  const ch = c ? 1 - c.top - c.bottom : 1;
  const fit = Math.min(1 / cw, 1 / ch);
  const p = look.frame ? PADDING[look.padding] : 1;
  const w = cw * fit * p;
  const h = ch * fit * p;
  return { left: (1 - w) / 2, top: (1 - h) / 2, w, h };
}

let serial = 0;
const id = (kind) => `${kind}-${++serial}`;

// A new zoom or hidden part at a moment, as long as the default and inside the recording.
export function addZoom(page, at, duration) {
  const from = Math.max(0, Math.min(at, duration - 1));
  const zoom = {
    id: id('zoom'),
    from,
    to: Math.min(from + LENGTHS[1], duration),
    amount: 2,
    speed: 'smooth',
    x: 0.5,
    y: 0.5,
  };
  page.zooms = [...page.zooms, zoom].sort((a, b) => a.from - b.from);
  page.focus = zoom.id;
}
export function addHide(page, at, duration) {
  const from = Math.max(0, Math.min(at, duration - 1));
  const hide = {
    id: id('hide'),
    from,
    to: Math.min(from + LENGTHS[1], duration),
    box: { top: 0.35, right: 0.35, bottom: 0.45, left: 0.35 },
  };
  page.hides = [...page.hides, hide].sort((a, b) => a.from - b.from);
  page.focus = hide.id;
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

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const focusSummary = (page) =>
  [
    page.zooms.length && count(page.zooms.length, 'zoom', 'zooms'),
    page.hides.length && `${page.hides.length} hidden`,
  ]
    .filter(Boolean)
    .join(' · ') || 'Off';

const seg = (label, attr, options, current) =>
  /* HTML */ `<div class="opt-field opt-line">
    <span class="caption">${label}</span>
    <span class="mini-seg" role="group" aria-label="${label}">
      ${options
        .map(
          ([value, name]) =>
            `<button class="${current === value ? 'on' : ''}" aria-pressed="${current === value}" data-${attr}="${value}">${name}</button>`,
        )
        .join('')}
    </span>
  </div>`;

// The open zoom or hidden part: its time and its settings.
function card(page) {
  const item = selected(page);
  if (!item) return '';
  const zoom = item.id.startsWith('zoom');
  const n = (zoom ? page.zooms : page.hides).indexOf(item) + 1;
  const length = LENGTHS.find((l) => Math.abs(item.to - item.from - l) < 0.05);
  return /* HTML */ `<div class="focus-card">
    <div class="opt-line">
      <b>${zoom ? `Zoom ${n}` : `Hidden ${n}`} · ${clock(item.from)} to
        ${clock(item.to)}</b
      >
      <button class="btn quiet destructive" data-focus-remove="${item.id}">
        Remove
      </button>
    </div>
    ${seg(
      'Length',
      'focus-length',
      LENGTHS.map((l) => [l, `${l} s`]),
      length,
    )}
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
    <p class="caption">
      ${zoom ? 'Drag the frame on the video to choose where.' : 'Drag the box on the video; its corners change its size. What is inside is blurred.'}
    </p>
  </div>`;
}

export const focusChoices = (page, r) =>
  /* HTML */ `<div class="opt-field opt-line look-row">
      <span
        ><b>Zooms</b
        ><span class="caption">Closer on what matters</span></span
      >
      <span class="look-buttons"
        ><button class="btn" data-focus-add="marks" ${(r.marks || []).length ? '' : 'disabled title="No marks in this recording"'}>
          At my marks</button
        ><button class="btn" data-focus-add="zoom">Here</button></span
      >
    </div>
    <div class="opt-field opt-line look-row">
      <span
        ><b>Hide part of the screen</b
        ><span class="caption">An email, a key</span></span
      >
      <span class="look-buttons"
        ><button class="btn" data-focus-add="hide">Here</button></span
      >
    </div>
    ${card(page)}`;

// The Zoom and Hidden lanes: a block for each, placed on the original's time.
export function focusLanes(page, total, lane) {
  const blocks = (list, kind) =>
    list
      .map(
        (item, i) =>
          `<button class="focus-block ${kind} ${item.id === page.focus ? 'sel' : ''}" data-focus-pick="${item.id}" style="left:${(item.from / total) * 100}%;width:${Math.max(((item.to - item.from) / total) * 100, 0.6)}%" aria-label="${kind === 'z' ? 'Zoom' : 'Hidden'} ${i + 1}, ${clock(item.from)} to ${clock(item.to)}" aria-pressed="${item.id === page.focus}"></button>`,
      )
      .join('');
  return (
    (page.zooms.length ? lane('Zoom', blocks(page.zooms, 'z')) : '') +
    (page.hides.length ? lane('Hidden', blocks(page.hides, 'h')) : '')
  );
}

// On the video while one is open: a zoom's frame (moved by dragging) or a hidden part's
// box (moved, and sized by its corners), inside the picture as it will be made.
export function focusOverlay(page) {
  const item = selected(page);
  if (!item || page.cropping) return '';
  const pic = pictureBox(page.look);
  const place = `left:${pic.left * 100}%;top:${pic.top * 100}%;width:${pic.w * 100}%;height:${pic.h * 100}%`;
  if (item.id.startsWith('zoom')) {
    const half = 50 / item.amount;
    return /* HTML */ `<div class="focus-pic" style="${place}" data-drag-area>
      <div
        class="zoom-frame"
        data-drag="zoom"
        style="left:${item.x * 100 - half}%;top:${item.y * 100 - half}%;width:${half * 2}%;height:${half * 2}%"
      >
        <span>${item.amount}×</span>
      </div>
    </div>`;
  }
  const b = item.box;
  return /* HTML */ `<div class="focus-pic" style="${place}" data-drag-area>
    <div
      class="hide-box"
      data-drag="hide"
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
