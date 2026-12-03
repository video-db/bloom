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

const LIVE = ['starting', 'recording', 'paused'];

// available: setup allows the controls at all.
// wanted: the person opened the bar and has not closed it.
// dismissed: they closed it during this recording.
// phase: the recorder's phase. floatingControl: Settings ▸ Show controls on screen.
// host: the main window: { open, focused, slot } (slot: where its title bar draws the
// controls; without one it cannot hold them).
// Returns 'docked' (in the main window's title bar), 'floating' or 'hidden'.
function barPlace({ available, wanted, dismissed, phase, floatingControl, host }) {
  if (!available) return 'hidden';
  const live = LIVE.includes(phase);
  // In the main window while it is open. During a recording only while it is the window in
  // front: recording another app, the controls stay within reach, floating (ADR 0016).
  if (host?.open && host.slot && (!live || host.focused)) return 'docked';
  if (live) return floatingControl && !dismissed ? 'floating' : 'hidden';
  return wanted ? 'floating' : 'hidden';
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

module.exports = { barPlace, createGlide, LIVE };
