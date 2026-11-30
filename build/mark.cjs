// The Record.md mark (option B, chosen by the owner on 1 Dec 2026): a pixel R built like
// Call.md's C, with an orange record dot. One geometry on a 512 grid feeds the app icons, the
// menu-bar icons, the README wordmark (build/make-icons.cjs) and the in-app mark
// (src/ui/shared/mark.js keeps its own copy, since the renderer cannot read build/).
const ORANGE = '#ff4f0a';

// The letter's blocks, then its leg, then the dot.
const R_RECTS = [
  [150, 158, 54, 196], // stem
  [204, 158, 106, 42], // top bar
  [310, 158, 54, 108], // right of the loop
  [204, 224, 106, 42], // middle bar
];
const R_LEG = '248,266 306,266 368,354 310,354';
const DOT = { cx: 410, cy: 150, r: 24 };
// A square frame around the letter and dot, for icons drawn without the app tile.
const GLYPH_BOX = '138 92 308 308';

// One outline, the loop cut out (even-odd), so the blocks show no seams at any size.
const R_PATH = 'M150 158H364V266H306L368 354H310L248 266H204V354H150Z M204 200H310V224H204Z';
const letter = (fill) => `<path d="${R_PATH}" fill="${fill}" fill-rule="evenodd"/>`;
const dot = (fill, { scale = 1, opacity = 1 } = {}) =>
  `<circle cx="${DOT.cx}" cy="${DOT.cy}" r="${(DOT.r * scale).toFixed(2)}" fill="${fill}" opacity="${opacity}"/>`;

// The app icon: the letter in white and the orange dot on a black tile.
const appIcon = () =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect x="34" y="34" width="444" height="444" rx="96" fill="#000"/>${letter('#f7f7f7')}${dot(ORANGE)}</svg>`;

// The letter and dot alone, in the given colours (menu bar, README).
const glyph = (letterFill, dotFill = letterFill, dotStyle) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${GLYPH_BOX}">${letter(letterFill)}${dot(dotFill, dotStyle)}</svg>`;

// The mark beside the name, as one lockup: the R is as tall as a capital and sits on the
// baseline; the dot rises above it.
const LOCKUP_BOX = '150 158 284 196';
const lockupMark = (letterFill, dotFill) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${LOCKUP_BOX}" style="overflow:visible">${letter(letterFill)}${dot(dotFill)}</svg>`;

module.exports = { ORANGE, R_PATH, R_RECTS, R_LEG, DOT, GLYPH_BOX, appIcon, glyph, lockupMark };
