// Discard and Start over on the recorder bar, in the engine: the recording is stopped as usual
// and still goes to VideoDB; Record.md marks it discarded, hides it, can restore it, and deletes
// it from VideoDB on a launch 7 days on (retrying a delete that failed at the next launch).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createFixture, flush, deferred } = require('./helpers/fixture');
const { createRecordingCache, SAVE_FAILED } = require('../engine/videodb/cache');
const { KEEP_DISCARDED_MS } = require('../engine/videodb/model');

const setup = async (t, options) => {
  const f = createFixture(options);
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  return f;
};
const settle = async () => {
  for (let i = 0; i < 10; i++) await flush();
};
const DAY = 24 * 60 * 60 * 1000;

test('Discard stops the recording, keeps it for VideoDB and frees the bar for the next', async (t) => {
  const f = await setup(t);
  await f.command('start');
  const session = f.engine.getState().sessionId;
  await f.command('discardRecording');
  const state = f.engine.getState();
  assert.equal(state.phase, 'idle', 'ready for the next recording at once');
  assert.equal(state.sessionId, null);
  assert.equal(state.result, null);
  assert.ok(f.calls.some(([name]) => name === 'stop'), 'stopped as Stop does');
  const record = state.recordings.find((r) => r.sessionId === session);
  assert.ok(Number.isFinite(record.discardedAt), 'marked discarded');
  assert.equal(state.pending.find((p) => p.id === record.id)?.discarded, true);

  // It still reaches VideoDB, and being ready shows nothing and is not transcribed.
  f.recorder.finish(session);
  await settle();
  const ready = f.engine.getState().recordings.find((r) => r.id === record.id);
  assert.equal(ready.status, 'ready');
  assert.ok(ready.videoId);
  assert.equal(f.engine.getState().phase, 'idle');
  assert.equal(f.engine.getState().result, null, 'no "ready" for a discarded recording');
  assert.equal(ready.transcriptStatus, 'not-requested');
});

test('Discard while paused works, and does nothing between recordings', async (t) => {
  const f = await setup(t);
  await f.command('discardRecording');
  assert.equal(f.calls.filter(([name]) => name === 'stop').length, 0);
  await f.command('start');
  await f.command('pause');
  await f.command('discardRecording');
  assert.equal(f.engine.getState().phase, 'idle');
  assert.ok(Number.isFinite(f.engine.getState().recordings[0].discardedAt));
});

test('a recording discarded after it is ready leaves the finished state for idle', async (t) => {
  const f = await setup(t);
  await f.command('start');
  const session = f.engine.getState().sessionId;
  // Ready before Stop is confirmed: the stop sees a ready recording.
  f.recorder.stop = async function stop() {
    f.calls.push(['stop']);
    f.recorder.finish(session);
    await settle();
  };
  await f.command('discardRecording');
  assert.equal(f.engine.getState().phase, 'idle');
  assert.equal(f.engine.getState().result, null);
});

test('Start over: discarded, then a new recording starts with the same sources', async (t) => {
  const f = await setup(t);
  await f.command('setSource', { key: 'systemAudio', value: true });
  await f.command('refreshWindows');
  await f.command('chooseWindow', { id: 'window:b' });
  await f.command('start');
  const first = f.engine.getState().sessionId;
  await f.command('discardRecording');
  assert.equal(f.engine.getState().sources.window, 'window:b', 'the same window');
  assert.equal(f.engine.getState().sources.systemAudio, true, 'the same sound');
  await f.command('start');
  const starts = f.calls.filter(([name]) => name === 'start').map(([, args]) => args);
  assert.equal(starts.length, 2);
  assert.deepEqual(starts[1].channels, starts[0].channels);
  const state = f.engine.getState();
  assert.equal(state.phase, 'recording');
  assert.notEqual(state.sessionId, first);
  const fresh = state.recordings.find((r) => r.sessionId === state.sessionId);
  assert.equal(fresh.discardedAt, undefined, 'the new one is not discarded');
  // The first finishes in the background without taking over the new recording's state.
  f.recorder.finish(first);
  await settle();
  assert.equal(f.engine.getState().phase, 'recording');
});

test('Search leaves out discarded recordings; restore brings one back with its transcript', async (t) => {
  const f = await setup(t);
  await f.command('start');
  const session = f.engine.getState().sessionId;
  await f.command('discardRecording');
  f.recorder.finish(session);
  await settle();
  const record = f.engine.getState().recordings.find((r) => r.sessionId === session);
  await f.command('search', { text: 'second thought' });
  assert.deepEqual(f.engine.getState().search.results, [], 'not found while discarded');

  await f.command('restoreDiscarded', { id: record.id });
  await settle();
  const back = f.engine.getState().recordings.find((r) => r.id === record.id);
  assert.equal('discardedAt' in back, false);
  assert.equal(f.engine.getState().pending.some((p) => p.discarded), false);
  assert.equal(back.transcriptStatus, 'ready', 'the transcript it waited for');
  await f.command('search', { text: 'second thought' });
  assert.equal(f.engine.getState().search.results[0]?.id, record.id);
  // Restoring what is not discarded changes nothing.
  assert.equal(f.engine.command('restoreDiscarded', { id: record.id }), true);
  assert.equal(f.engine.command('restoreDiscarded', {}), false, 'an id is required');
});

test('discarded is kept across launches', async (t) => {
  const cache = createRecordingCache();
  const f = await setup(t, { cache });
  await f.command('start');
  await f.command('discardRecording');
  const [saved] = cache.load(f.scopeId);
  assert.ok(Number.isFinite(saved.discardedAt));
});

// A launch: a new engine on the same cache and service, signed in.
function seeded(t, records, remote) {
  const cache = createRecordingCache();
  cache.save('a'.repeat(64), records);
  const f = createFixture({ cache, records: remote });
  t.after(() => f.engine.dispose());
  return f;
}
const record = (id, discardedAt) => ({
  id,
  videoId: `video-${id}`,
  title: id,
  marks: [],
  status: 'ready',
  ...(discardedAt ? { discardedAt } : {}),
});
const video = (id) => ({ id: `video-${id}`, title: id, duration: 5, streamUrl: 'https://stream.example/v.m3u8' });

test('on a launch 7 days on, a discarded recording is deleted from VideoDB; newer ones wait', async (t) => {
  const now = Date.now();
  const f = seeded(
    t,
    [record('old', now - KEEP_DISCARDED_MS - DAY), record('recent', now - 6 * DAY), record('kept')],
    [video('old'), video('recent'), video('kept')],
  );
  await f.command('signIn', { key: 'synthetic-key' });
  await settle();
  assert.equal(f.remote.has('video-old'), false, 'deleted from VideoDB');
  assert.deepEqual(
    f.engine.getState().recordings.map((r) => r.id).sort(),
    ['kept', 'recent'],
  );
  assert.ok(f.remote.has('video-recent'));
  assert.ok(Number.isFinite(f.engine.getState().recordings.find((r) => r.id === 'recent').discardedAt));
});

test('a discarded recording whose delete fails is kept and tried again at the next launch', async (t) => {
  const cache = createRecordingCache();
  const old = Date.now() - KEEP_DISCARDED_MS - DAY;
  cache.save('a'.repeat(64), [record('old', old)]);
  const first = createFixture({ cache, records: [video('old')] });
  t.after(() => first.engine.dispose());
  first.service.deleteRecording = async () => {
    throw Object.assign(new Error('offline'), { code: 'network' });
  };
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => (console.warn = warn));
  await first.command('signIn', { key: 'synthetic-key' });
  await settle();
  assert.equal(first.engine.getState().recordings.length, 1, 'kept, still hidden');
  assert.ok(first.remote.has('video-old'));
  first.engine.dispose();

  const second = createFixture({ cache, records: [video('old')] });
  t.after(() => second.engine.dispose());
  await second.command('signIn', { key: 'synthetic-key' });
  await settle();
  assert.equal(second.remote.has('video-old'), false, 'deleted at the next launch');
  assert.equal(second.engine.getState().recordings.length, 0);
});

test('an earlier delete that was not confirmed: gone from VideoDB, so the record goes', async (t) => {
  const f = seeded(t, [record('old', Date.now() - KEEP_DISCARDED_MS - DAY)], [video('old')]);
  f.service.deleteRecording = async () => {
    throw Object.assign(new Error('check first'), { code: 'reconciliation-needed' });
  };
  // VideoDB no longer has it: the earlier delete went through.
  f.service.reconcileRecording = async () => ({ exists: false, recording: null, reconciliationNeeded: false });
  await f.command('signIn', { key: 'synthetic-key' });
  await settle();
  assert.equal(f.engine.getState().recordings.length, 0);
});

test('a discarded recording that never reached VideoDB waits, hidden', async (t) => {
  const f = seeded(t, [{ ...record('local', Date.now() - KEEP_DISCARDED_MS - DAY), videoId: undefined }], []);
  await f.command('signIn', { key: 'synthetic-key' });
  await settle();
  assert.equal(f.engine.getState().recordings.length, 1);
});

test('a recording restored while older ones are being deleted is kept', async (t) => {
  const old = Date.now() - KEEP_DISCARDED_MS - DAY;
  const f = seeded(t, [record('first', old), record('second', old)], [video('first'), video('second')]);
  const first = deferred();
  const deleteRecording = f.service.deleteRecording;
  f.service.deleteRecording = async (id) => {
    if (id === 'video-first') await first.promise;
    return deleteRecording(id);
  };
  await f.command('signIn', { key: 'synthetic-key' });
  await settle();
  // The first delete is on its way when the second is restored.
  await f.command('restoreDiscarded', { id: 'second' });
  first.resolve();
  await settle();
  assert.equal(f.remote.has('video-first'), false);
  assert.ok(f.remote.has('video-second'), 'not deleted from VideoDB');
  assert.deepEqual(f.engine.getState().recordings.map((r) => r.id), ['second']);
});

for (const [writes, failures] of [['available', 0], ['available on retry', 1], ['unavailable', Infinity]]) {
  test('Discard with library writes ' + writes, async (t) => {
    const cache = createRecordingCache();
    const f = await setup(t, { cache });
    await f.command('start');
    const save = cache.save.bind(cache);
    let attempts = 0;
    cache.save = (...args) => {
      if (++attempts <= failures) throw new Error();
      save(...args);
    };
    const saved = () => cache.load(f.scopeId)[0].discardedAt;
    const stop = f.recorder.stop.bind(f.recorder);
    let before;
    f.recorder.stop = () => {
      before = { attempts, saved: saved() };
      return stop();
    };
    await f.command('discardRecording');
    const s = f.engine.getState();
    const { discardedAt } = s.recordings[0];
    assert.ok(Number.isFinite(discardedAt));
    assert.deepEqual(before, { attempts: 1, saved: failures ? undefined : discardedAt });
    assert.equal(s.phase, 'idle');
    if (failures) assert.equal(s.notice, SAVE_FAILED);
    if (failures === Infinity) {
      assert.equal(f.engine.flush(), false);
      cache.save = save;
    }
    assert.equal(f.engine.flush(), true);
    assert.equal(saved(), discardedAt);
  });
}

test('sample Discard keeps the selected sources and the discarded recording', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const e = require('../engine/sample').createSampleEngine();
  t.after(() => e.dispose());
  e.command('setSource', { key: 'mic', value: false });
  e.command('start');
  t.mock.timers.tick(1200);
  const { sessionId } = e.getState();
  e.command('pause');
  e.command('discardRecording', { sessionId: 'other', requestId: 'first' });
  assert.equal(e.getState().phase, 'paused');
  e.command('discardRecording', { sessionId, requestId: 'second' });
  const s = e.getState();
  assert.equal(s.phase, 'idle');
  assert.equal(s.recordings[0].sessionId, sessionId);
  assert.ok(Number.isFinite(s.recordings[0].discardedAt));
  assert.equal(s.sources.mic, false);
  e.command('start');
  t.mock.timers.tick(1200);
  assert.equal(e.getState().phase, 'recording');
  assert.equal(e.getState().sources.mic, false);
});

test('the bar identifies both the recording and its Discard request', () => {
  const { validCommand } = require('../engine/videodb/validate');
  const { validArgs } = require('../engine/sample/validate');
  for (const valid of [validCommand, validArgs]) {
    const args = { sessionId: 'one', requestId: 'two' };
    assert.ok(valid('discardRecording', {}));
    assert.ok(valid('discardRecording', args));
    for (const key of Object.keys(args)) {
      assert.equal(valid('discardRecording', { [key]: args[key] }), false);
      for (const value of ['', 2, null, 'x'.repeat(181)])
        assert.equal(valid('discardRecording', { ...args, [key]: value }), false);
    }
  }
});
