// The main window and the tray panel are kept out of recordings where the system allows it, as
// the recorder bar is, with a stand-in for Electron's windows.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createWindows } = require('../main/windows');
const { windowSystem } = require('../main/window-system');

function fakeElectron() {
  const made = [];
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.destroyed = false;
      this.visible = false;
      this.protection = []; // every setContentProtection call, in order
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, {
        send() {},
        reload() {},
        getURL: () => '',
        isDevToolsOpened: () => false,
      });
      made.push(this);
    }
    get surface() {
      return this.loaded?.query?.surface;
    }
    loadFile(_file, options) {
      this.loaded = options;
    }
    setContentProtection(on) {
      this.protection.push(on);
    }
    isDestroyed() {
      return this.destroyed;
    }
    isVisible() {
      return this.visible;
    }
    isMinimized() {
      return false;
    }
    isFocused() {
      return false;
    }
    show() {
      this.visible = true;
    }
    showInactive() {
      this.visible = true;
    }
    hide() {
      this.visible = false;
    }
    focus() {}
    close() {
      this.emit('close', { preventDefault() {} });
      this.destroyed = true;
      this.visible = false;
      this.emit('closed');
    }
    getSize() {
      return [340, 480];
    }
    setSize() {}
    setPosition() {}
    getBounds() {
      return { x: 0, y: 0, width: 340, height: 480 };
    }
    getContentBounds() {
      return this.getBounds();
    }
    setBounds() {}
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    setIgnoreMouseEvents() {}
    setBackgroundColor() {}
  }
  const display = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 875 } };
  const screen = {
    getAllDisplays: () => [display],
    getPrimaryDisplay: () => display,
    getDisplayNearestPoint: () => display,
    getDisplayMatching: () => display,
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  };
  return { electron: { BrowserWindow: Window, screen, powerMonitor: new EventEmitter() }, made };
}

function setup({ platform = 'darwin', prefs: over = {}, captureVisible } = {}) {
  const fake = fakeElectron();
  let values = { onboardingComplete: true, floatingControl: false, controlsInRecording: false, ...over };
  const prefs = {
    all: () => values,
    set(key, value) {
      values = { ...values, [key]: value };
    },
  };
  const state = {
    phase: 'idle',
    sample: true, // setup is done and no sources are read
    account: { status: 'signed-in' },
    permissions: { screen: true, mic: true },
    sources: { screen: 'display:1', window: '', mic: true },
    channels: { displays: [{ id: 'display:1' }] },
  };
  const windows = createWindows({
    ui: '/ui',
    preload: '/preload.js',
    keepOpen: false,
    background: true,
    theme: { paper: () => '#fff', titleBar: () => ({}) },
    engine: { getState: () => state, onState() {}, command() {} },
    prefs,
    tray: { getBounds: () => ({ x: 100, y: 0, width: 20, height: 20 }) },
    isQuitting: () => false,
    system: windowSystem({ platform, env: {} }),
    ...(captureVisible === undefined ? {} : { captureVisible }),
    electron: fake.electron,
  });
  const of = (surface) => fake.made.filter((w) => w.surface === surface);
  return { windows, prefs, of };
}

for (const platform of ['darwin', 'win32'])
  test(`on ${platform} the main window is kept out of recordings each time it opens, and the panel too`, () => {
    const { windows, of } = setup({ platform });
    windows.openMain('home');
    const [first] = of('workspace');
    assert.deepEqual(first.protection, [true]);
    first.close();
    windows.openMain('home'); // opened again: a new window
    const [, second] = of('workspace');
    assert.ok(second, 'a second main window');
    assert.deepEqual(second.protection, [true]);
    windows.createPanel();
    assert.deepEqual(of('panel')[0].protection, [true]);
  });

test('on Linux, which cannot keep a window out, nothing is asked of the main window or the panel', () => {
  const { windows, of } = setup({ platform: 'linux' });
  windows.openMain('home');
  windows.createPanel();
  windows.applyProtection();
  assert.deepEqual(of('workspace')[0].protection, []);
  assert.deepEqual(of('panel')[0].protection, []);
});

test('Show the controls in recordings lets the main window and the panel in, at once and when opened', () => {
  const { windows, prefs, of } = setup();
  windows.openMain('home');
  windows.createPanel();
  prefs.set('controlsInRecording', true);
  windows.applyProtection();
  assert.deepEqual(of('workspace')[0].protection, [true, false]);
  assert.deepEqual(of('panel')[0].protection, [true, false]);
  of('workspace')[0].close();
  windows.openMain('home');
  assert.deepEqual(of('workspace')[1].protection, [false]);
  prefs.set('controlsInRecording', false);
  windows.applyProtection();
  assert.deepEqual(of('workspace')[1].protection, [false, true]);
});

test('the test flag leaves the main window and the panel visible to the system', () => {
  const { windows, of } = setup({ captureVisible: true });
  windows.openMain('home');
  windows.createPanel();
  windows.applyProtection();
  assert.deepEqual(of('workspace')[0].protection, [false, false]);
  assert.deepEqual(of('panel')[0].protection, [false, false]);
});

// flags.js with a stand-in for Electron's app, packaged or not.
function flagsFor(isPackaged) {
  const electron = require.resolve('electron');
  const flags = require.resolve('../main/flags');
  const saved = require.cache[electron];
  require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { app: { isPackaged } } };
  delete require.cache[flags];
  try {
    return require('../main/flags');
  } finally {
    delete require.cache[flags];
    if (saved) require.cache[electron] = saved;
    else delete require.cache[electron];
  }
}

test('the test flag works from source only: a packaged app ignores it', (t) => {
  process.env.RECORD_MD_CAPTURE_VISIBLE = '1';
  t.after(() => delete process.env.RECORD_MD_CAPTURE_VISIBLE);
  assert.equal(flagsFor(false).flag('capture-visible'), true);
  assert.equal(flagsFor(true).flag('capture-visible'), false);
});
