// Record.md's mark as inline artwork (option B, chosen by the owner on 1 Dec 2026): a pixel R in
// the text colour with an orange record dot, so it can show state. 'rec' turns the R orange and
// pulses the dot while recording, 'busy' fades the dot while Record.md is working, '' is still.
// The geometry matches build/mark.cjs, which draws the app and menu-bar icons.
const LETTER = [
  'M150 158h54v196h-54z', // stem
  'M204 158h106v42h-106z', // top bar
  'M310 158h54v108h-54z', // right of the loop
  'M204 224h106v42h-106z', // middle bar
  'M248 266h58l62 88h-58z', // leg
];

export const mark = (kind = '', extra = '') =>
  `<svg class="bl ${kind} ${extra}" viewBox="138 92 308 308" aria-hidden="true">${LETTER.map(
    (d) => `<path d="${d}"/>`,
  ).join('')}<circle class="bl-dot" cx="410" cy="150" r="24"/></svg>`;
