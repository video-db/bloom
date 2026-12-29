// What a recording, an upload and a refresh cost: how often the whole state is copied and sent,
// how often library.json is written, and how often the recorder is asked while offline. Counted
// with fake timers, so a busy machine changes nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createFixture, deferred, flush } = require('./helpers/fixture');
const { createRecordingCache } = require('../engine/videodb/cache');
const { createVideoDBBoundary } = require('../engine/videodb');
const { createAppState } = require('../main/state');
const { createVideoDBEngine } = require('../engine/videodb/engine');

const SCOPE = 'a'.repeat(64);

function tempFile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-perf-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'library.json');
}

// A cache that counts its writes to disk.
function countedCache(file = null) {
  const cache = createRecordingCache(file);
  const save = cache.save.bind(cache);
  const counted = {
    writes: 0,
    get warning() {
      return cache.warning;
    },
    load: (id) => cache.load(id),
    save(id, records) {
      counted.writes++;
      return save(id, records);
    },
  };
  return counted;
}

async function recording(t, options = {}) {
  const f = createFixture(options);
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'recording');
  return f;
}

// The windows main sends state to, counting what each gets.
function fakeWindows() {
  const sent = { state: 0, clock: [] };
  return {
    sent,
    syncAccess() {},
    send(channel) {
      if (channel === 'bloom:state') sent.state++;
    },
    sendClock(elapsed) {
      sent.clock.push(elapsed);
    },
  };
}

function appStateFor(engine, windows) {
  const app = createAppState({
    engine,
    prefs: { all: () => ({ onboardingComplete: true }) },
    theme: { follow() {} },
    tray: { setAvailable() {}, paint() {} },
    notifications: { observe() {} },
    windows,
  });
  engine.onState(app.broadcast);
  app.broadcast(engine.getState());
  return app;
}

test('a recording’s clock makes no copy of the whole state, and its listeners get the same parts again', async (t) => {
  const f = await recording(t);
  const seen = [];
  f.engine.onState((state) => seen.push(state));
  const clone = globalThis.structuredClone;
  let copies = 0;
  globalThis.structuredClone = (value, options) => {
    copies++;
    return clone(value, options);
  };
  try {
    for (let second = 0; second < 10; second++) {
      f.advance(1000);
      t.mock.timers.tick(1000);
    }
  } finally {
    globalThis.structuredClone = clone;
  }
  assert.equal(seen.length, 10, 'one state a second, as before');
  assert.deepEqual(seen.map((s) => s.elapsed), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(copies, 0, 'no copy of the state, library and all, once a second');
  assert.equal(seen[9].recordings, seen[0].recordings, 'the rest is the same, not a new copy');
  assert.deepEqual({ ...seen[9], elapsed: 0 }, { ...f.engine.getState(), elapsed: 0 });
  // A real change is copied whole again, so no listener shares the engine's own objects.
  await f.command('mark', { text: 'A thought' });
  assert.notEqual(seen.at(-1).recordings, seen[9].recordings);
  assert.equal(seen.at(-1).marks.length, 1);
});

test('while recording, the windows get the time once a second and the whole state only when it changes', async (t) => {
  const f = await recording(t);
  const windows = fakeWindows();
  appStateFor(f.engine, windows);
  // The state sent at first was read anew, so the first second goes whole; then the time alone.
  f.advance(1000);
  t.mock.timers.tick(1000);
  const whole = windows.sent.state;
  for (let second = 0; second < 10; second++) {
    f.advance(1000);
    t.mock.timers.tick(1000);
  }
  assert.deepEqual(windows.sent.clock, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 'the clock still moves every second');
  assert.equal(windows.sent.state, whole, 'no whole state for the clock alone');
  await f.command('mark', { text: 'A thought' });
  const marked = windows.sent.state;
  assert.ok(marked > whole, 'a mark is sent whole');
  f.advance(1000);
  t.mock.timers.tick(1000);
  assert.equal(windows.sent.state, marked, 'and the next second is the time alone again');
  assert.equal(windows.sent.clock.at(-1), 12);
});

test('a preference changed between ticks goes out whole with the next one', async (t) => {
  const f = await recording(t);
  const windows = fakeWindows();
  let values = { onboardingComplete: true, practiceTips: 'control' };
  const app = createAppState({
    engine: f.engine,
    prefs: { all: () => values },
    theme: { follow() {} },
    tray: { setAvailable() {}, paint() {} },
    notifications: { observe() {} },
    windows,
  });
  f.engine.onState(app.broadcast);
  app.broadcast(f.engine.getState());
  const whole = windows.sent.state;
  values = { ...values, practiceTips: 'panel' };
  f.advance(1000);
  t.mock.timers.tick(1000);
  assert.equal(windows.sent.state, whole + 1);
  assert.deepEqual(windows.sent.clock, []);
});

test('library changes made together are one write, a moment later', async (t) => {
  const cache = countedCache();
  const f = await recording(t, { cache });
  const before = cache.writes;
  for (let i = 0; i < 20; i++) await f.command('mark', { text: `Note ${i}` });
  assert.equal(cache.writes, before, 'nothing written yet');
  t.mock.timers.tick(250);
  assert.equal(cache.writes, before + 1, 'twenty marks, one write');
  assert.equal(cache.load(SCOPE)[0].marks.length, 20);
});

test('an upload’s progress is one write, however many times it moves', async (t) => {
  const cache = countedCache();
  const f = await recording(t, { cache });
  await f.command('stop');
  const sessionId = f.engine.getState().sessionId;
  t.mock.timers.tick(250);
  const before = cache.writes;
  for (let i = 1; i < 20; i++) {
    f.recorder.emit('recording-progress', { sessionId, recordingId: `job-${sessionId}`, progress: i / 20 });
    await flush();
  }
  t.mock.timers.tick(250);
  assert.equal(cache.writes, before + 1, 'the stage is written once; the progress is never kept');
  assert.equal(f.engine.getState().recordings[0].progress, 0.95);
});

test('an upload’s progress reaches the windows once a percent, not at every event', async (t) => {
  const f = await recording(t);
  await f.command('stop');
  const sessionId = f.engine.getState().sessionId;
  const progress = (value) => f.recorder.emit('recording-progress', { sessionId, recordingId: `job-${sessionId}`, progress: value });
  progress(0.1);
  await flush();
  let sent = 0;
  f.engine.onState(() => sent++);
  // The recorder reports many times a second; the windows draw whole percents.
  for (let i = 1; i <= 50; i++) {
    progress(0.1 + i * 0.0001);
    await flush();
  }
  assert.equal(sent, 0, 'still 10%: nothing new to draw');
  progress(0.1234);
  await flush();
  assert.equal(sent, 1, 'now 12%');
  assert.equal(f.engine.getState().recordings[0].progress, 0.1234);
  // Done sending: the stage changes, whatever the percent.
  progress(1);
  await flush();
  assert.equal(sent, 2);
  assert.equal(f.engine.getState().recordings[0].jobStage, 'registering');
});

test('polling a 101-record library sends full window state only for visible upload changes', async (t) => {
  const records = Array.from({ length: 100 }, (_, i) => ({
    id: `video-${i}`, title: 'Earlier', streamUrl: 'https://stream.example/earlier', transcript: 'Words '.repeat(1000),
  }));
  const f = await recording(t, { records });
  await f.command('stop');
  assert.equal(f.engine.getState().recordings.length, 101);
  const windows = fakeWindows();
  appStateFor(f.engine, windows);
  const poll = async (progress) => {
    f.recorder.jobs[0].progress = progress;
    t.mock.timers.tick(3000);
    await flush();
  };
  await poll(0.1);
  const first = windows.sent.state;
  await poll(0.1);
  await poll(0.104);
  await poll(0.109);
  assert.equal(windows.sent.state, first);
  await poll(0.12);
  assert.equal(windows.sent.state, first + 1);
  assert.equal(f.engine.getState().recordings[0].progress, 0.12);
  await poll(1);
  assert.equal(f.engine.getState().recordings[0].jobStage, 'registering');
  assert.equal(windows.sent.state, first + 2);
});

test('one rejected poll is followed by successful recovery without recorder events', async (t) => {
  const f = await recording(t);
  await f.command('stop');
  const job = f.recorder.jobs[0];
  f.recorder.recover = async () => {
    f.recorder.recover = async () => [{ ...job, progress: 0.42 }];
    throw new Error('unavailable');
  };
  t.mock.timers.tick(3000);
  await flush();
  t.mock.timers.tick(6000);
  await flush();
  assert.equal(f.engine.getState().recordings[0].progress, 0.42);
});

test('a rejected poll backs off up to a minute and resumes without recorder events', async (t) => {
  const f = await recording(t);
  await f.command('stop');
  let calls = 0;
  f.recorder.recover = async () => {
    calls++;
    if (calls <= 6) throw new Error('unavailable');
    return [{ ...f.recorder.jobs[0], progress: 0.5 }];
  };
  for (const seconds of [3, 6, 12, 24, 48, 60, 60, 3]) {
    const before = calls;
    t.mock.timers.tick(seconds * 1000 - 1);
    await flush();
    assert.equal(calls, before);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(calls, before + 1);
  }
  assert.equal(f.engine.getState().recordings[0].progress, 0.5);
});

test('a poll rejected after sign-out leaves the new scope alone', async (t) => {
  const f = await recording(t);
  await f.command('stop');
  const pending = deferred();
  let calls = 0;
  f.recorder.recover = () => {
    calls++;
    return pending.promise;
  };
  t.mock.timers.tick(3000);
  assert.equal(calls, 1);
  f.recorder.finish();
  await flush();
  await f.command('signOut');
  assert.equal(f.engine.getState().account.status, 'signed-out');
  pending.reject(new Error('unavailable'));
  await flush();
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(calls, 1);
  assert.equal(f.engine.getState().problem, null);
});

test('quitting writes what was waiting: no change is lost', async (t) => {
  const file = tempFile(t);
  const f = await recording(t, { cache: createRecordingCache(file) });
  await f.command('mark', { text: 'Said just before quitting' });
  f.engine.dispose(); // Record.md quits before the write was due
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).scopes[SCOPE];
  assert.deepEqual(saved[0].marks.map((m) => m.text), ['Said just before quitting']);
  assert.deepEqual(createRecordingCache(file).load(SCOPE)[0].marks.map((m) => m.text), ['Said just before quitting']);
});

test('the quit that shuts the recorder down writes the library before it waits for the recorder', async (t) => {
  const file = tempFile(t);
  const f = await recording(t, { cache: createRecordingCache(file) });
  await f.command('mark', { text: 'Kept' });
  let onDisk = null;
  f.recorder.shutdown = async () => {
    onDisk = JSON.parse(fs.readFileSync(file, 'utf8')).scopes[SCOPE];
  };
  await f.engine.shutdown();
  assert.deepEqual(onDisk[0].marks.map((m) => m.text), ['Kept']);
  assert.equal(onDisk[0].jobStage, 'finalizing', 'with the Stop the quit made');
});

test('a recording is on disk, with the recorder’s id, before anything waits', async (t) => {
  const file = tempFile(t);
  const f = await recording(t, { cache: createRecordingCache(file) });
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).scopes[SCOPE];
  assert.equal(saved.length, 1);
  assert.equal(saved[0].recordingId, f.engine.getState().recordings[0].recordingId);
  assert.ok(saved[0].recordingId);
});

test('a write that fails says so and is made again with the next change', async (t) => {
  const cache = countedCache();
  const f = await recording(t, { cache });
  const save = cache.save;
  cache.save = () => {
    throw new Error('disk full');
  };
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => (console.warn = warn));
  await f.command('mark', { text: 'First' });
  t.mock.timers.tick(250);
  assert.match(f.engine.getState().notice, /disk space/);
  assert.equal(f.engine.getState().phase, 'recording', 'recording goes on');
  cache.save = save;
  await f.command('mark', { text: 'Second' });
  t.mock.timers.tick(250);
  assert.deepEqual(cache.load(SCOPE)[0].marks.map((m) => m.text), ['First', 'Second']);
});

test('while every unsent recording waits for a connection, the recorder is asked less and less often', async (t) => {
  const f = await recording(t, { retryDelay: () => 24 * 60 * 60 * 1000 });
  let asked = 0;
  const recover = f.recorder.recover;
  f.recorder.recover = (...args) => {
    asked++;
    return recover(...args);
  };
  await f.command('stop');
  const sessionId = f.engine.getState().sessionId;
  f.recorder.emit('recording-relay-failed', { sessionId, permanent: false });
  await flush();
  assert.equal(f.engine.getState().recordings[0].jobStage, 'waiting-connection');
  for (let second = 0; second < 300; second++) {
    t.mock.timers.tick(1000);
    await flush();
  }
  // 3, 6, 12, 24, 48 s, then once a minute: 8 asks in five minutes, not 100.
  assert.ok(asked >= 5 && asked <= 9, `asked ${asked} times in five minutes`);
  // The connection is back and the recorder reports progress: asked every 3 s again at once,
  // not after the minute's wait.
  f.recorder.emit('recording-progress', { sessionId, recordingId: `job-${sessionId}`, progress: 0.5 });
  await flush();
  const now = asked;
  for (let second = 0; second < 12; second++) {
    t.mock.timers.tick(1000);
    await flush();
  }
  assert.ok(asked - now >= 3, `asked ${asked - now} times in 12 s once sending again`);
});

test('a refresh that brings nothing new writes nothing and sends nothing', async (t) => {
  const cache = countedCache();
  const f = createFixture({ cache, records: [1, 2, 3].map((n) => ({ id: `v${n}`, title: `Recording ${n}`, duration: 5, streamUrl: `https://stream.example/v${n}.m3u8`, playerUrl: `https://player.example/v${n}` })) });
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  f.engine.flush?.();
  assert.equal(f.engine.getState().recordings.length, 3);
  const writes = cache.writes;
  let sent = 0;
  f.engine.onState(() => sent++);
  await f.command('refresh');
  f.engine.flush?.();
  const after = { writes: cache.writes - writes, sent };
  assert.equal(after.writes, 0, 'nothing written');
  assert.equal(after.sent, 1, 'one state, from the account overview every refresh asks for; none from the library');
  assert.ok(f.engine.getState().recordings.every((r) => r.status === 'ready'));
  f.remote.get('v2').title = 'Renamed elsewhere';
  await f.command('refresh');
  f.engine.flush?.();
  assert.equal(cache.writes - writes, 1, 'a real change is written');
  assert.equal(f.engine.getState().recordings.find((r) => r.id === 'v2').title, 'Renamed elsewhere');
});

test('the library file is read when the library is first needed, not when Record.md starts', (t) => {
  const file = tempFile(t);
  const cache = createRecordingCache(file);
  fs.writeFileSync(file, JSON.stringify({ version: 1, scopes: { [SCOPE]: [{ id: 'r', title: 'Later', marks: [] }] } }));
  assert.equal(cache.load(SCOPE)[0].title, 'Later');
  // Read once: later loads are copies of what is held, not the file.
  fs.writeFileSync(file, 'corrupt');
  assert.equal(cache.load(SCOPE)[0].title, 'Later');
  assert.equal(cache.warning, null);
});

test('at launch the saved key is being checked at once, and the library is read once the first window is under way', async (t) => {
  const file = tempFile(t);
  fs.writeFileSync(file, JSON.stringify({ version: 1, scopes: { [SCOPE]: [{ id: 'r', title: 'Kept', marks: [] }] } }));
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const cache = countedCache(file);
  let loads = 0;
  const load = cache.load;
  cache.load = (id) => {
    loads++;
    return load(id);
  };
  // A launch with a saved key: the fixture's service and recorder, and a new engine on them.
  const { service, recorder } = createFixture();
  service.cachedIdentity = () => ({ scopeId: SCOPE });
  const engine = createVideoDBEngine({ service, recorder, cache, beforeLibrary: () => gate });
  t.after(() => engine.dispose());
  assert.equal(engine.getState().account.status, 'checking', 'the first window waits for the key, as before');
  assert.equal(loads, 0, 'the library is not read before the first window');
  release();
  await engine.ready.catch(() => {});
  await flush();
  assert.equal(loads, 1);
  assert.equal(engine.getState().recordings[0].title, 'Kept');
});

test('VideoDB’s SDK is loaded when it is first used, not when Record.md starts', async (t) => {
  const dir = path.dirname(tempFile(t));
  let loaded = 0;
  const service = createVideoDBBoundary({
    dataDir: dir,
    loadSdk: () => {
      loaded++;
      return {
        connect: () => ({ getCollections: async () => [{ id: 'c-1', name: 'Record.md Recordings' }] }),
        EditorTimeline: class {},
      };
    },
    captureSdk: { CaptureClient: class {} },
  });
  assert.equal(loaded, 0);
  assert.equal(service.cachedIdentity(), null);
  assert.equal(loaded, 0, 'reading the saved key needs no SDK');
  await service.signIn(['synthetic', 'key'].join('-')).catch(() => {});
  assert.equal(loaded, 1, 'loaded to sign in, once');
});

test('AI Assist’s readings redraw only the tip card; the tray panel puts them in place', async () => {
  const { shapeKey, readingsKey } = await import('../ui/shared/shape.js');
  const base = {
    phase: 'recording',
    elapsed: 12,
    recordings: [{ id: 'r', title: 'Take' }],
    coach: { status: 'live', tip: null, readings: { pace: 120, fillers: { total: 0, top: [] } } },
  };
  const later = { ...base, elapsed: 14, coach: { ...base.coach, readings: { pace: 131, fillers: { total: 1, top: [['um', 1]] } } } };
  for (const surface of ['workspace', 'recorder', 'panel'])
    assert.equal(shapeKey(surface, later), shapeKey(surface, base), `${surface}: no redraw for a reading`);
  assert.notEqual(readingsKey(later), readingsKey(base), 'the panel sees the readings changed');
  assert.notEqual(shapeKey('coach', later), shapeKey('coach', base), 'the tip card shows them');
  const renamed = { ...base, recordings: [{ id: 'r', title: 'Renamed' }] };
  assert.equal(shapeKey('coach', renamed), shapeKey('coach', base), 'the tip card draws only the coach');
  assert.notEqual(shapeKey('workspace', renamed), shapeKey('workspace', base));
  const tipped = { ...base, coach: { ...base.coach, tip: { id: 't', text: 'Slow down' } } };
  for (const surface of ['workspace', 'recorder', 'panel', 'coach'])
    assert.notEqual(shapeKey(surface, tipped), shapeKey(surface, base), `${surface}: a tip is drawn`);
});

test('on Windows and Linux, an install that cannot update says to reinstall, not the Mac’s advice', () => {
  const settings = path.join(__dirname, '..', 'ui', 'settings', 'settings.js');
  const hint = (platform) =>
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      Object.defineProperty(globalThis, 'navigator', { value: { platform: ${JSON.stringify(platform)} }, configurable: true });
      const { settings } = await import(${JSON.stringify(require('node:url').pathToFileURL(settings).href)});
      const { DEFAULTS } = (await import('node:module')).createRequire(${JSON.stringify(__filename)})('../main/prefs');
      process.stdout.write(settings({ prefs: DEFAULTS, permissions: { screen: true, mic: true }, phase: 'idle', pending: [], practice: null, version: '3.1.0', update: { state: 'unavailable' } }));
    `], { encoding: 'utf8' });
  assert.match(hint('MacIntel'), /Record\.md 3\.1\.0 · Move Record\.md to Applications to update/);
  for (const platform of ['Win32', 'Linux x86_64']) {
    const page = hint(platform);
    assert.doesNotMatch(page, /Applications/, platform);
    assert.match(
      page,
      /Record\.md 3\.1\.0 · Record\.md can’t update itself in this folder\. Reinstall it to get updates\./,
      platform,
    );
    assert.doesNotMatch(page, /Couldn’t check/, platform);
  }
});

for (const route of ['quit', 'sign out']) {
  test(`recovery polling resumes after a failed recorder shutdown on ${route}`, async (t) => {
    const f = await recording(t);
    let shutdown = false;
    f.recorder.shutdown = async () => {
      shutdown = true;
      throw new Error('still running');
    };
    if (route === 'quit') {
      await assert.rejects(f.engine.shutdown({ suspend: true }), /still running/);
    } else {
      await f.command('stop');
      f.recorder.emit('recording-token-error', { ...f.recorder.jobs[0], retrying: true });
      await flush();
      await f.command('signOut');
    }
    assert.ok(shutdown);
    assert.equal(f.engine.getState().account.status, 'signed-in');
    f.recorder.jobs[0].progress = 0.42;
    t.mock.timers.tick(3000);
    await flush();
    assert.equal(f.engine.getState().recordings[0].progress, 0.42);
  });
}

test('recovery reports one error per failure streak and keeps polling', async (t) => {
  const f = await recording(t);
  await f.command('stop');
  const { ServiceError } = require('../engine/videodb/errors');
  let calls = 0;
  f.recorder.recover = async () => {
    if (++calls === 3) return f.recorder.jobs;
    throw new ServiceError('unavailable', `Poll ${calls}`);
  };
  for (const seconds of [3, 6, 12, 3]) {
    t.mock.timers.tick(seconds * 1000);
    await flush();
    if (calls === 2) assert.equal(f.engine.getState().problem.message, 'Poll 1');
  }
  assert.equal(calls, 4);
  assert.equal(f.engine.getState().problem.message, 'Poll 4');
});

test('after restart a retained AI Assist take waits for completion outside the managed list', async (t) => {
  const cache = createRecordingCache();
  cache.save(SCOPE, [{
    id: 'take', sessionId: 'take-session', captureSessionId: 'live', recordingId: 'rec',
    title: 'Practice', status: 'processing', jobStage: 'sending', progress: 0.5,
  }]);
  const f = createFixture({ cache });
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  await flush();
  const [take] = f.engine.getState().recordings;
  assert.equal(take.status, 'processing');
  assert.equal(take.jobStage, 'waiting-connection');
  assert.equal(take.progress, null);
});

test('a recording finishes after a quit is called off', async (t) => {
  const f = await recording(t, { retryDelay: () => 1000 });
  await f.command('configure', { sources: {}, autoTranscribe: false });
  await f.command('stop');
  const first = deferred();
  const playback = f.service.getPlayback;
  let reads = 0;
  f.service.getPlayback = (id) => ++reads === 1 ? first.promise : playback(id);
  f.recorder.finish();
  await flush();
  assert.equal(reads, 1);
  f.recorder.shutdown = async () => { throw new Error('still running'); };
  await assert.rejects(f.engine.shutdown({ suspend: true }), /still running/);
  first.resolve({ streamUrl: 'https://stream.example/first' });
  await flush();
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(f.engine.getState().recordings[0].status, 'ready');
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(reads, 2);
});
