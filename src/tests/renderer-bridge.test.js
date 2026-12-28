const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { copyRecordingLink } = require('../main/share');
const { validCommand } = require('../engine/videodb/validate');
const { SENDS } = require('../main/command-roles');
const { coachView } = require('../main/floating');

// Run the actual preload with only the sandbox's Electron import and a fake IPC pair.
function bridge(role) {
  const sender = { isDestroyed: () => !role };
  const handlers = new Map();
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, fn) => handlers.set(name, fn);
  const ipcRenderer = new EventEmitter();
  ipcRenderer.invoke = async (name, ...args) => handlers.get(name)({ sender }, ...args);
  ipcRenderer.send = (name, ...args) => ipcMain.emit(name, { sender }, ...args);
  const writes = [], opened = [], commands = [], heights = [];
  const clipboard = {
    writeText: async (text) => { writes.push(text); },
  };
  let api;
  const electron = {
    ipcMain, ipcRenderer, clipboard,
    contextBridge: { exposeInMainWorld: (key, value) => {
      assert.equal(key, 'bloom');
      api = value;
    } },
    BrowserWindow: { fromWebContents: () => role ? sender : null },
    shell: { openExternal: async (url) => { opened.push(url); } },
  };
  const load = (name) => {
    assert.equal(name, 'electron');
    return electron;
  };
  runInNewContext(readFileSync(require.resolve('../preload'), 'utf8'), { require: load });
  const file = require.resolve('../main/ipc');
  const local = require('node:module').createRequire(file);
  const mod = { exports: {} };
  runInNewContext(readFileSync(file, 'utf8'), {
    module: mod, require: (name) => name === 'electron' ? load(name) : local(name),
  });
  const state = { recordings: [{
    id: 'r', status: 'ready', videoId: 'v',
    turns: { guide: { status: 'ready', markdown: 'guide text' } },
  }] };
  mod.exports.registerIpc({
    windows: {
      roleOf: (window) => window && !['camera', 'coach', 'card'].includes(role) ? role : null,
      resizePanel: (height) => heights.push(height),
    },
    engine: {
      getState: () => state,
      command: (name, args) => { if (validCommand(name, args)) commands.push(name); },
    },
    appState: { withPrefs: () => 'full' },
    floating: { roleOf: (window) => window && role, camera: { state: () => 'camera' }, card: { view: () => 'card' }, coachView: () => 'coach' },
    screenPreview: { capture: async () => 'screen' },
    sourcePreviews: { capture: async () => 'sources' },
  });
  return { api, ipcRenderer, clipboard, writes, opened, commands, heights, dispose: () => { role = null; } };
}

test('the preload routes requests by live window role and strips event objects', async () => {
  for (const role of ['main', 'bar', 'panel', 'onboarding', 'camera', 'coach', 'card', null]) {
    const { api, commands, ipcRenderer, writes, heights } = bridge(role);
    assert.equal(await api.getState(), !role ? null : ['card', 'camera', 'coach'].includes(role) ? role : 'full');
    assert.equal(await api.screenPreview(), role === 'onboarding' ? 'screen' : null);
    assert.equal(await api.sourcePreviews(), ['main', 'bar', 'panel'].includes(role) ? 'sources' : null);
    assert.equal(await api.ui('copy-command', { key: 'codex' }), role === 'main');
    assert.equal(writes.length, role === 'main' ? 1 : 0);
    api.ui('panel-height', { height: '200' });
    api.ui('panel-height', { height: 200 });
    assert.deepEqual(heights, role === 'panel' ? [200] : []);
    api.command('pause', { extra: true });
    api.command('pause');
    assert.deepEqual(commands, ['main', 'bar', 'panel'].includes(role) ? ['pause'] : []);
    for (const [method, channel] of Object.entries({
      onState: 'state', onElapsed: 'elapsed', onView: 'view', onBar: 'bar', onCollectionAction: 'collection-action',
    })) {
      const seen = [];
      const off = api[method]((...args) => seen.push(args));
      ipcRenderer.emit('bloom:' + channel, {}, 'payload');
      off();
      ipcRenderer.emit('bloom:' + channel, {}, 'ignored');
      assert.deepEqual(seen, [['payload']]);
    }
  }
});

// Every command name a renderer file sends: window.bloom.command('name'), data-command="name" and
// the shared button('name', …) helper.
function sentBy(files) {
  const names = new Set();
  for (const file of files) {
    const text = readFileSync(require.resolve(`../ui/${file}`), 'utf8');
    for (const pattern of [
      /bloom\.command\(\s*'([A-Za-z]+)'/g,
      /data-command="([A-Za-z]+)"/g,
      /\bbutton\(\s*'([A-Za-z]+)'/g,
      /data-command="\$\{[^}]*\? '([A-Za-z]+)' : '([A-Za-z]+)'\}"/g,
    ])
      for (const match of text.matchAll(pattern)) for (const name of match.slice(1)) names.add(name);
  }
  return names;
}

test('each window may send only the commands its own controls send', () => {
  // What each surface's files send; the panel's sources and states are drawn in the bar too.
  const surfaces = {
    onboarding: ['onboarding/index.js', 'onboarding/views.js'],
    bar: ['bar/bar.js', 'bar/controller.js', 'panel/sources.js', 'panel/tray-states.js'],
    panel: ['panel/panel.js', 'panel/sources.js', 'panel/tray-states.js', 'panel/practice.js'],
  };
  // actions.js handles the source chooser and AI Assist's switch and presets in the bar and panel.
  const shared = ['refreshWindows', 'switchWindow', 'chooseWindow', 'setSource', 'setPractice', 'setPracticeGoal'];
  for (const [role, files] of Object.entries(surfaces)) {
    const sent = sentBy(files);
    assert.ok(sent.size > 3, role);
    for (const name of sent) assert.ok(SENDS[role].includes(name), `${role} sends ${name}`);
    if (role !== 'onboarding')
      for (const name of shared) assert.ok(SENDS[role].includes(name), `${role} sends ${name}`);
    // Nothing more than it sends.
    for (const name of SENDS[role])
      assert.ok(sent.has(name) || shared.includes(name) || (role === 'onboarding' && name === 'start'), `${role} never sends ${name}`);
  }
  // Setup starts a first recording it then owns (windows.js ownOnboardingSession).
  assert.ok(SENDS.onboarding.includes('start'));
  // The display-only windows send nothing.
  for (const role of ['camera', 'coach', 'card']) assert.equal(SENDS[role], undefined);
});

test('a window cannot send a command its controls do not have', () => {
  const destructive = [
    ['deleteRecording', { id: 'r' }],
    ['deleteCollection', { id: 'c' }],
    ['renameRecording', { id: 'r', text: 'x' }],
    ['signOut', {}],
    ['signInWithBrowser', {}],
    ['turnInto', { id: 'r', kind: 'guide' }],
    ['start', {}],
  ];
  const allowed = {
    main: destructive.map(([name]) => name),
    onboarding: ['signOut', 'signInWithBrowser', 'start'],
    bar: ['start'],
    panel: ['start'],
    camera: [],
    coach: [],
    card: [],
  };
  for (const [role, names] of Object.entries(allowed)) {
    const { api, commands } = bridge(role);
    for (const [name, args] of destructive) api.command(name, args);
    assert.deepEqual(commands, destructive.map(([name]) => name).filter((name) => names.includes(name)), role);
  }
});

test('the tip card is sent the coach alone, never the recordings or the account', () => {
  const full = {
    coach: { status: 'live', tip: { id: 't', at: 3, text: 'Slow down', reason: 'Pace 190' } },
    recordings: [{ id: 'r', transcript: 'private words', practice: { goal: 'g' } }],
    account: { status: 'signed-in', label: 'someone' },
    prefs: { practiceTips: 'control' },
  };
  assert.deepEqual(coachView(full), { coach: full.coach });
  assert.deepEqual(coachView({}), { coach: null });
  // Broadcasts go through the same view.
  const { createFloating } = require('../main/floating');
  const sent = [];
  const fakeWindow = () => {
    const w = new EventEmitter();
    Object.assign(w, {
      isDestroyed: () => false, isVisible: () => false, showInactive() {}, hide() {}, destroy() {},
      setPosition() {}, setAlwaysOnTop() {}, setVisibleOnAllWorkspaces() {},
      setContentProtection() {}, setIgnoreMouseEvents() {}, setBounds() {}, getBounds: () => ({ x: 0, y: 0, width: 1, height: 1 }),
      webContents: { send: (channel, payload) => sent.push([channel, payload]) },
    });
    return w;
  };
  const display = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 0, width: 1440, height: 900 }, scaleFactor: 2 };
  const floating = createFloating({
    screen: { getAllDisplays: () => [display], getPrimaryDisplay: () => display, getDisplayMatching: () => display, on() {} },
    surface: () => fakeWindow(),
    prefs: { all: () => ({ practiceTips: 'control' }), set: () => true },
    isQuitting: () => false,
    anchor: () => ({ x: 400, y: 800, width: 400, height: 60 }),
    system: { platform: 'darwin', protectedFromCapture: true },
  });
  floating.sync({ ...full, phase: 'recording', sources: {}, camera: {} });
  sent.length = 0;
  floating.send('bloom:state', full);
  const toCoach = sent.filter(([channel, payload]) => channel === 'bloom:state' && payload && !payload.recordings);
  assert.ok(toCoach.some(([, payload]) => JSON.stringify(payload) === JSON.stringify({ coach: full.coach })));
  assert.ok(!JSON.stringify(toCoach).includes('private words'));
  floating.dispose();
});

test('only valid copy actions write, and chat opens after a successful write', async () => {
  const { api, clipboard, writes, opened, dispose } = bridge('main');
  const ask = () => api.ui('ask-ai', { id: 'r', app: 'claude' });
  assert.equal(await api.ui('copy-command', { key: 'unknown' }), false);
  assert.equal(await api.ui('copy-turn', { id: 'r', kind: [] }), false);
  assert.equal(await api.ui('ask-ai', { id: 'r', app: 'unknown' }), false);
  assert.equal(await api.ui('copy-turn', { id: 'r', kind: 'guide' }), true);
  assert.deepEqual(writes, ['guide text']);
  clipboard.writeText = async () => { throw new Error('denied'); };
  assert.equal(await ask(), false);
  assert.deepEqual(opened, []);
  const { promise, resolve } = Promise.withResolvers();
  clipboard.writeText = () => promise;
  const pending = ask();
  assert.deepEqual(opened, []);
  resolve();
  assert.equal(await pending, true);
  assert.deepEqual(opened, ['https://claude.ai/new']);
  const closed = ask();
  dispose();
  assert.equal(await closed, false);
  assert.equal(opened.length, 1);
});

test('a rejected link write never announces success', async () => {
  const notices = [];
  const engine = {
    getState: () => ({ recordings: [{ id: 'r', status: 'ready', playerUrl: 'https://example.com/' }] }),
    notice: (message) => notices.push(message),
  };
  const clipboard = { writeText: async () => { throw new Error('denied'); } };
  assert.equal(await copyRecordingLink({ engine, clipboard }, 'r'), false);
  assert.deepEqual(notices, []);
  clipboard.writeText = async () => {};
  assert.equal(await copyRecordingLink({ engine, clipboard }, 'r'), true);
  assert.equal(notices.length, 1);
});
