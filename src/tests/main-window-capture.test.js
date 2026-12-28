// The main window and the tray panel are kept out of recordings while one is counting in or being
// made, where the system allows it, and left in between recordings. With a stand-in for
// Electron's windows.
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
    // Kept out of captures now: Electron's windows start without protection.
    get hidden() {
      return this.protection.at(-1) === true;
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
  let state = {
    phase: 'idle',
    sample: true, // setup is done and no sources are read
    account: { status: 'signed-in' },
    permissions: { screen: true, mic: true },
    sources: { screen: 'display:1', window: '', mic: true },
    channels: { displays: [{ id: 'display:1' }] },
  };
  const listeners = [];
  const engine = {
    getState: () => state,
    onState: (fn) => listeners.push(fn),
    command() {},
  };
  // The recording moves on: every window hears of it, as from the engine.
  const phase = (next) => {
    state = { ...state, phase: next };
    for (const fn of listeners) fn(state);
  };
  const windows = createWindows({
    ui: '/ui',
    preload: '/preload.js',
    keepOpen: false,
    background: true,
    theme: { paper: () => '#fff', titleBar: () => ({}) },
    engine,
    prefs,
    tray: { getBounds: () => ({ x: 100, y: 0, width: 20, height: 20 }) },
    isQuitting: () => false,
    system: windowSystem({ platform, env: {} }),
    ...(captureVisible === undefined ? {} : { captureVisible }),
    electron: fake.electron,
  });
  const of = (surface) => fake.made.filter((w) => w.surface === surface);
  // The main window and the panel, both open.
  const open = () => {
    windows.openMain('home');
    windows.createPanel();
    return { main: of('workspace').at(-1), panel: of('panel').at(-1) };
  };
  return { windows, prefs, of, phase, open };
}

const both = ({ main, panel }) => [main.hidden, panel.hidden];

for (const platform of ['darwin', 'win32']) {
  test(`on ${platform}, between recordings the main window and the panel are in screenshots and screen shares`, () => {
    const { open, phase } = setup({ platform });
    const shown = open();
    assert.deepEqual(both(shown), [false, false]);
    phase('finished');
    assert.deepEqual(both(shown), [false, false]);
  });

  test(`on ${platform}, they are kept out from the count-in until the recording stops`, () => {
    const { windows, open, phase } = setup({ platform });
    const shown = open();
    windows.setCounting(shown.main, true); // the docked controls count 3, 2, 1
    assert.deepEqual(both(shown), [true, true], 'counting in');
    phase('starting');
    windows.setCounting(shown.main, false); // the count ends as the start is sent
    assert.deepEqual(both(shown), [true, true], 'starting');
    phase('recording');
    assert.deepEqual(both(shown), [true, true], 'recording');
    phase('paused');
    assert.deepEqual(both(shown), [true, true], 'paused');
    phase('recording');
    phase('stopping');
    assert.deepEqual(both(shown), [true, true], 'stopping');
    phase('saving');
    assert.deepEqual(both(shown), [false, false], 'stopped');
    // Told only when it changes, not at every state.
    assert.deepEqual(shown.main.protection, [false, true, false]);
  });
}

test('a Stop the recorder did not confirm keeps them out until another Stop is', () => {
  const { open, phase } = setup();
  const shown = open();
  phase('recording');
  phase('stopping');
  phase('stopped'); // "Capture may still be running. Try Stop again."
  assert.deepEqual(both(shown), [true, true], 'stopped, capture maybe running');
  phase('stopping');
  phase('saving');
  assert.deepEqual(both(shown), [false, false], 'saved');
  // A Resume the recorder did not confirm: the same.
  phase('paused');
  phase('stopped');
  assert.deepEqual(both(shown), [true, true]);
  phase('idle');
  assert.deepEqual(both(shown), [false, false]);
});

test('a count-in that is cancelled lets them in again', () => {
  const { windows, open } = setup();
  const shown = open();
  windows.setCounting(shown.main, true);
  assert.deepEqual(both(shown), [true, true]);
  windows.setCounting(shown.main, false); // cancelled: no recording starts
  assert.deepEqual(both(shown), [false, false]);
});

test('a count-in whose page crashed lets them in again', () => {
  const { windows, open } = setup();
  const shown = open();
  windows.setCounting(shown.main, true);
  shown.main.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  assert.deepEqual(both(shown), [false, false]);
});

test('a window opened during a recording is kept out at once, and again when opened anew', () => {
  const { of, open, phase } = setup();
  phase('recording');
  const shown = open();
  assert.deepEqual(both(shown), [true, true]);
  assert.deepEqual(shown.main.protection, [true]);
  shown.main.close();
  const again = open();
  assert.notEqual(again.main, shown.main);
  assert.equal(again.main.hidden, true);
  phase('saving');
  assert.deepEqual(both(again), [false, false]);
  assert.equal(of('workspace').length, 2);
});

test('on Linux, which cannot keep a window out, nothing is asked of either window', () => {
  const { windows, open, phase } = setup({ platform: 'linux' });
  const shown = open();
  windows.setCounting(shown.main, true);
  phase('recording');
  windows.applyProtection();
  phase('saving');
  assert.deepEqual(shown.main.protection, []);
  assert.deepEqual(shown.panel.protection, []);
});

test('Show the controls in recordings keeps them in, also during a recording', () => {
  const { windows, prefs, open, phase } = setup({ prefs: { controlsInRecording: true } });
  const shown = open();
  windows.setCounting(shown.main, true);
  phase('recording');
  assert.deepEqual(both(shown), [false, false]);
  // Turned off during the recording: out at once; on again: in at once.
  prefs.set('controlsInRecording', false);
  windows.applyProtection();
  assert.deepEqual(both(shown), [true, true]);
  prefs.set('controlsInRecording', true);
  windows.applyProtection();
  assert.deepEqual(both(shown), [false, false]);
});

test('the test flag keeps them in, also during a recording', () => {
  const { open, phase } = setup({ captureVisible: true });
  const shown = open();
  phase('recording');
  assert.deepEqual(both(shown), [false, false]);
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
