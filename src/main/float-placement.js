// Where the camera picture goes and how big its window is: on the display being recorded, where
// it is meant to be seen. (The recording controls are the recorder bar's, kept out of the
// recording: windows.js.)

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

// The window after a change of size or shape: `box` is its new width and height, and the
// picture's bottom-left corner stays where it was, as far as its display allows.
function reboxed(area, was, box) {
  const within = (value, from, room) =>
    Math.max(from, Math.min(value, from + room));
  return {
    x: whole(within(was.x, area.x, area.width - box.width)),
    y: whole(
      within(was.y + was.height - box.height, area.y, area.height - box.height),
    ),
    ...box,
  };
}

module.exports = { cameraBox, cameraDisplay, placeOn, reboxed, snapTo, whole };
