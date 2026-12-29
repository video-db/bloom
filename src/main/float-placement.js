// Where the camera picture goes and how big its window is: on the display being recorded, where
// it is meant to be seen. Where the recorder bar and AI Assist's tip card may go on a system
// that cannot keep a window out of a recording (Linux), and where the card goes
// beside the bar.

const SIDE = { s: 140, m: 200, l: 280 }; // the picture's longer side for each size
const ASPECT = { circle: 1, rounded: 1, wide: 16 / 9, tall: 3 / 4 }; // width over height
const MARGIN = 24; // the gap between the picture and the edge of its display, where it settles
const SNAP_WITHIN = 32; // how near an edge a dropped picture has to be to settle against it

// The camera window's width and height. The size is the picture's longer side; the shape says
// how long the other side is.
function cameraBox(size, shape) {
  const side = SIDE[size] || SIDE.m;
  const aspect = ASPECT[shape] || ASPECT.circle;
  return {
    width: Math.round(aspect < 1 ? side * aspect : side),
    height: Math.round(aspect > 1 ? side / aspect : side),
  };
}

// The camera picture is meant to be seen in a display recording, so it goes on the display
// being recorded when that can be told, and otherwise on the main one.
function cameraDisplay(state, displays, primary) {
  const recorded = String(state.sources.screen || '').split(':')[1];
  return (
    (!state.sources.window &&
      displays.find((d) => String(d.id) === recorded)) ||
    primary ||
    displays[0] ||
    null
  );
}

// Where a window that must not be in a display recording may sit, where the system cannot keep
// it out (Linux): anywhere while a single window is recorded, or on a display other than the
// recorded one. displays: [{ id, workArea }] as Electron's screen module gives them. Returns the
// display to use, or null when there is nowhere the window would stay out of the recording.
function safeDisplay(state, displays, primary) {
  if (!displays.length) return null;
  if (state.sources.window) return primary || displays[0];
  const recorded = String(state.sources.screen || '').split(':')[1];
  // If the recorded display cannot be told apart from the others, nowhere is known safe.
  if (!recorded || !displays.some((d) => String(d.id) === recorded)) return null;
  return displays.find((d) => String(d.id) !== recorded) || null;
}

// Whether `display` is the one being recorded whole.
const recordedWhole = (state, display) =>
  !state.sources.window &&
  !!display &&
  String(display.id) === String(state.sources.screen || '').split(':')[1];

// A number a window position can take. Electron refuses anything that is not a plain whole
// number: a fraction, NaN, a number out of range, and negative zero, which is what rounding
// gives for a spot a fraction left of or above zero.
const LIMIT = 100000;
const whole = (value) =>
  Math.round(Math.max(-LIMIT, Math.min(LIMIT, Number(value) || 0))) || 0;

// Top-left corner for the camera picture of `size` on `display`: where it was last put if that
// is still on this display, otherwise the bottom-left corner.
function placeOn(display, size, saved) {
  const area = display.workArea;
  const inside =
    saved &&
    saved.x >= area.x &&
    saved.y >= area.y &&
    saved.x + size.width <= area.x + area.width &&
    saved.y + size.height <= area.y + area.height;
  const at = inside
    ? saved
    : { x: area.x + MARGIN, y: area.y + area.height - size.height - MARGIN };
  return { x: whole(at.x), y: whole(at.y) };
}

// Where a dropped picture settles. Let go near an edge of its display's work area, it lines up
// a margin away from that edge, and near two edges it goes into the corner. Further than that
// past an edge it is left alone: it is on its way to the next display.
function snapTo(area, box) {
  const settle = (at, length, from, room) => {
    const far = from + room - length; // where the picture touches the far edge
    if (Math.abs(at - from) <= SNAP_WITHIN) return from + MARGIN;
    if (Math.abs(at - far) <= SNAP_WITHIN) return far - MARGIN;
    return at;
  };
  return {
    x: whole(settle(box.x, box.width, area.x, area.width)),
    y: whole(settle(box.y, box.height, area.y, area.height)),
  };
}

function clampCamera(area, box) {
  const within = (value, from, room) => whole(Math.max(from, Math.min(value, from + room)));
  return {
    x: within(box.x, area.x, area.width - box.width),
    y: within(box.y, area.y, area.height - box.height),
  };
}

function cameraCorners(area, box) {
  const left = area.x + MARGIN;
  const right = area.x + area.width - box.width - MARGIN;
  const top = area.y + MARGIN;
  const bottom = area.y + area.height - box.height - MARGIN;
  const at = (x, y) => clampCamera(area, { ...box, x, y });
  return {
    'top-left': at(left, top),
    'top-right': at(right, top),
    'bottom-left': at(left, bottom),
    'bottom-right': at(right, bottom),
  };
}

// Keep a preset's margin, or the same fraction of the distance the picture can
// travel along each axis. A picture dragged partly off an edge comes back inside.
function cameraOnDisplay(from, to, box, corner) {
  if (corner) return cameraCorners(to, box)[corner];
  const across = (axis, length) => {
    const room = from[length] - box[length];
    const fraction = room > 0 ? (box[axis] - from[axis]) / room : 0;
    return to[axis] + fraction * (to[length] - box[length]);
  };
  return clampCamera(to, { ...box, x: across('x', 'width'), y: across('y', 'height') });
}

// The window after a change of size or shape: `box` is its new width and height, and the
// picture's bottom-left corner stays where it was, as far as its display allows.
function reboxed(area, was, box) {
  const at = clampCamera(area, { ...box, x: was.x, y: was.y + was.height - box.height });
  return { ...box, ...at };
}

// The tip card's top-left corner beside the bar, clear of what the bar has open (bar.reach:
// the capsule and its open list, menu or card, when known): above it and centred on the bar,
// else below, else to its right or left, whichever fits in the display's work area `area`.
// With no room anywhere, above the bar, or below it at the top of the screen, as before.
// size: the card's window.
function besideBar(bar, area, size) {
  const clear = bar.reach || bar;
  const within = (value, from, room, length) => Math.max(from, Math.min(value, from + room - length));
  const x = within(bar.x + bar.width / 2 - size.width / 2, area.x, area.width, size.width);
  const middle = within(bar.y + bar.height / 2 - size.height / 2, area.y, area.height, size.height);
  const fits = (at) =>
    at.x >= area.x &&
    at.y >= area.y &&
    at.x + size.width <= area.x + area.width &&
    at.y + size.height <= area.y + area.height;
  const spot =
    [
      { x, y: clear.y - size.height },
      { x, y: clear.y + clear.height },
      { x: clear.x + clear.width, y: middle },
      { x: clear.x - size.width, y: middle },
    ].find(fits) ||
    { x, y: bar.y - size.height >= area.y ? bar.y - size.height : bar.y + bar.height };
  return { x: whole(spot.x), y: whole(spot.y) };
}

// Where AI Assist's tip card goes, or null when it should not show.
// bar: the floating bar's capsule on screen, or null when it is not up; barDisplay: the display
// it is on. system: what the system allows (window-system.js).
// Where windows are kept out of recordings, or a single window is recorded, it is beside the
// bar. On Linux, with a display recorded whole, only a display that is not recorded will do:
// beside the bar if the bar is on one, otherwise at the foot of one; and nowhere on
// Wayland, where it cannot be put there.
function coachSpot({ state, displays, primary, bar, barDisplay, system, size }) {
  if (!bar) return null;
  if (system.protectedFromCapture || state.sources.window)
    return besideBar(bar, barDisplay.workArea, size);
  if (!system.placeable) return null;
  const safe = safeDisplay(state, displays, primary);
  if (!safe) return null;
  if (!recordedWhole(state, barDisplay)) return besideBar(bar, barDisplay.workArea, size);
  const area = safe.workArea;
  return {
    x: whole(area.x + (area.width - size.width) / 2),
    y: whole(area.y + area.height - size.height - MARGIN),
  };
}

module.exports = {
  cameraBox,
  cameraCorners,
  cameraOnDisplay,
  clampCamera,
  cameraDisplay,
  coachSpot,
  placeOn,
  reboxed,
  recordedWhole,
  safeDisplay,
  snapTo,
  whole,
};
