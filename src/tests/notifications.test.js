// Notifications from the real engine: real wording, the display by name, and no action the
// real engine cannot carry out.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const shown = [];
class FakeNotification {
  static isSupported() {
    return true;
  }
  constructor(options) {
    this.options = options;
    this.handlers = {};
  }
  on(name, handler) {
    this.handlers[name] = handler;
  }
  show() {
    shown.push(this);
  }
  close() {}
}

const load = Module._load;
Module._load = (request, ...rest) =>
  request === 'electron'
    ? { Notification: FakeNotification }
    : load(request, ...rest);
const { createNotifications } = require('../main/notifications');
Module._load = load;

function setup(state) {
  shown.length = 0;
  const calls = [];
  const engine = {
    getState: () => state,
    command: (name) => calls.push(name),
  };
  const windows = {
    outOfSight: () => true,
    showPanel: () => calls.push('showPanel'),
    openMain: () => {},
  };
  const prefs = { all: () => ({ nudgeMinutes: 45, notifyLinkReady: true }) };
  const notifications = createNotifications({ engine, prefs, windows });
  return { notifications, calls };
}

const real = (extra) => ({
  sample: false,
  sessionId: 's1',
  phase: 'recording',
  elapsed: 0,
  sources: { screen: 'display:2' },
  channels: { displays: [{ id: 'display:2', name: 'Studio Display' }] },
  recordings: [],
  ...extra,
});

test('an unconfirmed stop asks for a review and offers nothing the engine lacks', () => {
  const state = real({ phase: 'stopped', problem: { kind: 'stop-failed' } });
  const { notifications, calls } = setup(state);
  notifications.observe(state);
  const [notice] = shown;
  assert.equal(notice.options.title, 'Recording needs attention');
  assert.doesNotMatch(notice.options.body, /sample|NaN|Connection lost/);
  assert.deepEqual(
    notice.options.actions.map((a) => a.text),
    ['Review'],
  );
  notice.handlers.action({}, 0);
  assert.deepEqual(calls, ['showPanel']);
  notifications.dispose();
});

test('the long-recording reminder names the display, not its id', () => {
  const state = real({ elapsed: 45 * 60 });
  const { notifications } = setup(state);
  notifications.observe(state);
  const [notice] = shown;
  assert.match(notice.options.title, /^Still recording · 45:00/);
  assert.equal(notice.options.body, 'Studio Display is being captured.');
  notifications.dispose();
});

test('missing screen permission is said plainly', () => {
  const { notifications } = setup(real());
  notifications.screenPermissionNeeded();
  assert.equal(shown[0].options.title, 'Record.md can’t see your screen');
  assert.doesNotMatch(shown[0].options.body, /preview|simulat/);
  notifications.dispose();
});

test('the reminder poll runs only while recording or paused, and reads no new copy of the state', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  let reads = 0;
  let state = real({ phase: 'idle', sessionId: null });
  shown.length = 0;
  // An engine that counts how often the whole state is read.
  const counted = createNotifications({
    engine: { getState: () => (reads++, state), command() {} },
    prefs: { all: () => ({ nudgeMinutes: 45, notifyLinkReady: true }) },
    windows: { outOfSight: () => true, showPanel() {}, openMain() {} },
  });
  counted.observe(state);
  t.mock.timers.tick(60 * 1000);
  assert.equal(reads, 0, 'idle: no poll');
  // Paused for five minutes: the reminder still comes, from the state it was given.
  state = real({ phase: 'paused', elapsed: 30 });
  counted.observe(state);
  t.mock.timers.tick(5 * 60 * 1000);
  assert.equal(shown.at(-1)?.options.title, 'Still paused');
  assert.equal(reads, 0, 'the poll reads the state it was given');
  // Back to idle: the poll stops.
  counted.observe(real({ phase: 'idle', sessionId: null }));
  const before = shown.length;
  t.mock.timers.tick(10 * 60 * 1000);
  assert.equal(shown.length, before);
  counted.dispose();
});

for (const live of [false, true]) {
  const kind = live ? 'AI Assist take' : 'recording';
  test(`one ready notification per ${kind} after signing in again`, async (t) => {
    const { createFixture, flush } = require('./helpers/fixture');
    const { ServiceError } = require('../engine/videodb/errors');
    const { manualTime, socket } = require('./helpers/practice');
    const f = createFixture({ practiceOptions: manualTime() });
    const { notifications } = setup(f.engine.getState());
    f.engine.onState(notifications.observe);
    t.after(() => {
      notifications.dispose();
      f.engine.dispose();
    });
    await f.command('signIn', { key: 'saved' });
    if (live) {
      f.service.practiceSession = async () => ({ captureSessionId: 'take', socket: socket() });
      f.service.liveMic = async () => ({ id: 'mic' });
      f.service.transcribe = async () => socket();
      f.service.stopTranscript = async () => {};
      f.service.closeSocket = (ws) => ws?.close();
      await f.command('setPractice', { on: true });
    }
    await f.command('start');
    await f.command('stop');
    const [job] = f.recorder.jobs;
    f.recorder.emit('recording-token-error', job);
    f.service.signIn = async () => { throw new ServiceError('authentication', 'Try again.'); };
    await f.command('signIn', { key: 'refused' });
    assert.equal(f.engine.getState().account.status, 'invalid');
    f.recorder.emit('recording-progress', { ...job, progress: 0.3 });
    f.service.signInWithToken = async () => ({ scopeId: 'b'.repeat(64) });
    f.recorder.jobs = [];
    await f.command('signInWithBrowser');
    assert.equal(f.engine.getState().account.status, 'signed-in');
    assert.equal(f.engine.getState().sessionId, null);
    f.recorder.emit('processing-complete', { ...job, result: { videoId: 'ready' } });
    await flush();
    assert.deepEqual(shown, []);
    assert.equal(f.engine.getState().result, null);
    if (live) await f.command('setPractice', { on: false });
    await f.command('start');
    await f.command('stop');
    f.recorder.finish();
    await flush();
    assert.equal(shown.length, 1);
    assert.equal(shown[0].options.title, 'Recording ready to play');
  });
}
