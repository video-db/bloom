const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { copyRecordingLink } = require('../main/share');
const { validCommand } = require('../engine/videodb/validate');
const { SENDS } = require('../main/command-roles');
const { ASKS, PREFS, mayAsk } = require('../main/ui-roles');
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
  const writes = [], opened = [], commands = [], heights = [], acts = [], motion = [];
  const clipboard = {
    writeText: async (text) => { writes.push(text); },
  };
  let api;
  const electron = {
    ipcMain, ipcRenderer, clipboard,
    app: { quit: () => acts.push('quit'), isPackaged: false },
    dialog: {
      showSaveDialog: async () => (acts.push('download'), { canceled: true }),
      showMessageBox: async () => ({}),
    },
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
  const state = { practiceRevision: 3, account: { status: 'signed-in' }, permissions: { screen: true, mic: true }, sources: { mic: true }, recordings: [{
    id: 'r', status: 'ready', videoId: 'v',
    turns: { guide: { status: 'ready', markdown: 'guide text' } },
  }] };
  mod.exports.registerIpc({
    windows: {
      roleOf: (window) => window && !['camera', 'coach', 'card'].includes(role) ? role : null,
      resizePanel: (height) => heights.push(height),
      setReducedMotion: (value) => motion.push(['window', value]),
      syncBar() {},
      applyProtection() {},
      showBar() {},
      closeOnboarding: () => acts.push('onboarding-done'),
    },
    tray: {
      setReducedMotion: (value) => motion.push(['tray', value]),
      paint: (paintState) => motion.push(['paint', paintState === state]),
    },
    engine: {
      getState: () => state,
      command: (name, args) => { if (validCommand(name, args)) commands.push(name); },
    },
    appState: { withPrefs: () => 'full', setPrefError() {}, applyPrefs() {}, broadcast() {}, setHint() {} },
    prefs: {
      set: (key) => (key === 'onboardingComplete' || acts.push(`set-pref:${key}`), true),
      all: () => ({ openAtLogin: true }),
    },
    usage: { share() {}, askAI() {}, consentChanged() {} },
    floating: { roleOf: (window) => window && role, camera: { state: () => 'camera', place: (args) => acts.push(args) }, card: { view: () => 'card' }, coachView: () => 'coach' },
    screenPreview: { capture: async () => 'screen' },
    sourcePreviews: { capture: async () => 'sources' },
  });
  return { api, ipcRenderer, clipboard, writes, opened, commands, heights, acts, motion, dispose: () => { role = null; } };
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

// Every window message (bloom:ui) a renderer file sends: data-ui="name", window.bloom.ui('name'),
// the bar pointer's send('name'), and the corner card's data-card buttons (sent by actions.js).
// The copy actions go to bloom:copy, which is main's alone.
function asksBy(files) {
  const names = new Set();
  for (const file of files) {
    const text = readFileSync(require.resolve(`../ui/${file}`), 'utf8');
    for (const pattern of [/data-ui="([a-z-]+)"/g, /bloom\.ui\(\s*'([a-z-]+)'/g, /\bsend\(\s*'([a-z-]+)'/g])
      for (const match of text.matchAll(pattern)) names.add(match[1]);
    if (/data-card=/.test(text)) names.add('card');
  }
  for (const name of ['copy-command', 'copy-turn', 'ask-ai']) names.delete(name);
  return names;
}
// Every preference a renderer file sets: data-pref="key", Settings' toggle(s, 'key') and
// choice(s, 'key'), and set-pref with a written key.
function prefsBy(files) {
  const keys = new Set();
  for (const file of files) {
    const text = readFileSync(require.resolve(`../ui/${file}`), 'utf8');
    for (const pattern of [
      /data-pref="([A-Za-z]+)"/g,
      /\b(?:toggle|choice)\(s, '([A-Za-z]+)'/g,
      /'set-pref', \{ key: '([A-Za-z]+)'/g,
    ])
      for (const match of text.matchAll(pattern)) keys.add(match[1]);
  }
  return keys;
}
const filesIn = (folder) =>
  require('node:fs')
    .readdirSync(require('node:path').join(__dirname, '..', 'ui', folder))
    .filter((name) => name.endsWith('.js'))
    .map((name) => `${folder}/${name}`);
// What each window draws. The main window draws the recorder bar docked in its title bar
// (bar.js); the bar's own window moves itself (controller.js, pointer.js).
const UI_SURFACES = {
  main: [...filesIn('workspace'), ...filesIn('settings'), 'bar/bar.js'],
  bar: [...filesIn('bar').filter((file) => file !== 'bar/controller.js'), 'panel/sources.js', 'panel/tray-states.js'],
  panel: filesIn('panel'),
  onboarding: filesIn('onboarding'),
  camera: filesIn('camera'),
  card: filesIn('card'),
  coach: filesIn('control'),
};
// Sent from the files every window runs (app.js, actions.js), and who acts on them.
const SHARED_ASKS = {
  'reduced-motion': ['main', 'bar', 'panel', 'onboarding', 'camera', 'coach', 'card'],
  'main-ready': ['main'], // every window says it; only the main window's is used
  'open-preferences': ['main', 'bar', 'panel', 'onboarding'], // ⌘,
  'close-panel': ['panel'], // Esc
  'panel-height': ['panel'],
  'dock-slot': ['main'],
};
// What the docked bar in the main window sends from the bar's controller.
const DOCKED = ['bar-note', 'bar-count', 'camera-set', 'camera-pick'];
const DOCKED_ONLY = ['camera-place'];

test('each window may send only the window messages and preferences its own controls send', () => {
  const controller = asksBy(['bar/controller.js']);
  for (const name of [...DOCKED, ...DOCKED_ONLY]) assert.ok(controller.has(name), `the bar sends ${name}`);
  assert.ok(prefsBy(['bar/controller.js']).has('speakerNotes'));
  for (const [role, files] of Object.entries(UI_SURFACES)) {
    const keys = prefsBy(role === 'bar' ? [...files, 'bar/controller.js'] : files);
    if (role === 'main') keys.add('speakerNotes'); // the docked bar's notes
    const sent = asksBy(files);
    // Position is drawn only in the title bar. The shared controller handles its clicks and keys.
    if (role === 'bar')
      for (const name of controller) if (!DOCKED_ONLY.includes(name)) sent.add(name);
    if (role === 'main')
      for (const name of [...DOCKED, ...DOCKED_ONLY]) sent.add(name);
    if (keys.size) sent.add('set-pref');
    // What it sends, it may send...
    for (const name of sent) assert.ok(mayAsk(role, name, { key: [...keys][0] }), `${role} sends ${name}`);
    for (const key of keys) assert.ok(mayAsk(role, 'set-pref', { key }), `${role} sets ${key}`);
    // ...and nothing it does not.
    assert.deepEqual([...keys].sort(), [...(PREFS[role] || [])].sort(), `${role}'s preferences`);
    for (const [name, roles] of Object.entries(ASKS))
      if (roles.includes(role))
        assert.ok(
          sent.has(name) || SHARED_ASKS[name]?.includes(role),
          `${role} never sends ${name}`,
        );
  }
  for (const [name, roles] of Object.entries(SHARED_ASKS)) assert.deepEqual(ASKS[name], roles, name);
  // Main keeps these for itself: setup's end, the version, the consent's ID, where windows were left.
  for (const role of Object.keys(UI_SURFACES))
    for (const key of ['onboardingComplete', 'lastVersion', 'usageGeneration', 'barAt', 'camAt', 'lastDisplay', 'practiceGoal'])
      assert.equal(mayAsk(role, 'set-pref', { key }), false, `${role} sets ${key}`);
});

test('a window cannot set another window\'s preferences, finish setup, download or quit', () => {
  const tries = [
    ['set-pref', { key: 'shareUsage', value: true }],
    ['set-pref', { key: 'onboardingComplete', value: true }],
    ['set-pref', { key: 'openAtLogin', value: false }],
    ['set-pref', { key: 'controlsInRecording', value: true }],
    ['set-pref', { key: 'speakerNotes', value: 'notes' }],
    ['download', { id: 'r' }],
    ['onboarding-done', {}],
    ['quit', {}],
  ];
  const acted = {
    main: ['set-pref:shareUsage', 'set-pref:openAtLogin', 'set-pref:controlsInRecording', 'set-pref:speakerNotes', 'download', 'quit'],
    bar: ['set-pref:speakerNotes', 'quit'],
    panel: ['quit'],
    onboarding: ['set-pref:openAtLogin', 'onboarding-done'],
    camera: [],
    coach: [],
    card: [],
  };
  for (const [role, expected] of Object.entries(acted)) {
    const { api, acts } = bridge(role);
    for (const [name, args] of tries) api.ui(name, args);
    assert.deepEqual(acts, expected, role);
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

test('reduced-motion reaches the real IPC handler for every allowed role', () => {
  for (const role of ['main', 'bar', 'panel', 'onboarding', 'camera', 'coach', 'card']) {
    const { api, motion } = bridge(role);
    api.ui('reduced-motion', { value: 'yes' });
    assert.deepEqual(motion, [], `${role} ignores non-boolean`);
    api.ui('reduced-motion', { value: true });
    api.ui('reduced-motion', { value: false });
    assert.deepEqual(motion, [
      ['window', true],
      ['tray', true],
      ['paint', true],
      ['window', false],
      ['tray', false],
      ['paint', true],
    ], role);
  }
  const dead = bridge(null);
  dead.api.ui('reduced-motion', { value: true });
  assert.deepEqual(dead.motion, []);
});

test('only main can send camera-place to the picture', () => {
  assert.deepEqual(ASKS['camera-place'], ['main']);
  for (const role of Object.keys(UI_SURFACES)) {
    const { api, acts } = bridge(role);
    const move = { corner: 'bottom-right' };
    api.ui('camera-place', move);
    assert.deepEqual(acts, role === 'main' ? [move] : []);
  }
});

test('AI Assist accepts edits from the current controls only', () => {
  for (const role of ['bar', 'panel', 'main']) {
    const { api, commands, acts } = bridge(role);
    for (const revision of [undefined, 2, 3]) {
      api.command('setPractice', { on: true, revision });
      api.command('setPracticeGoal', { text: 'Pitch', revision });
    }
    assert.deepEqual(commands, ['setPractice', 'setPracticeGoal']);
    assert.deepEqual(acts, []);
  }
});
