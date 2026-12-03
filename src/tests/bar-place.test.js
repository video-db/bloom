// The recorder bar's lifecycle: where it belongs for each set of facts, and the mover that
// takes it between places without ever leaving it half-way.
const test = require('node:test');
const assert = require('node:assert/strict');
const { barPlace, createGlide } = require('../main/bar-place');

const facts = (over = {}) => ({
  available: true,
  wanted: true,
  dismissed: false,
  phase: 'idle',
  floatingControl: true,
  host: { open: false, focused: false, slot: null },
  ...over,
});
const window = (over = {}) => ({
  host: { open: true, focused: true, slot: { x: 900, y: 40, width: 260, height: 32 }, ...over },
});

test('one place for each set of facts', () => {
  assert.equal(barPlace(facts()), 'floating');
  assert.equal(barPlace(facts({ wanted: false })), 'hidden');
  assert.equal(barPlace(facts({ available: false, ...window() })), 'hidden', 'not before setup');
  // The main window holds the controls while it is open, wanted or not.
  assert.equal(barPlace(facts(window())), 'docked');
  assert.equal(barPlace(facts({ wanted: false, ...window() })), 'docked');
  assert.equal(barPlace(facts(window({ focused: false }))), 'docked', 'behind another app too');
  // Until its page has said where the controls are, it cannot hold them.
  assert.equal(barPlace(facts(window({ slot: null }))), 'floating');
  assert.equal(barPlace(facts(window({ open: false }))), 'floating', 'closed or minimised');
});

test('while recording the controls stay within reach', () => {
  const live = (over) => facts({ phase: 'recording', wanted: false, ...over });
  assert.equal(barPlace(live()), 'floating', 'a recording brings them up');
  assert.equal(barPlace(live(window())), 'docked', 'in the window while it is in front');
  assert.equal(barPlace(live(window({ focused: false }))), 'floating', 'out when another app is');
  assert.equal(barPlace(live({ dismissed: true })), 'hidden', 'closed for this recording');
  assert.equal(barPlace(live({ floatingControl: false })), 'hidden', 'turned off in Settings');
  assert.equal(barPlace(live({ floatingControl: false, ...window() })), 'docked');
  for (const phase of ['starting', 'paused']) assert.equal(barPlace(live({ phase })), 'floating');
  // Stopping is not recording: it is where the person left it.
  assert.equal(barPlace(facts({ phase: 'stopping', wanted: true })), 'floating');
});

// A glide on a clock and a frame timer the test moves by hand.
function world() {
  const drawn = [];
  let time = 0;
  let frame = null;
  const glide = createGlide({
    apply: (pose) => drawn.push({ ...pose }),
    now: () => time,
    every: (fn) => (frame = fn),
    stop: () => (frame = null),
  });
  return {
    glide,
    drawn,
    pass(ms) {
      time += ms;
      frame?.();
    },
    running: () => frame !== null,
  };
}
const home = { x: 700, y: 860, scale: 1, opacity: 1 };
const slot = { x: 1100, y: 56, scale: 0.6, opacity: 0 };

test('a move ends exactly on its target, once', () => {
  const w = world();
  let done = 0;
  w.glide.set(home);
  w.glide.to(slot, 300, () => (done += 1));
  w.pass(100);
  const mid = w.drawn.at(-1);
  assert.ok(mid.x > home.x && mid.x < slot.x && mid.scale < 1 && mid.scale > 0.6);
  assert.equal(done, 0);
  w.pass(250); // past the end, as a late frame is
  assert.deepEqual(w.drawn.at(-1), slot);
  assert.equal(done, 1);
  assert.equal(w.running(), false);
  w.pass(100);
  assert.equal(done, 1, 'no frame after the end');
});

test('a move that interrupts another carries on from where the bar is, and ends at full size', () => {
  const w = world();
  let docked = 0;
  w.glide.set(home);
  w.glide.to(slot, 300, () => (docked += 1));
  w.pass(150);
  const turnedAt = w.drawn.at(-1);
  assert.ok(turnedAt.scale < 1, 'part-way, smaller');
  // The window closes again before the bar has arrived: back it goes.
  w.glide.to(home, 300);
  w.pass(1);
  const first = w.drawn.at(-1);
  assert.ok(Math.abs(first.x - turnedAt.x) < 2 && Math.abs(first.scale - turnedAt.scale) < 0.01);
  w.pass(400);
  assert.deepEqual(w.drawn.at(-1), home, 'full size, where it floats');
  assert.equal(docked, 0, 'the interrupted move never says it arrived');
});

test('with no time to take, or nowhere to start from, it is simply there', () => {
  const w = world();
  let done = 0;
  w.glide.to(home, 300, () => (done += 1)); // never placed before
  assert.deepEqual(w.drawn, [home]);
  w.glide.to(slot, 0, () => (done += 1)); // reduced motion
  assert.deepEqual(w.drawn.at(-1), slot);
  assert.equal(done, 2);
  assert.equal(w.running(), false);
});
