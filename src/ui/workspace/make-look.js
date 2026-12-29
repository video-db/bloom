// Make: how subtitles and the recording look. The Captions and Look sections of the panel,
// and what the player shows of them before anything is made. The names of styles and
// colours are the engine's (editing.js), which turns them into VideoDB's settings.
import { cropInsets, cropTagStyle } from './crop-drag.js';
import { esc } from '../shared/dom.js';
import { toggle, group, seg, swatches, actions } from './make-controls.js';

export const CAPTION_STYLES = [
  ['clean', 'Clean', 'plain'],
  ['boxed', 'Boxed', 'plain'],
  ['karaoke', 'Karaoke', 'fills in'],
  ['highlight', 'Highlight', 'box moves'],
  ['pop', 'Bold pop', 'one word'],
  ['supersize', 'Supersize', 'word grows'],
];
// The styles that mark the word being said, so a highlight colour means something.
const MARKED = new Set(['karaoke', 'highlight', 'pop', 'supersize']);
export const HIGHLIGHTS = {
  yellow: '#ffd400',
  orange: '#ff6a2b',
  green: '#38c172',
  blue: '#4d8dff',
  pink: '#ff5fa2',
  white: '#ffffff',
};
export const BACKDROPS = {
  graphite: ['Graphite', '#2b2f3a'],
  cream: ['Cream', '#f2efe9'],
  navy: ['Navy', '#1e3a5f'],
  plum: ['Plum', '#5b3b8c'],
  ember: ['Ember', '#c43400'],
  white: ['White', '#ffffff'],
};
// Rendered preview markup references the fixed tokens so colour updates flow from tokens.css
// while exported HIGHLIGHTS and BACKDROPS keep their hex values for callers.
const markToken = (id) => `var(--mark-${id in HIGHLIGHTS ? id : 'yellow'})`;
const backdropToken = (id) =>
  `var(--backdrop-${id in BACKDROPS ? id : 'graphite'})`;
const HIGHLIGHT_SWATCHES = Object.fromEntries(
  Object.keys(HIGHLIGHTS).map((id) => [id, [id, markToken(id)]]),
);
const BACKDROP_SWATCHES = Object.fromEntries(
  Object.entries(BACKDROPS).map(([id, [name]]) => [id, [name, backdropToken(id)]]),
);
const PADDING = { S: 0.92, M: 0.86, L: 0.8 }; // as editing.js
const POSITIONS = [
  ['top', 'Top'],
  ['middle', 'Middle'],
  ['bottom', 'Bottom'],
];
const SIZES = [
  ['S', 'S'],
  ['M', 'M'],
  ['L', 'L'],
];
const SIDES = ['top', 'right', 'bottom', 'left'];

export const freshCaption = () => ({
  style: 'clean',
  size: 'M',
  position: 'bottom',
  colour: 'yellow',
});
export const freshLook = () => ({
  frame: false,
  padding: 'M',
  background: 'graphite',
  crop: null, // { top, right, bottom, left } as parts of the frame
});
const cropped = (crop) => !!crop && SIDES.some((side) => crop[side] > 0);

// Reset in the open editor overrides any earlier crop.
export function cropForMake(page) {
  const crop = page.cropping ?? page.look?.crop;
  return cropped(crop) ? crop : null;
}

// A line of what was said, in a style: the third word is the one being said.
const sample = (style, words) => {
  const list = words.length ? words : ['What', 'was', 'said', 'shows', 'here'];
  if (style === 'pop')
    return `<span class="w">${esc(list[Math.min(2, list.length - 1)])}</span>`;
  return list
    .map((w, i) =>
      i === 2 || (style === 'karaoke' && i < 2)
        ? `<span class="w">${esc(w)}</span>`
        : esc(w),
    )
    .join(' ');
};
const firstWords = (r) =>
  String(r.paragraphs?.[0]?.text || r.transcript || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);

// The Captions section's summary and choices.
export const captionSummary = (page, on) =>
  on
    ? `${CAPTION_STYLES.find(([id]) => id === page.caption.style)?.[1] || 'Clean'} · ${page.caption.position}`
    : 'Off';
export const captionChoices = (page) => {
  const c = page.caption;
  return /* HTML */ `${group(
    'Style',
    /* HTML */ `<div class="cap-styles" role="group" aria-label="Caption style">
      ${CAPTION_STYLES.map(
        ([id, name, hint]) =>
          /* HTML */ `<button
            class="cap-style ${c.style === id ? 'on' : ''}"
            aria-pressed="${c.style === id}"
            data-caption-style="${id}"
          >
            <span class="cap-frame" aria-hidden="true"
              ><span
                class="cap ${id}"
                style="--mark:${markToken(c.colour)}"
                >${sample(id, ['Said', 'word', 'by', 'word'])}</span
              ></span
            ><span class="cap-name"
              >${name}<span class="caption">${hint}</span></span
            >
          </button>`,
      ).join('')}
    </div>`,
  )}
    ${seg('Size', 'caption-size', SIZES, c.size)}
    ${seg('Position', 'caption-position', POSITIONS, c.position)}
    ${
      MARKED.has(c.style)
        ? swatches('Highlight', 'highlight', HIGHLIGHT_SWATCHES, c.colour)
        : ''
    }`;
};

const minusSvg = `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3.5 8h9"/></svg>`;
const plusSvg = `<svg class="ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>`;

function cropFields(box) {
  const insets = cropInsets(box);
  const fields = insets.map(({ side, value, max, limited }) => {
    const name = side[0].toUpperCase() + side.slice(1);
    const step = (direction, sign, disabled) => {
      const label = `Move ${side} edge ${direction}`;
      return `<button type="button" class="icon-button crop-step-btn" data-crop-${direction}="${side}"
        aria-label="${label}" title="${label}"${disabled ? ' aria-disabled="true"' : ''}>${sign}</button>`;
    };
    return /* HTML */ `<div class="crop-edge-item">
      <label class="crop-edge-lbl" for="crop-${side}">${name}</label>
      <div class="crop-step-field">
        ${step('out', minusSvg)}
        <span class="crop-step-val">
          <input type="number" id="crop-${side}" data-inset="${side}" aria-label="${name} inset, percent"
            min="0" max="${max}" step="any" value="${value}" /><span class="crop-unit">%</span>
        </span>
        ${step('in', plusSvg, limited)}
      </div>
    </div>`;
  });
  return `<div class="crop-edges">${fields.join('')}</div>
    <p class="caption crop-limit" role="status"${insets.some((edge) => edge.limited) ? '' : ' hidden'}>Minimum crop size is 10%.</p>`;
}

// The Look section's summary and choices.
export const lookSummary = (look) =>
  [
    look.frame && `Framed · ${BACKDROPS[look.background][0]}`,
    cropped(look.crop) && 'Cropped',
  ]
    .filter(Boolean)
    .join(' · ') || 'Off';
export const lookChoices = (page) => {
  const look = page.look;
  return /* HTML */ `${toggle({
      attr: 'look-frame',
      key: '',
      on: look.frame,
      label: 'Frame',
      detail: 'The recording on a background, with a margin',
    })}
    ${
      look.frame
        ? `${seg('Padding', 'padding', SIZES, look.padding)}${swatches('Background', 'backdrop', BACKDROP_SWATCHES, look.background)}`
        : ''
    }
    ${actions(
      'Crop',
      page.cropping
        ? 'Adjust edges below, or drag or use arrows on the frame.'
        : cropped(look.crop)
          ? 'Only part of the screen is kept.'
          : 'Keep only part of the screen.',
      page.cropping
        ? '<button class="btn" data-crop="reset">Reset</button><button class="btn pri" data-crop="done">Done</button>'
        : `<button class="btn" data-crop="start">${cropped(look.crop) ? 'Change crop' : 'Crop…'}</button>${cropped(look.crop) ? '<button class="btn" data-crop="remove">Remove</button>' : ''}`,
      page.cropping ? cropFields(page.cropping) : '',
    )}`;
};

// What the player shows of the look: the frame's background and margin and the crop,
// drawn on the original by the window. Not while the crop is being drawn.
export function playerLook(page) {
  const look = page.look;
  if (page.cropping) return { cls: '', video: '' };
  const style = [];
  if (cropped(look.crop)) {
    const c = look.crop;
    style.push(
      `object-view-box:inset(${SIDES.map((side) => `${(c[side] * 100).toFixed(2)}%`).join(' ')})`,
    );
  }
  if (look.frame) style.push(`transform:scale(${PADDING[look.padding]})`);
  return {
    cls: look.frame ? 'framed' : '',
    player: look.frame ? `--backdrop:${backdropToken(look.background)}` : '',
    video: style.join(';'),
  };
}

// Subtitles over the picture while it is paused: the first words, in the chosen style.
export function captionPreview(r, page, on) {
  if (!on) return '';
  const c = page.caption;
  return `<div class="cap-preview ${c.position} size-${c.size}" aria-hidden="true"><span class="cap ${c.style}" style="--mark:${markToken(c.colour)}">${sample(c.style, firstWords(r))}</span></div>`;
}

// While cropping: a frame with a handle at each corner, over the whole picture.
export function cropEditor(page) {
  if (!page.cropping) return '';
  const c = page.cropping;
  return /* HTML */ `<div class="crop-edit" data-crop-area>
    <span class="sr-only" id="crop-edges-help">Arrows move the whole frame. Shift+arrows resize from the right and bottom edges.</span>
    <div
      class="crop-box"
      role="group"
      tabindex="0"
      aria-label="Crop area"
      aria-describedby="crop-keys crop-edges-help"
      data-crop-handle="move"
      style="top:${c.top * 100}%;right:${c.right * 100}%;bottom:${c.bottom * 100}%;left:${c.left * 100}%"
    >
      ${['nw', 'ne', 'sw', 'se']
        .map(
          (corner) =>
            `<i class="crop-handle ${corner}" data-crop-handle="${corner}"></i>`,
        )
        .join('')}
      <span class="crop-min-tag" style="${cropTagStyle(c)}" aria-hidden="true"${cropInsets(c).some((edge) => edge.limited) ? '' : ' hidden'}>10% min</span>
    </div>
    <span class="crop-hint" id="crop-keys">Arrows move · Shift+arrows resize</span>
  </div>`;
}
