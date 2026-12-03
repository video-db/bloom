// The recorder bar's window with a stand-in for Electron: what it is told after its page
// reloads, where it goes when displays change, and what it does on each platform (ADR 0026).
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
      this.bounds = { ...this.bounds, ...next };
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
    getCursorScreenPoint: () => cursor,
  };
  return { electron: { BrowserWindow: Window, screen }, made, screen, cursor };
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
