// Make: how subtitles and the recording look. The Captions and Look sections of the panel,
// and what the player shows of them before anything is made. The names of styles and
// colours are the engine's (editing.js), which turns them into VideoDB's settings.
import { esc } from '../shared/dom.js';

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
const PADDING = { S: 0.92, M: 0.86, L: 0.8 }; // as editing.js
const COLOURS = [
  ['none', 'None'],
  ['brighter', 'Brighter'],
  ['contrast', 'Contrast'],
  ['mono', 'Mono'],
];
const TONE = {
  brighter: 'brightness(1.12) saturate(1.1)',
  contrast: 'contrast(1.25)',
  mono: 'grayscale(1)',
};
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
  colour: 'none',
});
const cropped = (crop) => !!crop && SIDES.some((side) => crop[side] > 0);

// A small segmented control. attr: the data attribute its buttons carry.
const seg = (label, attr, options, current) =>
  /* HTML */ `<div class="opt-field opt-line">
    <span class="caption">${label}</span>
    <span class="mini-seg" role="group" aria-label="${label}">
      ${options
        .map(
          ([id, name]) =>
            `<button class="${current === id ? 'on' : ''}" aria-pressed="${current === id}" data-${attr}="${id}">${name}</button>`,
        )
        .join('')}
    </span>
  </div>`;
const swatches = (label, attr, colours, current) =>
  /* HTML */ `<div class="opt-field opt-line">
    <span class="caption">${label}</span>
    <span class="swatches" role="group" aria-label="${label}">
      ${Object.entries(colours)
        .map(([id, value]) => {
          const [name, hex] = Array.isArray(value) ? value : [id, value];
          return `<button class="swatch ${current === id ? 'on' : ''}" style="--swatch:${hex}" aria-pressed="${current === id}" aria-label="${esc(name)}" title="${esc(name)}" data-${attr}="${id}"></button>`;
        })
        .join('')}
    </span>
  </div>`;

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
  return /* HTML */ `<div
      class="cap-styles"
      role="group"
      aria-label="Caption style"
    >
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
                style="--mark:${HIGHLIGHTS[c.colour]}"
                >${sample(id, ['Said', 'word', 'by', 'word'])}</span
              ></span
            ><span class="cap-name"
              >${name}<span class="caption">${hint}</span></span
            >
          </button>`,
      ).join('')}
    </div>
    ${seg('Size', 'caption-size', SIZES, c.size)}
    ${seg('Position', 'caption-position', POSITIONS, c.position)}
    ${
      MARKED.has(c.style)
        ? swatches('Highlight', 'highlight', HIGHLIGHTS, c.colour)
        : ''
    }`;
};

// The Look section's summary and choices.
export const lookSummary = (look) =>
  [
    look.frame && `Framed · ${BACKDROPS[look.background][0]}`,
    cropped(look.crop) && 'Cropped',
    look.colour !== 'none' &&
      COLOURS.find(([id]) => id === look.colour)?.[1],
  ]
    .filter(Boolean)
    .join(' · ') || 'Off';
export const lookChoices = (page) => {
  const look = page.look;
  return /* HTML */ `<button
      class="opt-row"
      role="checkbox"
      aria-checked="${look.frame}"
      data-look-frame
    >
      <span class="opt-check">${look.frame ? '✓' : ''}</span
      ><span>Frame</span
      ><span class="caption">on a background</span>
    </button>
    ${
      look.frame
        ? `${seg('Padding', 'padding', SIZES, look.padding)}${swatches('Background', 'backdrop', BACKDROPS, look.background)}`
        : ''
    }
    <div class="opt-field opt-line look-row">
      <span
        ><b>Crop</b
        ><span class="caption"
          >${
            page.cropping
              ? 'Drag the frame on the video'
              : cropped(look.crop)
                ? 'Part of the screen'
                : 'Keep part of the screen'
          }</span
        ></span
      >
      ${
        page.cropping
          ? '<span class="look-buttons"><button class="btn" data-crop="reset">Reset</button><button class="btn pri" data-crop="done">Done</button></span>'
          : `<span class="look-buttons">${cropped(look.crop) ? '<button class="btn" data-crop="remove">Remove</button>' : ''}<button class="btn" data-crop="start">${cropped(look.crop) ? 'Change…' : 'Crop…'}</button></span>`
      }
    </div>
    ${seg('Colour', 'colour', COLOURS, look.colour)}`;
};

// What the player shows of the look: the frame's background and margin, the crop and
// the colour, drawn on the original by the window. Not while the crop is being drawn.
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
  if (TONE[look.colour]) style.push(`filter:${TONE[look.colour]}`);
  return {
    cls: look.frame ? 'framed' : '',
    player: look.frame ? `--backdrop:${BACKDROPS[look.background][1]}` : '',
    video: style.join(';'),
  };
}

// Subtitles over the picture while it is paused: the first words, in the chosen style.
export function captionPreview(r, page, on) {
  if (!on) return '';
  const c = page.caption;
  return `<div class="cap-preview ${c.position} size-${c.size}" aria-hidden="true"><span class="cap ${c.style}" style="--mark:${HIGHLIGHTS[c.colour]}">${sample(c.style, firstWords(r))}</span></div>`;
}

// While cropping: a frame with a handle at each corner, over the whole picture.
export function cropEditor(page) {
  if (!page.cropping) return '';
  const c = page.cropping;
  return /* HTML */ `<div class="crop-edit" data-crop-area>
    <div
      class="crop-box"
      data-crop-handle="move"
      style="top:${c.top * 100}%;right:${c.right * 100}%;bottom:${c.bottom * 100}%;left:${c.left * 100}%"
    >
      ${['nw', 'ne', 'sw', 'se']
        .map(
          (corner) =>
            `<i class="crop-handle ${corner}" data-crop-handle="${corner}"></i>`,
        )
        .join('')}
    </div>
  </div>`;
}
