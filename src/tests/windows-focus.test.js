// Windows that appear for a change the person did not make never take the keyboard: setup after
// a sign-in or permission is lost, and a recording opened after a Stop Record.md made itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { EventEmitter } = require('node:events');

const made = [];
class FakeWindow extends EventEmitter {
  static focused = null; // the Record.md window the person is in, if any
  static getFocusedWindow() {
    return FakeWindow.focused;
  }
  constructor(options) {
    super();
    this.options = options;
    this.visible = false;
    this.did = [];
    this.destroyed = false;
    this.webContents = Object.assign(new EventEmitter(), {
      send: () => {},
      getURL: () => 'file:///app.html',
      setWindowOpenHandler: () => {},
      isDevToolsOpened: () => false,
      focus: () => this.did.push('webContents.focus'),
    });
    made.push(this);
  }
  loadFile() {}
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
    this.did.push('show');
  }
  showInactive() {
    this.visible = true;
    this.did.push('showInactive');
  }
  focus() {
    this.did.push('focus');
  }
  hide() {
    this.visible = false;
  }
  close() {
    this.destroyed = true;
    this.emit('close');
    this.emit('closed');
  }
  setVisibleOnAllWorkspaces() {}
  // The recorder bar's window, made during a recording: placed, never asked about here.
  setAlwaysOnTop() {}
  setFocusable() {}
  setIgnoreMouseEvents() {}
  setContentProtection() {}
  setResizable() {}
  setBounds(next) {
    this.bounds = { ...this.bounds, ...next };
  }
  getBounds() {
    return { x: 0, y: 0, width: 400, height: 120, ...this.bounds };
  }
  getContentBounds() {
    return { x: 0, y: 0, width: 1180, height: 760 };
  }
  getSize() {
    return [340, 480];
  }
  setPosition() {}
}
const display = { bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 875 } };
const electron = {
  BrowserWindow: FakeWindow,
  screen: {
    getAllDisplays: () => [display],
    getPrimaryDisplay: () => display,
    getDisplayNearestPoint: () => display,
    getCursorScreenPoint: () => ({ x: 10, y: 10 }),
  },
  powerMonitor: new EventEmitter(),
};
// Kept for the whole file (each test file runs in its own process): the bar's module asks for
// Electron when its windows are made.
const load = Module._load;
Module._load = (request, ...rest) => (request === 'electron' ? electron : load(request, ...rest));
const { createWindows } = require('../main/windows');

const signedIn = (patch = {}) => ({
  phase: 'idle',
  sample: false,
  account: { status: 'signed-in' },
  permissions: { screen: true, mic: true },
  sources: { mic: true },
  recordings: [],
  ...patch,
});

function setup() {
  made.length = 0;
  FakeWindow.focused = null;
  let state = signedIn();
  const engine = { getState: () => state, command() {}, onState() {} };
  const prefs = { all: () => ({ onboardingComplete: true, floatingControl: true }) };
  const windows = createWindows({
    ui: '/ui',
    preload: '/preload.js',
    theme: { paper: () => '#fff', titleBar: () => ({}) },
    engine,
    prefs,
    tray: { getBounds: () => ({ x: 0, y: 0, width: 20, height: 20 }) },
    isQuitting: () => false,
    system: { platform: 'darwin', placeable: true, clickThrough: false, protectedFromCapture: true },
  });
  return {
    windows,
    set(patch) {
      state = { ...state, ...patch };
      windows.syncAccess(state);
    },
  };
}
// A window the page has drawn: ready to show.
const ready = (window) => window.emit('ready-to-show');
const onboarding = () => made.find((w) => w.options.width === 440);

test('setup opens without taking the keyboard when a sign-in is lost', () => {
  const { set } = setup();
  set({ account: { status: 'invalid' } });
  ready(onboarding());
  assert.deepEqual(onboarding().did, ['showInactive']);
});

test('signed out from inside Record.md, setup comes forward as usual', () => {
  const { set } = setup();
  FakeWindow.focused = new FakeWindow({ width: 1 }); // Settings, where Sign Out was pressed
  set({ account: { status: 'signed-out' } });
  ready(onboarding());
  assert.deepEqual(onboarding().did, ['show', 'focus']);
});

test('a permission lost during a recording leaves the bar to stop it; setup opens, quietly, after', () => {
  const { set } = setup();
  set({ phase: 'recording' });
  set({ permissions: { screen: false, mic: true } });
  assert.equal(onboarding(), undefined, 'nothing opens during the recording');
  assert(!made.some((w) => w.did.includes('focus') || w.did.includes('show')));
  set({ phase: 'saving' });
  assert.equal(onboarding(), undefined);
  set({ phase: 'finished' });
  ready(onboarding());
  assert.deepEqual(onboarding().did, ['showInactive']);
  // Access back before the recording ends: nothing is owed.
  const again = setup();
  again.set({ phase: 'recording' });
  again.set({ permissions: { screen: false, mic: true } });
  again.set({ permissions: { screen: true, mic: true } });
  again.set({ phase: 'finished' });
  assert.equal(onboarding(), undefined);
});

test('the main window opened quietly is shown inactive; asked for, it comes forward with the keyboard', () => {
  const { windows } = setup();
  windows.openMain('recording/r1', { quietly: true });
  const main = made.find((w) => w.options.width === 1180);
  ready(main);
  assert.deepEqual(main.did, ['showInactive']);
  windows.openMain('recording/r1', { quietly: true });
  assert.deepEqual(main.did, ['showInactive'], 'already on screen: left where it is');
  windows.openMain('home');
  assert.deepEqual(main.did, ['showInactive', 'show', 'focus']);
});
