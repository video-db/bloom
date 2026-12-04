// A drag moves elements on the page directly and draws the page once it is let go. A redraw
// in the middle (new state from the engine) would put new elements in their place and leave
// the drag moving ones no longer shown, so redraws wait until the drag ends.
let held = false;
let missed = false;

export function holdRedraws() {
  held = true;
}

// Returns true when a redraw waited: the drag's end draws the page.
export function releaseRedraws() {
  const waited = missed;
  held = false;
  missed = false;
  return waited;
}

// app.js asks before each redraw: true means wait.
export function redrawHeld() {
  if (held) missed = true;
  return held;
}
