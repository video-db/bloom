// The recorder bar's window with a stand-in for Electron: what it is told after its page
// reloads, where it goes when displays change, and what it does on each platform.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createBarWindow } = require('../main/bar-window');
const { windowSystem } = require('../main/window-system');

const display = (id, x, width = 1440, height = 900) => ({
  id,
  bounds: { x, y: 0, width, height },
  workArea: { x, y: 25, width, height: height - 25 },
});
const inside = (point, r) =>
  point.x >= r.x && point.x < r.x + r.width && point.y >= r.y && point.y < r.y + r.height;

// Electron's window and screen, as far as the bar uses them.
function fakeElectron({ displays = [display(1, 0)], cursor = { x: 0, y: 0 } } = {}) {
  const made = [];
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.bounds = { x: 0, y: 0, width: options.width, height: options.height };
      this.visible = false;
      this.destroyed = false;
      this.ignore = [];
      this.focusable = options.focusable !== false;
      this.protectedFromCapture = false;
      this.sent = [];
      this.webContents = new EventEmitter();
      this.webContents.send = (channel, message) => this.sent.push(message);
      this.webContents.focus = () => {};
      made.push(this);
    }
    isDestroyed() {
      return this.destroyed;
    }
    isVisible() {
      return this.visible;
    }
    showInactive() {
      this.visible = true;
      this.emit('show');
      // The page is ready at once in this stand-in.
    }
    hide() {
      this.visible = false;
    }
    getPosition() {
      return [this.bounds.x, this.bounds.y];
    }
    setPosition(x, y) {
      this.bounds = { ...this.bounds, x, y };
    }
    getBounds() {
      return { ...this.bounds };
    }
    setBounds(next) {
      // As on Wayland: a window that cannot be resized keeps its size.
      if (!this.resizable && (('width' in next && next.width !== this.bounds.width) || ('height' in next && next.height !== this.bounds.height)))
        return;
      this.bounds = { ...this.bounds, ...next };
    }
    setResizable(value) {
      this.resizable = value;
    }
    setIgnoreMouseEvents(ignore, options) {
      this.ignore.push([ignore, options]);
    }
    setFocusable(value) {
      this.focusable = value;
    }
    setContentProtection(value) {
      this.protectedFromCapture = value;
    }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    // The page loads: ready to show.
    ready() {
      this.emit('ready-to-show');
    }
    // What the page was told, of one type.
    told(type) {
      return this.sent.filter((m) => m.type === type);
    }
  }
  const screen = {
    displays,
    getAllDisplays: () => screen.displays,
    getPrimaryDisplay: () => screen.displays[0],
    getDisplayNearestPoint: (point) =>
      screen.displays.find((d) => inside(point, d.bounds)) || screen.displays[0],
    getDisplayMatching: (r) =>
      screen.getDisplayNearestPoint({ x: r.x + r.width / 2, y: r.y + r.height / 2 }),
    getCursorScreenPoint: () => ({ ...cursor }),
  };
  const powerMonitor = new EventEmitter();
  return { electron: { BrowserWindow: Window, screen, powerMonitor }, made, screen, cursor, powerMonitor };
}

function fakeEngine(over = {}) {
  let state = {
    phase: 'idle',
    account: { status: 'signed-in' },
    permissions: { screen: true, mic: true },
    sources: { screen: 'display:1', window: '', mic: true },
    sample: true, // no source refresh
    ...over,
  };
  const listeners = [];
  return {
    getState: () => state,
    onState: (fn) => listeners.push(fn),
    command() {},
    set(patch) {
      state = { ...state, ...patch };
      for (const fn of listeners) fn(state);
    },
  };
}

function fakePrefs(over = {}) {
  let values = { onboardingComplete: true, floatingControl: true, controlsInRecording: false, ...over };
  return {
    all: () => values,
    set(key, value) {
      values = { ...values, [key]: value };
    },
  };
}

function makeBar({ platform = 'darwin', env = {}, displays, engine = fakeEngine(), prefs = fakePrefs() } = {}) {
  const fake = fakeElectron({ displays });
  const bar = createBarWindow({
    engine,
    prefs,
    webPreferences: {},
    load() {},
    isQuitting: () => false,
    showPanel() {},
    hidePanel() {},
    openOnboarding() {},
    background: true,
    wakeDelayMs: 0,
    system: windowSystem({ platform, env }),
    electron: fake.electron,
  });
  // Shown, its page loaded.
  bar.showBar();
  const win = fake.made[0];
  win.ready();
  return { bar, win, fake, engine, prefs };
}

test('after its page reloads, the bar is told again that it shows and where', () => {
  const { win } = makeBar();
  assert.equal(win.told('shown').length, 1);
  const pose = win.told('pose').at(-1);
  win.sent.length = 0;
  // The first load is not a reload.
  win.webContents.emit('did-finish-load');
  assert.equal(win.sent.length, 0);
  win.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  win.setFocusable(true); // it was typing a note
  win.webContents.emit('did-finish-load');
  assert.deepEqual(win.told('shown'), [{ type: 'shown', entrance: false }]);
  assert.deepEqual(win.told('pose').at(-1), pose, 'the same place, not the window middle');
  assert.equal(win.focusable, false, 'the keyboard went with the page');
});

test('a display unplugged from under the bar sends it back to its place; a changed one keeps it on screen', () => {
  const displays = [display(1, 0), display(2, 1440)];
  const { bar, win, fake, prefs } = makeBar({ displays });
  // Dragged onto the second display.
  fake.cursor.x = 0;
  bar.dragBar({ start: true });
  bar.dragBar({ move: true, dx: 1440, dy: -300 });
  bar.dragBar({ end: true });
  assert.ok(win.bounds.x >= 1440 - 400, 'its window is on the second display');
  assert.ok(prefs.all().barAt.x > 1440);
  // That display goes.
  fake.screen.displays = [display(1, 0)];
  win.sent.length = 0;
  bar.displaysChanged();
  const pose = win.told('pose').at(-1);
  assert.ok(pose, 'the page is told where the bar is now');
  const centre = { x: win.bounds.x + pose.x, y: win.bounds.y + pose.y };
  assert.ok(centre.x > 0 && centre.x < 1440, 'back on the display that is left');
  assert.equal(centre.y, 25 + 875 - 16 - 27, 'at the foot of it');
  // The display shrinks under it: kept within its work area, and told again.
  fake.screen.displays = [display(1, 0, 1280, 700)];
  win.sent.length = 0;
  bar.displaysChanged();
  const after = win.told('pose').at(-1);
  assert.ok(win.bounds.y + after.y <= 25 + 675 - 27, 'still wholly on screen');
});

test('macOS and Windows: one window of fixed size that lets clicks through where it draws nothing', () => {
  for (const platform of ['darwin', 'win32']) {
    const { bar, win } = makeBar({ platform });
    assert.deepEqual(win.ignore[0], [true, { forward: true }]);
    bar.barPointer(true);
    assert.deepEqual(win.ignore.at(-1), [false, { forward: true }]);
    bar.setReach({ up: 470, down: 27, left: 196, right: 196 });
    assert.deepEqual([win.bounds.width, win.bounds.height], [800, 880], 'never resized');
    assert.equal(win.told('pose').at(-1).room, undefined, 'the window top says where things open');
    assert.equal(win.told('system')[0].dragRegion, false);
  }
});

test('Linux on X11: no click-through; the window is the bar and what it has open, and is dragged', () => {
  const { bar, win, fake, prefs } = makeBar({ platform: 'linux', env: { XDG_SESSION_TYPE: 'x11' } });
  assert.equal(win.ignore.length, 0, 'never click-through: Linux cannot forward the pointer');
  bar.barPointer(false);
  assert.equal(win.ignore.length, 0);
  const pose = () => win.told('pose').at(-1);
  const centre = () => ({ x: win.bounds.x + pose().x, y: win.bounds.y + pose().y });
  assert.deepEqual(centre(), { x: 720, y: 25 + 875 - 16 - 27 }, 'at the foot of the display');
  assert.ok(win.bounds.width < 800 && win.bounds.height < 300);
  assert.equal(pose().mid, win.bounds.width / 2);
  assert.equal(pose().room, centre().y - 25, 'the room above it on its display');
  // The chooser opens above it: the window grows to hold it, and the bar does not move.
  const before = centre();
  bar.setReach({ up: 470, down: 27, left: 196, right: 196 });
  assert.deepEqual(centre(), before);
  assert.ok(win.bounds.y <= before.y - 470);
  // Closed again: back to the bar's size.
  bar.setReach({ up: 27, down: 27, left: 183, right: 183 });
  assert.ok(win.bounds.height < 300);
  // Dragged by the cursor, as on the Mac.
  fake.cursor.x = 100;
  fake.cursor.y = 500;
  bar.dragBar({ start: true });
  fake.cursor.x = 0;
  fake.cursor.y = 200;
  bar.dragBar({ move: true });
  bar.dragBar({ end: true });
  assert.deepEqual(centre(), { x: before.x - 100, y: before.y - 300 });
  assert.deepEqual(prefs.all().barAt, centre());
  assert.equal(win.told('system').at(-1).dragRegion, false);
});

test('Linux on Wayland: the compositor places the bar; it is sized, and dragged by its capsule', () => {
  const { bar, win, fake } = makeBar({ platform: 'linux', env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' } });
  assert.equal(win.ignore.length, 0);
  assert.deepEqual([win.bounds.x, win.bounds.y], [0, 0], 'never placed by the app');
  assert.equal(win.bounds.width, 800);
  const pose = win.told('pose').at(-1);
  assert.equal(pose.x, 400);
  assert.equal(pose.room, 0, 'what it opens goes below it');
  assert.equal(win.told('system').at(-1).dragRegion, true, 'the capsule is a drag region');
  const height = win.bounds.height;
  bar.setReach({ up: 27, down: 470, left: 196, right: 196 });
  assert.ok(win.bounds.height >= height + 400, 'grows downwards to hold the chooser');
  assert.deepEqual([win.bounds.x, win.bounds.y], [0, 0]);
  // No cursor to follow: the page's own drag does nothing.
  const sent = win.sent.length;
  fake.cursor.x = 500;
  bar.dragBar({ start: true });
  bar.dragBar({ move: true, dx: 300, dy: 0 });
  assert.equal(win.sent.length, sent);
});

test('which system: Wayland only as a native Wayland client', () => {
  const linux = (env, ozone) => windowSystem({ platform: 'linux', env, ozone });
  assert.equal(linux({ XDG_SESSION_TYPE: 'wayland' }).wayland, true);
  assert.equal(linux({ WAYLAND_DISPLAY: 'wayland-0' }).wayland, true);
  assert.equal(linux({ XDG_SESSION_TYPE: 'wayland' }, 'x11').placeable, true, 'through XWayland');
  assert.equal(linux({ XDG_SESSION_TYPE: 'x11' }).wayland, false);
  assert.equal(linux({}, 'wayland').wayland, true);
  assert.equal(linux({ XDG_SESSION_TYPE: 'wayland', ELECTRON_OZONE_PLATFORM_HINT: 'x11' }).wayland, false);
  for (const platform of ['darwin', 'win32']) {
    const s = windowSystem({ platform, env: { XDG_SESSION_TYPE: 'wayland' } });
    assert.deepEqual([s.clickThrough, s.protectedFromCapture, s.placeable], [true, true, true]);
  }
  const x11 = linux({});
  assert.deepEqual([x11.clickThrough, x11.protectedFromCapture, x11.placeable], [false, false, true]);
});

test('Linux: the bar keeps off the display being recorded when there is another', () => {
  const displays = [display(1, 0), display(2, 1440)];
  const centreOf = (win) => {
    const pose = win.told('pose').at(-1);
    return { x: win.bounds.x + pose.x, y: win.bounds.y + pose.y };
  };
  // macOS: on the recorded display, kept out by the system.
  const mac = makeBar({ displays });
  assert.ok(centreOf(mac.win).x < 1440);
  mac.engine.set({ phase: 'starting' });
  assert.ok(centreOf(mac.win).x < 1440);
  // Linux: it opens on the other display.
  const linux = makeBar({ platform: 'linux', displays });
  assert.ok(centreOf(linux.win).x > 1440);
  // Dragged onto the recorded display, it moves off as the recording starts.
  linux.bar.dragBar({ start: true });
  linux.bar.dragBar({ move: true, dx: -1440, dy: 0 });
  linux.bar.dragBar({ end: true });
  assert.ok(centreOf(linux.win).x < 1440);
  linux.engine.set({ phase: 'starting' });
  assert.ok(centreOf(linux.win).x > 1440, 'moved to the display not recorded');
  // Dragged back during the recording, it is left there: the person chose it.
  linux.bar.dragBar({ start: true });
  linux.bar.dragBar({ move: true, dx: -1440, dy: 0 });
  linux.bar.dragBar({ end: true });
  linux.engine.set({ phase: 'recording' });
  assert.ok(centreOf(linux.win).x < 1440);
  // With Show the controls in recordings on, or one display, it stays where it is.
  const shown = makeBar({ platform: 'linux', displays, prefs: fakePrefs({ controlsInRecording: true }) });
  assert.ok(centreOf(shown.win).x < 1440);
  const single = makeBar({ platform: 'linux' });
  single.engine.set({ phase: 'starting' });
  assert.ok(centreOf(single.win).x < 1440);
});

test('what floats beside the bar is told when the bar moves or opens something', () => {
  const { bar } = makeBar({ engine: fakeEngine({ phase: 'paused' }) });
  let told = 0;
  bar.onMoved(() => told++);
  bar.dragBar({ start: true });
  bar.dragBar({ move: true, dx: 40, dy: -20 });
  assert.equal(told, 1, 'dragged while paused');
  bar.setReach({ up: 300, down: 27, left: 196, right: 196 });
  assert.equal(told, 2, 'a list opened');
  const at = bar.barBounds();
  assert.deepEqual(at.reach, { x: at.x + 183 - 196, y: at.y + 27 - 300, width: 392, height: 327 });
});

test('stopped while another app is in front, the bar stays out of the main window behind it', () => {
  const { bar, win, engine } = makeBar();
  bar.setReducedMotion(true);
  const slot = { x: 900, y: 40, width: 260, height: 32 };
  bar.setHost({ open: true, focused: true, slot });
  assert.equal(bar.place(), 'docked');
  engine.set({ phase: 'recording' });
  assert.equal(bar.place(), 'docked', 'started from the main window');
  bar.setHost({ open: true, focused: false, slot }); // the app being recorded comes in front
  assert.equal(bar.place(), 'floating');
  for (const phase of ['stopping', 'saving', 'finished']) engine.set({ phase });
  assert.equal(bar.place(), 'floating', 'after Stop it is still where the person is');
  assert.equal(win.visible, true);
  // Back in the main window, it docks there, and stays while that window is open.
  bar.setHost({ open: true, focused: true, slot });
  assert.equal(bar.place(), 'docked');
  bar.setHost({ open: true, focused: false, slot });
  assert.equal(bar.place(), 'docked', 'between recordings, behind another app too');
});

test('out of the main window, the bar goes back where it was floating, not to the recorded display', () => {
  const displays = [display(1, 0), display(2, 1440)];
  // The second display is the one to record; the bar was moved to the first.
  const engine = fakeEngine({ sources: { screen: 'display:2', window: '', mic: true } });
  const { bar, win } = makeBar({ displays, engine });
  bar.setReducedMotion(true);
  const centre = () => {
    const pose = win.told('pose').at(-1);
    return { x: win.bounds.x + pose.x, y: win.bounds.y + pose.y };
  };
  assert.ok(centre().x > 1440, 'it opens on the display to be recorded');
  bar.dragBar({ start: true });
  bar.dragBar({ move: true, dx: -1700, dy: -300 });
  bar.dragBar({ end: true });
  const was = centre();
  assert.ok(was.x < 1440, 'dragged onto the first display');
  const slot = { x: 1700, y: 40, width: 260, height: 32 };
  bar.setHost({ open: true, focused: true, slot });
  assert.equal(bar.place(), 'docked');
  assert.equal(win.visible, false);
  bar.setHost({ open: false, focused: false, slot });
  assert.equal(bar.place(), 'floating');
  assert.deepEqual(centre(), was, 'exactly where it was');
  // Shown again after Close, it goes to its place on the display to be recorded, as before.
  bar.closeBar();
  bar.showBar();
  assert.ok(centre().x > 1440);
});

test('Windows: the bar takes its clicks again after a reconnect, unlock, wake, display change or being shown again', async () => {
  const { bar, win, fake, engine } = makeBar({ platform: 'win32' });
  const pose = win.told('pose').at(-1);
  const centre = { x: win.bounds.x + pose.x, y: win.bounds.y + pose.y };
  // The pointer rests on the capsule and does not move.
  fake.cursor.x = centre.x;
  fake.cursor.y = centre.y;
  const recovered = (why) => {
    const [off, on] = win.ignore.slice(-2);
    assert.deepEqual(off, [false, undefined], `${why}: forwarding off`);
    assert.deepEqual(on, [false, { forward: true }], `${why}: and on again, taking the click on the capsule`);
    assert.deepEqual(
      win.told('pointer').at(-1),
      { type: 'pointer', x: centre.x - win.bounds.x, y: centre.y - win.bounds.y },
      `${why}: the page is told where the pointer is`,
    );
  };
  // Shown, with the pointer elsewhere: forwarding applied afresh, clicks go through.
  assert.deepEqual(win.ignore.slice(-2), [[false, undefined], [true, { forward: true }]]);
  assert.equal(win.told('pointer').length, 1);
  for (const event of ['unlock-screen', 'resume']) {
    win.ignore.length = 0;
    win.sent.length = 0;
    fake.powerMonitor.emit(event);
    assert.equal(win.ignore.length, 0, `${event}: a moment later, once the desktop is back`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    recovered(event);
  }
  // A remote reconnect or a display change.
  win.sent.length = 0;
  bar.displaysChanged();
  recovered('display change');
  // Hidden and shown again.
  bar.closeBar();
  assert.equal(win.visible, false);
  bar.showBar();
  recovered('shown again');
  // Off the capsule: clicks go through, still forwarded so the page hears the pointer arrive.
  fake.cursor.x = centre.x + 300;
  bar.displaysChanged();
  assert.deepEqual(win.ignore.at(-1), [true, { forward: true }]);
  // While recording the capsule is wider (Stop is to its right).
  engine.set({ phase: 'recording' });
  fake.cursor.x = centre.x + 366 / 2 + 100;
  bar.displaysChanged();
  assert.deepEqual(win.ignore.at(-1), [false, { forward: true }]);
  // Hidden: nothing to recover.
  bar.closeBar();
  win.ignore.length = 0;
  fake.powerMonitor.emit('unlock-screen');
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(win.ignore.length, 0);
});

test('macOS and Linux: no input recovery (Windows only)', async () => {
  for (const [platform, env] of [['darwin', {}], ['linux', { XDG_SESSION_TYPE: 'x11' }]]) {
    const { bar, win, fake } = makeBar({ platform, env });
    const before = win.ignore.length;
    fake.powerMonitor.emit('unlock-screen');
    fake.powerMonitor.emit('resume');
    await new Promise((resolve) => setTimeout(resolve, 5));
    bar.displaysChanged();
    assert.equal(win.ignore.length, before, platform);
    assert.equal(win.told('pointer').length, 0, platform);
  }
  assert.equal(windowSystem({ platform: 'win32' }).inputRecovery, true);
  assert.equal(windowSystem({ platform: 'darwin' }).inputRecovery, false);
});

test('the bar page says at once what is under a pointer main reports, without waiting for it to move', async () => {
  const sent = [];
  const listeners = {};
  const drawn = []; // hover or tooltip drawn: none without a move
  const element = (solid) => ({
    classList: { add: (name) => drawn.push(name), remove() {} },
    closest: (selector) => (solid ? { classList: { add: (name) => drawn.push(name), remove() {} }, dataset: { tip: 'Record' }, closest: () => null } : null),
  });
  const under = { at: element(true) };
  const saved = { document: globalThis.document, window: globalThis.window };
  globalThis.document = {
    addEventListener: (name, fn) => (listeners[name] = fn),
    elementFromPoint: () => under.at,
    createElement: () => drawn.push('tooltip'),
  };
  globalThis.window = { bloom: { ui: (name, args) => sent.push([name, args]) } };
  try {
    const { bindBarPointer } = await import('../ui/bar/pointer.js');
    const root = { addEventListener() {} };
    const pointer = bindBarPointer(root);
    pointer.at(400, 440);
    assert.deepEqual(sent.at(-1), ['bar-pointer', { inside: true }]);
    under.at = element(false);
    pointer.at(10, 10);
    assert.deepEqual(sent.at(-1), ['bar-pointer', { inside: false }]);
    under.at = null; // outside the page
    pointer.at(-5, -5);
    assert.deepEqual(sent.at(-1), ['bar-pointer', { inside: false }]);
    assert.deepEqual(drawn, [], 'no hover or tooltip until the pointer moves');
  } finally {
    globalThis.document = saved.document;
    globalThis.window = saved.window;
  }
});

test('each new state places the bar from that state, without reading the whole state again', () => {
  const engine = fakeEngine();
  const { win } = makeBar({ engine });
  let reads = 0;
  const read = engine.getState;
  engine.getState = () => (reads++, read());
  for (let second = 1; second <= 10; second++) engine.set({ phase: 'recording', elapsed: second });
  assert.equal(reads, 0, 'a copy of the library once a second, for nothing');
  assert.equal(win.isVisible(), true);
});
