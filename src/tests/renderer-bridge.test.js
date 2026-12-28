const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { copyRecordingLink } = require('../main/share');
const { validCommand } = require('../engine/videodb/validate');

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
    floating: { roleOf: (window) => window && role, camera: { state: () => 'camera' }, card: { view: () => 'card' } },
    screenPreview: { capture: async () => 'screen' },
    sourcePreviews: { capture: async () => 'sources' },
  });
  return { api, ipcRenderer, clipboard, writes, opened, commands, heights, dispose: () => { role = null; } };
}

test('the preload routes requests by live window role and strips event objects', async () => {
  for (const role of ['main', 'bar', 'panel', 'onboarding', 'camera', 'coach', 'card', null]) {
    const { api, commands, ipcRenderer, writes, heights } = bridge(role);
    assert.equal(await api.getState(), !role ? null : ['card', 'camera'].includes(role) ? role : 'full');
    assert.equal(await api.screenPreview(), role === 'onboarding' ? 'screen' : null);
    assert.equal(await api.sourcePreviews(), ['main', 'bar', 'panel'].includes(role) ? 'sources' : null);
    assert.equal(await api.ui('copy-command', { key: 'codex' }), role === 'main');
    assert.equal(writes.length, role === 'main' ? 1 : 0);
    api.ui('panel-height', { height: '200' });
    api.ui('panel-height', { height: 200 });
    assert.deepEqual(heights, role === 'panel' ? [200] : []);
    api.command('pause', { extra: true });
    api.command('pause');
    assert.deepEqual(commands, ['main', 'bar', 'panel', 'onboarding'].includes(role) ? ['pause'] : []);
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
