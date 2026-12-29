// The controls inside Make's cards: a switch row, a named group with its control under
// its name, segmented choices that run the card's width, a row of colours, and actions.
import { esc } from '../shared/dom.js';

// Something that is on or off: its name, a line under it, and a switch at the end, said as a
// switch (role="switch", aria-checked) as every switch in Record.md is.
// key: the page choice it flips (data-choice), or attr: another data attribute.
export const toggle = ({
  key,
  attr = 'choice',
  on,
  label,
  detail = '',
  disabled = false,
}) => {
  const hintId = detail ? `hint-${attr}${key ? `-${key}` : ''}` : '';
  return /* HTML */ `<button
    class="opt-row"
    role="switch"
    aria-checked="${on}"
    aria-label="${esc(label)}"
    ${hintId ? `aria-describedby="${esc(hintId)}"` : ''}
    data-${attr}="${key}"
    ${disabled ? 'disabled' : ''}
  >
    <span class="opt-text"
      ><span class="opt-name">${label}</span
      >${detail ? `<span class="caption" id="${esc(hintId)}">${detail}</span>` : ''}</span
    ><span class="switch" aria-hidden="true"></span>
  </button>`;
};

// A setting: its name, then its control.
export const group = (label, content, extra = '') =>
  /* HTML */ `<div class="make-set ${extra}">
    <span class="make-set-name">${label}</span>
    ${content}
  </div>`;

// Choices of which one is on, across the card. options: [[value, name, hint?]].
export const seg = (label, attr, options, current) =>
  group(
    label,
    /* HTML */ `<span class="seg-full" role="group" aria-label="${esc(label)}">
      ${options
        .map(
          ([value, name, hint]) =>
            `<button class="${current === value ? 'on' : ''}" aria-pressed="${current === value}" data-${attr}="${value}"${hint ? ` title="${esc(hint)}"` : ''}>${name}</button>`,
        )
        .join('')}
    </span>`,
  );

// A row of colours. colours: { id: hex } or { id: [name, hex] }.
export const swatches = (label, attr, colours, current) =>
  group(
    label,
    /* HTML */ `<span class="swatches" role="group" aria-label="${esc(label)}">
      ${Object.entries(colours)
        .map(([id, value]) => {
          const [name, hex] = Array.isArray(value) ? value : [id, value];
          return `<button class="swatch ${current === id ? 'on' : ''}" style="--swatch:${hex}" aria-pressed="${current === id}" aria-label="${esc(name)}" title="${esc(name)}" data-${attr}="${id}"><span class="swatch-chip" aria-hidden="true"></span></button>`;
        })
        .join('')}
    </span>`,
  );

// A setting that is done with buttons: its name and what it does, then the buttons.
export const actions = (label, detail, buttons, controls = '') =>
  group(
    label,
    /* HTML */ `${detail ? `<span class="caption make-set-detail">${detail}</span>` : ''}${controls}<span
        class="make-set-actions"
        >${buttons}</span
      >`,
  );
