// The recorder bar's lifecycle, as two small pure parts that main/bar-window.js drives.
//
// 1. barPlace: where the bar's controls are, decided from the facts and from nothing else.
//    Every event (a click, a window opening, a recording starting) only changes a fact; the
//    place is then worked out again. No event moves the bar itself, so two events arriving
//    together cannot leave it half-way between places.
// 2. createGlide: the one thing that moves the bar. It holds the bar's pose (where its centre
//    is, how big, how solid) and takes it to another pose over time, always starting from
//    where it is now. A move that interrupts another carries on from there, and every move
//    ends exactly on its target, so the bar cannot be left at a size it was only passing
//    through.
// 3. fitWindow: on Linux, where a window cannot let clicks through, the window round the bar
//    and whatever it has open, so clicks beside it reach the apps below.

const LIVE = ['starting', 'recording', 'paused'];

// available: setup allows the controls at all.
// wanted: the person opened the bar and has not closed it.
// dismissed: they closed it during this recording.
// phase: the recorder's phase. floatingControl: Settings ▸ Show controls on screen.
// host: the main window: { open, focused, slot } (slot: where its title bar draws the
// controls; without one it cannot hold them).
// out: the controls came out of the main window for a recording (another app was in front),
// and the person has not gone back to that window since.
// Returns 'docked' (in the main window's title bar), 'floating' or 'hidden'.
function barPlace({ available, wanted, dismissed, phase, floatingControl, host, out = false }) {
  if (!available) return 'hidden';
  const live = LIVE.includes(phase);
  // In the main window while it is open. During a recording only while it is the window in
  // front: recording another app, the controls stay within reach, floating, and stay out after
  // Stop, ready for the next one, until the person is back in the main window.
  if (host?.open && host.slot && (host.focused || (!live && !out))) return 'docked';
  if (live) return floatingControl && !dismissed ? 'floating' : 'hidden';
  return wanted ? 'floating' : 'hidden';
}

// The bar's window on macOS and Windows: it never changes size, as resizing a
// see-through window flickers on macOS. Wide enough for
// the capsule's middle at its middle and the bar grown by GROWTH to its right, with its shadow.
const BAR_WINDOW = { width: 800, height: 880 };
// The bar between recordings; it grows to the right while recording (ui/bar/bar.css .rbar).
const CAPSULE = { width: 366, height: 54 };
// The coach and Hide window when both show (80), then the rule, Start over and Discard (92).
const GROWTH = 172;

// Round the bar and what it has open on Linux: room for the bar's shadow on every side, and
// for a tooltip above and below it, so naming a button never resizes the window.
const SHADOW = 32;
const TOOLTIP = 40;
const LARGEST = 2000; // no more than this either way, whatever the page says
const ceil = (n) => Math.ceil(Math.max(0, Math.min(LARGEST, Number(n) || 0)));

// centre: the capsule's middle on screen. reach: how far what the page draws goes from that
// middle, { up, down, left, right } (ui/bar/controller.js), or null before it has said.
// wayland: the compositor places the window, so only its size is the app's: it keeps the
// full width and grows downwards, the bar at its top, as what the bar opens shows below it.
// Returns the window's bounds (no x and y on Wayland) and where the capsule's middle is in it.
function fitWindow({ centre, reach, wayland = false }) {
  const half = { width: CAPSULE.width / 2, height: CAPSULE.height / 2 };
  const r = reach || { up: 0, down: 0, left: 0, right: 0 };
  const top = ceil(half.height + TOOLTIP + SHADOW);
  const down = ceil(Math.max(r.down, half.height + TOOLTIP) + SHADOW);
  if (wayland)
    return {
      bounds: { width: BAR_WINDOW.width, height: top + down },
      inner: { x: BAR_WINDOW.width / 2, y: top },
    };
  const up = ceil(Math.max(r.up, half.height + TOOLTIP) + SHADOW);
  // Even about the middle, so what opens above or below, centred in the window, is centred
  // on the bar; the right side has room for the bar to grow while recording.
  const side = ceil(Math.max(r.left, r.right, half.width + GROWTH) + SHADOW);
  return {
    bounds: {
      x: Math.round(centre.x - side),
      y: Math.round(centre.y - up),
      width: side * 2,
      height: up + down,
    },
    inner: { x: side, y: up },
  };
}

const mix = (a, b, t) => a + (b - a) * t;
// Slow, fast, slow: how something that travels across the screen should move.
const eased = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// apply(pose): draw the bar at a pose { x, y, scale, opacity }.
// now, every, stop: the clock and the frame timer, replaced in tests.
function createGlide({
  apply,
  now = () => performance.now(), // never steps backwards, as the wall clock can
  every = (fn) => setInterval(fn, 1000 / 60),
  stop = (timer) => clearInterval(timer),
}) {
  let pose = null;
  let timer = null;
  const halt = () => {
    if (timer !== null) stop(timer);
    timer = null;
  };
  const draw = (next) => {
    pose = { ...next };
    apply(pose);
  };
  return {
    pose: () => pose,
    moving: () => timer !== null,
    // There at once, ending any move under way.
    set(next) {
      halt();
      draw(next);
    },
    // From wherever it is now to `target` over `ms`, then done(). At once when ms is 0 or it
    // has not been anywhere yet.
    to(target, ms, done = () => {}) {
      halt();
      if (!pose || !(ms > 0)) {
        draw(target);
        return done();
      }
      const from = pose;
      const started = now();
      timer = every(() => {
        const t = Math.min(1, (now() - started) / ms);
        if (t === 1) {
          halt();
          draw(target); // exactly, not nearly
          return done();
        }
        const e = eased(t);
        draw({
          x: mix(from.x, target.x, e),
          y: mix(from.y, target.y, e),
          scale: mix(from.scale, target.scale, e),
          opacity: mix(from.opacity, target.opacity, e),
        });
      });
    },
  };
}

module.exports = { barPlace, createGlide, fitWindow, LIVE, BAR_WINDOW, CAPSULE, GROWTH };
