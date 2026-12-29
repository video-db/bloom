// How Record.md ends, with stand-ins for Electron's app, dialog and power monitor, the engine
// and the updater: a signal, Windows ending the session, the system shutting down, a sleep
// during a recording, and the ordinary quit that still asks first.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createLifecycle, watchSleep } = require('../main/lifecycle');

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const record = (extra) => ({ sessionId: 's1', status: 'processing', ...extra });

// The engine as far as quitting uses it. stop(): how long a capture takes to stop (ms), or
// null for never. shutdownMs: the recorder's own shutdown, null for never.
function fakeEngine({ phase = 'idle', stopMs = 10, shutdownMs = 5, sample = false } = {}) {
  let state = { phase, sessionId: 's1', recordings: [record()], sample };
  const bus = new EventEmitter();
  const calls = { stop: 0, shutdown: 0, abandon: 0, dispose: 0, commands: [] };
  const set = (patch) => {
    state = { ...state, ...patch };
    bus.emit('state', state);
  };
  // Stopped and saved: the file is on this computer.
  const saved = () => set({ phase: 'saving', recordings: [record({ recordingId: 'local-1' })] });
  const stopCapture = () => {
    calls.stop++;
    set({ phase: 'stopping' });
    if (stopMs === null) return new Promise(() => {});
    return tick(stopMs).then(saved);
  };
  return {
    calls,
    set,
    getState: () => structuredClone(state),
    onState(fn) {
      bus.on('state', fn);
      return () => bus.off('state', fn);
    },
    command(name) {
      calls.commands.push(name);
      if (name === 'stop' && ['recording', 'paused'].includes(state.phase)) stopCapture();
      return true;
    },
    async shutdown() {
      calls.shutdown++;
      if (['starting', 'stopping'].includes(state.phase)) {
        const error = new Error('Wait for the recording command to finish before quitting.');
        error.code = 'busy';
        throw error;
      }
      if (['recording', 'paused'].includes(state.phase)) await stopCapture();
      if (shutdownMs === null) return new Promise(() => {});
      await tick(shutdownMs);
    },
    abandon() {
      calls.abandon++;
    },
    dispose() {
      calls.dispose++;
    },
  };
}

function fakeApp() {
  const app = new EventEmitter();
  app.quits = 0;
  app.exits = [];
  app.relaunches = 0;
  app.quit = () => app.quits++;
  app.exit = (code) => app.exits.push(code);
  app.relaunch = () => app.relaunches++;
  return app;
}

function fakeUpdater() {
  return {
    applied: 0,
    stopped: 0,
    hasUpdate: () => true,
    applyOnQuit() {
      this.applied++;
      return Promise.resolve(true);
    },
    stop() {
      this.stopped++;
    },
  };
}

function setup({ engine = fakeEngine(), updater = fakeUpdater(), ...options } = {}) {
  const app = fakeApp();
  const asked = [];
  const dialog = {
    showMessageBoxSync(prompt) {
      asked.push(prompt);
      return 0; // Keep Record.md Open
    },
    showMessageBox() {},
  };
  let disposed = 0;
  const lifecycle = createLifecycle({
    app,
    dialog,
    getEngine: () => engine,
    getUpdater: () => updater,
    dispose: () => {
      disposed++;
      engine.dispose();
    },
    systemExitMs: 300,
    sessionSaveMs: 400,
    quietMs: 100,
    ...options,
  });
  return { app, dialog, asked, engine, updater, lifecycle, disposed: () => disposed };
}

const quitEvent = () => {
  const event = { prevented: false, preventDefault() { event.prevented = true; } };
  return event;
};

test('a signal while idle exits at once with code 0, no question, no update, no reopen', async () => {
  const { app, asked, engine, updater, lifecycle, disposed } = setup({ systemExitMs: 5000 });
  lifecycle.restartForPermission(); // a reopen that was asked for
  const started = Date.now();
  await lifecycle.signal('SIGTERM');
  assert.deepEqual(app.exits, [0]);
  assert.ok(Date.now() - started < 2500, 'without waiting for the deadline');
  assert.equal(engine.calls.abandon, 1, 'final check for a late recorder');
  assert.equal(asked.length, 0);
  assert.equal(engine.calls.shutdown >= 1, true);
  assert.equal(updater.applied, 0, 'a waiting update is never installed by a signal');
  assert.equal(updater.stopped, 1);
  assert.equal(app.relaunches, 0);
  assert.equal(disposed(), 1);
  assert.equal(lifecycle.reopenAsked(), false);
  // Electron may turn the signal into an ordinary quit too: it asks nothing and installs nothing.
  const event = quitEvent();
  lifecycle.beforeQuit(event);
  lifecycle.willQuit(quitEvent());
  assert.equal(asked.length, 0);
  assert.equal(updater.applied, 0);
  assert.equal(app.relaunches, 0);
});

test('a signal while recording stops and saves it without asking, then exits', async () => {
  for (const phase of ['recording', 'paused']) {
    const { app, asked, engine, lifecycle } = setup({ engine: fakeEngine({ phase }) });
    // Ordinary quit before: the question.
    lifecycle.beforeQuit(quitEvent());
    assert.equal(asked.length, 1, 'the person is asked when they quit');
    await lifecycle.signal('SIGTERM');
    assert.equal(asked.length, 1, 'a signal never asks');
    assert.equal(engine.calls.stop, 1, 'one Stop');
    assert.equal(engine.getState().phase, 'saving', 'the file is kept');
    assert.equal(engine.calls.abandon, 1);
    assert.deepEqual(app.exits, [0]);
  }
});

test('a signal while starting waits for the start to settle, then saves', async () => {
  const engine = fakeEngine({ phase: 'starting' });
  const { app, lifecycle } = setup({ engine, systemExitMs: 1000 });
  setTimeout(() => engine.set({ phase: 'recording' }), 50);
  await lifecycle.signal('SIGTERM');
  assert.ok(engine.calls.shutdown >= 2, 'asked again once the start settled');
  assert.equal(engine.calls.stop, 1);
  assert.equal(engine.calls.abandon, 1);
  assert.deepEqual(app.exits, [0]);
});

test('a signal never waits past its deadline: the recorder is ended and the app exits', async () => {
  const engine = fakeEngine({ phase: 'recording', stopMs: null });
  const { app, lifecycle } = setup({ engine, systemExitMs: 120 });
  const started = Date.now();
  await lifecycle.signal('SIGTERM');
  const took = Date.now() - started;
  assert.ok(took >= 100 && took < 3000, `bounded (${took} ms)`);
  assert.equal(engine.calls.abandon, 1, 'the recorder does not outlive Record.md');
  assert.deepEqual(app.exits, [0]);
});

test('Ctrl+C pressed again ends at once; an update being downloaded is left alone', async () => {
  const engine = fakeEngine({ phase: 'recording', stopMs: null });
  const { app, updater, lifecycle } = setup({ engine, systemExitMs: 5000 });
  lifecycle.signal('SIGINT');
  await tick(10);
  assert.deepEqual(app.exits, [], 'the first one saves');
  lifecycle.signal('SIGINT');
  assert.deepEqual(app.exits, [0]);
  assert.equal(engine.calls.abandon, 1);
  assert.equal(updater.applied, 0);
});

test('a logout’s SIGTERM then SIGHUP: the second is ignored and the recording is saved', async () => {
  for (const later of ['SIGHUP', 'SIGTERM', 'SIGINT']) {
    const engine = fakeEngine({ phase: 'recording', stopMs: 40 });
    const { app, lifecycle } = setup({ engine, systemExitMs: 5000 });
    const first = lifecycle.signal('SIGTERM');
    await tick(5);
    lifecycle.signal(later);
    assert.deepEqual(app.exits, [], `${later}: the save is not cut short`);
    await first;
    assert.equal(engine.calls.stop, 1, `${later}: one Stop`);
    assert.equal(engine.getState().phase, 'saving', `${later}: the file is kept`);
    assert.equal(engine.calls.abandon, 1, `${later}: one final check`);
    assert.deepEqual(app.exits, [0]);
  }
});

test('a signal before the app is ready exits at once', async () => {
  const app = fakeApp();
  const lifecycle = createLifecycle({ app, dialog: {}, getEngine: () => undefined });
  await lifecycle.signal('SIGTERM');
  assert.deepEqual(app.exits, [0]);
});

test('macOS and Linux shutting down: the system is asked to wait, and Record.md saves and exits', async () => {
  const { app, engine, updater, lifecycle, asked } = setup({ engine: fakeEngine({ phase: 'paused' }) });
  const event = quitEvent();
  await lifecycle.systemShutdown(event);
  assert.equal(event.prevented, true);
  assert.equal(engine.calls.stop, 1);
  assert.equal(asked.length, 0);
  assert.equal(updater.applied, 0);
  assert.deepEqual(app.exits, [0]);
});

test('Windows: a session ending while idle is let go, and a cancelled sign-out changes nothing', async () => {
  const { app, engine, lifecycle } = setup();
  const query = quitEvent();
  lifecycle.sessionQuery(query);
  assert.equal(query.prevented, false, 'nothing at stake: Windows goes on');
  assert.equal(lifecycle.closing(), false, 'a new recording can still start');
  assert.equal(engine.calls.commands.length, 0);
  assert.deepEqual(app.exits, []);
  // Then the session ends.
  await lifecycle.sessionEnd();
  assert.deepEqual(app.exits, [0]);
});

test('Windows: a session ending while recording is held while the recording is saved, then Record.md exits', async () => {
  for (const phase of ['recording', 'paused']) {
    const { app, engine, lifecycle, updater } = setup({ engine: fakeEngine({ phase }) });
    // Every window is asked; each says wait.
    const first = quitEvent();
    const second = quitEvent();
    const saving = lifecycle.sessionQuery(first);
    lifecycle.sessionQuery(second);
    assert.equal(first.prevented, true);
    assert.equal(second.prevented, true);
    assert.equal(lifecycle.closing(), true, 'no new recording while it is saved');
    await saving;
    assert.deepEqual(engine.calls.commands, ['stop'], 'one Stop');
    assert.equal(engine.getState().phase, 'saving', 'the file is kept');
    // Saved: Record.md exits by itself, so Windows goes on without waiting for a person.
    // Processing is left for the next launch, and no update goes in.
    assert.equal(lifecycle.systemExit(), 'session-query');
    assert.equal(engine.calls.shutdown, 1);
    assert.equal(engine.calls.abandon, 1);
    assert.deepEqual(app.exits, [0]);
    assert.equal(app.quits, 0);
    assert.equal(updater.applied, 0);
    assert.equal(app.relaunches, 0);
    // The session's final end afterwards changes nothing.
    await lifecycle.sessionEnd();
    assert.deepEqual(app.exits, [0]);
  }
});

test('Windows: the session ends while the recording is still being saved, or without a question', async () => {
  // Ended during the save: the stop already under way is waited for, not repeated.
  {
    const engine = fakeEngine({ phase: 'recording', stopMs: 60 });
    const { app, lifecycle } = setup({ engine });
    lifecycle.sessionQuery(quitEvent());
    await tick(5);
    await lifecycle.sessionEnd();
    assert.equal(engine.calls.stop, 1, 'no second Stop');
    assert.equal(engine.getState().phase, 'saving');
    assert.equal(engine.calls.abandon, 1);
    assert.deepEqual(app.exits, [0]);
  }
  // A forced end (no question first): saved within the deadline.
  {
    const engine = fakeEngine({ phase: 'recording' });
    const { app, lifecycle } = setup({ engine });
    await lifecycle.sessionEnd();
    assert.equal(engine.calls.stop, 1);
    assert.deepEqual(app.exits, [0]);
  }
  // A save that takes longer than Windows is held for: Record.md still exits, bounded, and the
  // next launch finishes the recording from the recorder's copy.
  {
    const engine = fakeEngine({ phase: 'recording', stopMs: null });
    const { app, lifecycle } = setup({ engine, sessionSaveMs: 60, systemExitMs: 60 });
    const started = Date.now();
    await lifecycle.sessionQuery(quitEvent());
    assert.ok(Date.now() - started < 3000, 'bounded');
    assert.equal(engine.calls.abandon, 1);
    assert.deepEqual(app.exits, [0]);
  }
});

test('Windows: a session ending during processing or sending keeps it for the next launch', async () => {
  const engine = fakeEngine({ phase: 'saving' });
  engine.set({ recordings: [record({ recordingId: 'local-1' })] });
  const { app, lifecycle } = setup({ engine });
  const query = quitEvent();
  lifecycle.sessionQuery(query);
  assert.equal(query.prevented, false, 'processing never holds up the session');
  await lifecycle.sessionEnd();
  assert.equal(engine.calls.shutdown, 1, 'the engine leaves its jobs for the next launch');
  assert.equal(engine.calls.stop, 0);
  assert.deepEqual(app.exits, [0]);
});

test('an ordinary quit still asks while recording, installs a waiting update and reopens when asked', async () => {
  const engine = fakeEngine({ phase: 'idle' });
  const { app, updater, lifecycle, asked } = setup({ engine });
  lifecycle.restartForPermission();
  await tick(20);
  assert.equal(app.quits, 1);
  lifecycle.beforeQuit(quitEvent());
  const event = quitEvent();
  lifecycle.willQuit(event);
  assert.equal(event.prevented, true, 'waits for the update');
  await tick();
  assert.equal(updater.applied, 1);
  assert.equal(asked.length, 0);
  // While recording: asked, and kept open when the person says so.
  const recording = setup({ engine: fakeEngine({ phase: 'recording' }) });
  const quit = quitEvent();
  recording.lifecycle.beforeQuit(quit);
  assert.equal(quit.prevented, true);
  assert.equal(recording.asked.length, 1);
  assert.equal(recording.engine.calls.shutdown, 0);
  assert.equal(recording.lifecycle.closing(), false);
});

test('sleep: a long sleep during a recording stops it once on waking; a short one changes nothing', () => {
  let clock = 0;
  const make = (phase) => {
    const engine = fakeEngine({ phase });
    const powerMonitor = new EventEmitter();
    watchSleep({ powerMonitor, getEngine: () => engine, now: () => clock, longSleepMs: 1000 });
    return { engine, powerMonitor };
  };
  // Short.
  {
    const { engine, powerMonitor } = make('recording');
    powerMonitor.emit('suspend');
    clock += 999;
    powerMonitor.emit('resume');
    assert.deepEqual(engine.calls.commands, []);
  }
  // Long, recording or paused: one Stop, even with two wake events.
  for (const phase of ['recording', 'paused']) {
    const { engine, powerMonitor } = make(phase);
    powerMonitor.emit('suspend');
    clock += 5000;
    powerMonitor.emit('resume');
    powerMonitor.emit('resume');
    assert.deepEqual(engine.calls.commands, ['stop']);
  }
  // The recording ended while asleep (the recorder stopped it): nothing is stopped again.
  {
    const { engine, powerMonitor } = make('recording');
    powerMonitor.emit('suspend');
    engine.set({ phase: 'stopping' });
    clock += 5000;
    powerMonitor.emit('resume');
    assert.deepEqual(engine.calls.commands, []);
  }
  // A new recording since: not the one that slept.
  {
    const { engine, powerMonitor } = make('recording');
    powerMonitor.emit('suspend');
    engine.set({ sessionId: 's2' });
    clock += 5000;
    powerMonitor.emit('resume');
    assert.deepEqual(engine.calls.commands, []);
  }
  // Asleep with nothing recording.
  {
    const { engine, powerMonitor } = make('idle');
    powerMonitor.emit('suspend');
    clock += 5000;
    powerMonitor.emit('resume');
    assert.deepEqual(engine.calls.commands, []);
  }
});

test('sleep: the Stop on waking is said to be Record.md’s own before it is sent', () => {
  let clock = 0;
  const engine = fakeEngine({ phase: 'recording' });
  const powerMonitor = new EventEmitter();
  const order = [];
  const command = engine.command;
  engine.command = (name, ...rest) => {
    order.push(name);
    return command(name, ...rest);
  };
  watchSleep({
    powerMonitor,
    getEngine: () => engine,
    now: () => clock,
    longSleepMs: 1000,
    stoppingUnasked: (sessionId) => order.push(`unasked ${sessionId}`),
  });
  powerMonitor.emit('suspend');
  clock += 5000;
  powerMonitor.emit('resume');
  assert.deepEqual(order, ['unasked s1', 'stop']);
});

test('Stop and Quit whose stop cannot be confirmed keeps Record.md open, says so, and may be asked again', async () => {
  const engine = fakeEngine({ phase: 'recording' });
  engine.shutdown = async () => {
    engine.calls.shutdown++;
    throw Object.assign(new Error('Capture stop could not be confirmed.'), { code: 'capture-unknown' });
  };
  const { app, dialog, asked, lifecycle } = setup({ engine });
  const errors = [];
  dialog.showMessageBox = (box) => errors.push(box);
  dialog.showMessageBoxSync = (prompt) => (asked.push(prompt), 1); // Stop and Quit
  lifecycle.restartForPermission(); // a reopen that was asked for; Electron's quit comes here
  const quits = app.quits;
  const first = quitEvent();
  lifecycle.beforeQuit(first);
  assert.equal(first.prevented, true);
  await tick(5);
  assert.equal(app.quits, quits, 'still open');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].type, 'error');
  assert.equal(errors[0].message, 'Record.md could not finish stopping safely');
  assert.equal(lifecycle.reopenAsked(), false, 'the reopen asked for is off');
  // The person can try again: asked once more, not held by the first try.
  lifecycle.beforeQuit(quitEvent());
  await tick(5);
  assert.equal(asked.length, 2);
  assert.equal(engine.calls.shutdown, 2);
});

test('a usage send that never answers holds the quit for 2.5 s, no longer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const hung = setup({ flushUsage: () => new Promise(() => {}), updater: { ...fakeUpdater(), hasUpdate: () => false } });
  hung.lifecycle.willQuit(quitEvent());
  t.mock.timers.tick(2499);
  await settle();
  assert.equal(hung.app.quits, 0, 'still waiting for the send');
  t.mock.timers.tick(1);
  await settle();
  assert.equal(hung.app.quits, 1, 'then the quit goes on');
});

test('the last usage events are sent once as a quit goes through, never on the system exit', async () => {
  let sends = 0;
  let finish;
  const flushUsage = () => {
    sends++;
    return new Promise((resolve) => (finish = resolve));
  };
  const { app, lifecycle, updater, engine } = setup({ flushUsage, updater: { ...fakeUpdater(), hasUpdate: () => false } });
  const first = quitEvent();
  lifecycle.willQuit(first);
  assert.equal(first.prevented, true, 'the quit waits for the send');
  assert.equal(sends, 1);
  assert.equal(app.quits, 0);
  finish();
  await tick(5);
  assert.equal(app.quits, 1, 'then the quit goes on');
  const second = quitEvent();
  lifecycle.willQuit(second);
  assert.equal(second.prevented, false, 'once only');
  assert.equal(engine.calls.abandon, 1, 'one final check across both calls');
  assert.equal(sends, 1);
  assert.equal(updater.stopped, 1);

  // Usage data off: nothing to wait for. The system's exit never sends.
  const off = setup({ flushUsage: () => null, updater: { ...fakeUpdater(), hasUpdate: () => false } });
  const plain = quitEvent();
  off.lifecycle.willQuit(plain);
  assert.equal(plain.prevented, false);
  let systemSends = 0;
  const system = setup({ flushUsage: () => (systemSends++, Promise.resolve()) });
  await system.lifecycle.signal('SIGTERM');
  system.lifecycle.willQuit(quitEvent());
  assert.equal(systemSends, 0);
  assert.deepEqual(system.app.exits, [0]);
});
