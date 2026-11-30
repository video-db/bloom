// Record.md's mark as inline artwork (option B, chosen by the owner on 1 Dec 2026): a pixel R in
// the text colour with an orange record dot, so it can show state. 'rec' turns the R orange and
// pulses the dot while recording, 'busy' fades the dot while Record.md is working, '' is still.
// The geometry matches build/mark.cjs, which draws the app and menu-bar icons. The box is the
// letter alone: sized to the capital height and sat on the baseline, the R reads as part of the
// word beside it, and the dot rises above like a superscript.
// One outline with the loop cut out (even-odd): the stem, the loop and the leg, without seams.
const LETTER = 'M150 158H364V266H306L368 354H310L248 266H204V354H150Z M204 200H310V224H204Z';

export const mark = (kind = '', extra = '') =>
  `<svg class="bl ${kind} ${extra}" viewBox="150 158 284 196" aria-hidden="true"><path d="${LETTER}" fill-rule="evenodd"/><circle class="bl-dot" cx="410" cy="150" r="24"/></svg>`;
