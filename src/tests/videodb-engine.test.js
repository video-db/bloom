const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createFixture, deferred, flush } = require('./helpers/fixture');
const { createRecordingCache, persisted } = require('../engine/videodb/cache');
const { createJobs } = require('../engine/videodb/jobs');

const setup = async (t, options) => {
  const f = createFixture(options);
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  return f;
};

test('sign-in loads real-shaped empty state and never starts capture', async (t) => {
  const { engine, calls } = await setup(t);
  assert.equal(engine.getState().sample, false);
  assert.equal(engine.getState().account.status, 'signed-in');
  assert.equal(calls.length, 0);
  const copy = engine.getState();
  copy.sources.mic = false;
  assert.equal(engine.getState().sources.mic, true);
  assert(!JSON.stringify(copy).includes('synthetic-key'));
});

test('disabled audio is excluded before native start and server storage is always off', async (t) => {
  const f = await setup(t);
  await f.command('setSource', { key: 'mic', value: false });
  await f.command('start');
  const channels = f.calls.find(([name]) => name === 'start')[1].channels;
  assert.deepEqual(channels, [
    { channelId: 'display:1', type: 'video', isPrimary: true, store: false },
  ]);
  assert.equal(f.engine.getState().phase, 'recording');
});

test('selected sources are paused together and paused time is excluded from marks', async (t) => {
  const f = await setup(t);
  await f.command('setSource', { key: 'systemAudio', value: true });
  await f.command('start');
  f.advance(5000);
  await f.command('pause');
  f.advance(9000);
  assert.equal(f.engine.getState().elapsed, 5);
  assert.deepEqual(f.calls.find(([name]) => name === 'pause')[1], [
    'screen',
    'mic',
    'system_audio',
  ]);
  await f.command('resume');
  f.advance(3000);
  await f.command('pause');
  assert.equal(f.engine.getState().elapsed, 8);
  // Where it was paused, as the file counts time (it keeps running through a pause).
  f.advance(2000);
  await f.command('stop');
  assert.deepEqual(f.engine.getState().recordings[0].pauses, [
    { from: 5, to: 14 },
    { from: 17, to: 19 },
  ]);
});

test('Stop remains uncertain after rejection and another Start cannot overlap', async (t) => {
  const f = await setup(t);
  await f.command('start');
  f.recorder.stop = async () => {
    throw new Error('no response');
  };
  await f.command('stop');
  assert.equal(f.engine.getState().phase, 'stopped');
  assert.equal(f.engine.getState().problem.kind, 'capture-unknown');
  await f.command('start');
  assert.equal(f.calls.filter(([name]) => name === 'start').length, 1);
});

test('rejected Start is visible, no fake success appears, and no overlapping start is allowed', async (t) => {
  const f = await setup(t);
  f.recorder.start = async () => {
    throw new Error('native start rejected');
  };
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'stopped');
  assert.equal(f.engine.getState().recordings[0].status, 'error');
  assert.equal(f.engine.getState().result, null);
});

test('a Start the recorder refuses leaves nothing behind and Start available', async (t) => {
  const f = await setup(t);
  f.recorder.start = async () => {
    throw Object.assign(new Error('Recording could not start.'), {
      refused: true,
    });
  };
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'idle');
  assert.equal(
    f.engine.getState().recordings.length,
    0,
    'nothing was recorded',
  );
  assert.ok(f.engine.getState().problem);
  // Nothing stands in the way of trying again, quitting or signing out.
  delete f.recorder.start;
  await f.command('signOut');
  assert.equal(f.engine.getState().account.status, 'signed-out');
});

test('Stop after a Start that never took ends in idle, not in a state nothing leaves', async (t) => {
  const f = await setup(t);
  f.recorder.start = async () => {
    throw new Error('no answer');
  };
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'stopped');
  // The recorder, asked to stop, says nothing was being recorded.
  f.recorder.stop = async () => ({ nothing: true });
  await f.command('stop');
  assert.equal(f.engine.getState().phase, 'idle');
  assert.equal(f.engine.getState().recordings.length, 0);
  assert.equal(f.engine.getState().problem.kind, 'nothing-recorded');
});

test('a failed preflight leaves Start available after the permission is corrected', async (t) => {
  const f = await setup(t);
  f.recorder.permission.screen = false;
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'idle');
  assert.equal(f.engine.getState().recordings.length, 0);
  f.recorder.permission.screen = true;
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'recording');
});

test('Stop and relay acceptance do not imply playback; completion makes the same row ready', async (t) => {
  const f = await setup(t);
  await f.command('start');
  await f.command('stop');
  const id = f.engine.getState().recordings[0].id;
  assert.equal(f.engine.getState().phase, 'saving');
  assert.equal(f.engine.getState().result, null);
  f.recorder.finish();
  await flush();
  assert.equal(f.engine.getState().phase, 'finished');
  assert.equal(f.engine.getState().recordings.length, 1);
  assert.equal(f.engine.getState().result.id, id);
  // With the setting on (the default) a new recording is transcribed, then summarised.
  await f.engine.whenIdle();
  await flush();
  const ready = f.engine.getState().recordings[0];
  assert.equal(ready.transcriptStatus, 'ready');
  assert.equal(ready.paragraphs.length, 2);
  assert.equal(ready.summary.keyPoints[0].at, 0);
  assert.equal(ready.summaryStatus, 'ready');
});

test('a slow automatic transcript request is not shown as a problem with the recording', async (t) => {
  const f = await setup(t);
  const { ServiceError } = require('../engine/videodb/errors');
  f.service.requestTranscript = async () => {
    throw new ServiceError('timeout', 'The response was delayed. Check the result before trying again.', { uncertain: true });
  };
  await f.command('start');
  await f.command('stop');
  f.recorder.finish();
  await flush();
  await f.engine.whenIdle();
  await flush();
  assert.equal(f.engine.getState().phase, 'finished');
  assert.equal(f.engine.getState().problem, null);
});

test('with automatic transcription off, a new recording is left untranscribed', async (t) => {
  const f = await setup(t);
  await f.command('configure', { sources: {}, autoTranscribe: false });
  await f.command('start');
  await f.command('stop');
  f.recorder.finish();
  await flush();
  await f.engine.whenIdle();
  const record = f.engine.getState().recordings[0];
  assert.equal(record.status, 'ready');
  assert.equal(record.transcriptStatus, 'not-requested');
  assert.equal(record.summary, undefined);
  assert.equal(
    f.calls.some(([name]) => name === 'summarise'),
    false,
  );
  // Asking for the transcript by hand still brings the summary with it.
  await f.command('requestTranscript', { id: record.id });
  assert.equal(f.engine.getState().recordings[0].summaryStatus, 'ready');
});

test('completion before the Stop response is not overwritten by a saving spinner', async (t) => {
  const f = await setup(t);
  await f.command('start');
  f.recorder.stop = async () => {
    f.recorder.finish();
    await flush();
  };
  await f.command('stop');
  await flush();
  assert.equal(f.engine.getState().phase, 'finished');
});

test('duplicate completion and a second recording do not duplicate or cross-wire results', async (t) => {
  const f = await setup(t);
  await f.command('start');
  await f.command('stop');
  const first = f.recorder.finish();
  await flush();
  f.recorder.emit('processing-complete', first);
  await flush();
  await f.command('newRecording');
  await f.command('start');
  await f.command('stop');
  f.recorder.finish();
  await flush();
  assert.equal(f.engine.getState().phase, 'finished');
  assert.equal(f.engine.getState().recordings.length, 2);
});

test('native unexpected stop clears the Recording indication and begins finalization', async (t) => {
  const f = await setup(t);
  await f.command('start');
  f.recorder.emit('recording-complete', {
    sessionId: f.engine.getState().sessionId,
  });
  await flush();
  assert.equal(f.engine.getState().phase, 'saving');
});

test('partial pause failure never claims that nothing is being captured', async (t) => {
  const f = await setup(t);
  await f.command('start');
  f.recorder.pause = async () => {
    throw new Error('partial failure');
  };
  await f.command('pause');
  assert.equal(f.engine.getState().phase, 'recording');
  assert.equal(f.engine.getState().problem.kind, 'pause-failed');
});

test('sign-out during pending upload is refused and cached work stays visible', async (t) => {
  const f = await setup(t);
  await f.command('start');
  await f.command('stop');
  await f.command('signOut');
  assert.equal(f.engine.getState().account.status, 'signed-in');
  assert.equal(f.engine.getState().recordings.length, 1);
});

test('a recording that can’t be processed does not stand in the way of signing out', async (t) => {
  const f = await setup(t);
  await f.command('start');
  await f.command('stop');
  // Processing failed: the recording waits to be recovered and will not finish by itself.
  f.recorder.emit('recording-relay-failed', {
    sessionId: f.recorder.active,
    permanent: true,
  });
  await flush();
  assert.equal(f.engine.getState().phase, 'processing-error');
  assert.equal(f.engine.getState().pending[0].status, 'failed');
  await f.command('signOut');
  assert.equal(f.engine.getState().account.status, 'signed-out');
  assert.equal(f.engine.getState().problem, null);
});

test('restart discovers the retained job with no media path in renderer state', async (t) => {
  const f = createFixture();
  t.after(() => f.engine.dispose());
  f.recorder.jobs = [
    {
      recordingId: 'job-1',
      sessionId: 'session-old',
      stage: 'awaiting_token',
      path: '/private/media.mp4',
    },
  ];
  await f.command('signIn', { key: 'synthetic-key' });
  assert.equal(f.engine.getState().pending.length, 1);
  assert.equal(
    JSON.stringify(f.engine.getState()).includes('/private/'),
    false,
  );
});

test('cache saves marks but excludes signed URLs and preserves corrupt bytes for recovery', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-cache-'));
  try {
    const file = path.join(dir, 'library.json');
    const cache = createRecordingCache(file);
    cache.save('a'.repeat(64), [
      {
        id: 'r',
        title: 'Title',
        marks: [{ at: 1, text: 'Note' }],
        streamUrl: 'https://secret.example/signed',
      },
    ]);
    assert(!fs.readFileSync(file, 'utf8').includes('secret.example'));
    assert.equal(
      createRecordingCache(file).load('a'.repeat(64))[0].marks[0].text,
      'Note',
    );
    fs.writeFileSync(file, 'corrupt');
    assert(createRecordingCache(file).warning);
    assert.equal(
      fs.readdirSync(dir).filter((f) => f.includes('.corrupt-')).length,
      1,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('source defaults do not overwrite a manual selection when appearance changes', async (t) => {
  const f = await setup(t);
  await f.command('setSource', { key: 'mic', value: false });
  await f.command('configure', {
    sources: { mic: true, systemAudio: false, camera: false },
  });
  assert.equal(f.engine.getState().sources.mic, false);
});

test('invalid, prototype and sample-only commands never enter the real engine', async (t) => {
  const f = await setup(t);
  assert.equal(f.engine.command('__proto__'), false);
  assert.equal(f.engine.command('simulate', { kind: 'connection' }), false);
  assert.equal(f.engine.command('signIn', { key: 123 }), false);
});

test('shutdown waits for Stop confirmation before requesting suspended upload recovery', async (t) => {
  const f = await setup(t);
  await f.command('start');
  const pending = deferred();
  f.recorder.stop = () => pending.promise;
  const quit = f.engine.shutdown({ suspend: true });
  assert.equal(
    f.calls.some(([name]) => name === 'shutdown'),
    false,
  );
  pending.resolve();
  await quit;
  assert.deepEqual(f.calls.find(([name]) => name === 'shutdown')[1], {
    suspend: true,
  });
});

test('installed SDK composes a signed-out real engine without native capture or credentials', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-sdk-engine-'));
  let engine;
  try {
    engine = require('../engine').createEngine({
      mode: 'videodb',
      dataDir: dir,
      permissionStatus: () => false,
    });
    await engine.ready;
    assert.equal(engine.getState().account.status, 'signed-out');
    assert.equal(engine.getState().sample, false);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    engine?.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a storage failure before native Start never leaves an endless starting state', async (t) => {
  const cache = createRecordingCache();
  const f = await setup(t, { cache });
  cache.save = () => {
    throw Object.assign(new Error('storage unavailable'), { code: 'storage' });
  };
  await f.command('start');
  assert.equal(
    f.calls.some(([name]) => name === 'start'),
    false,
  );
  assert.equal(f.engine.getState().phase, 'idle');
  assert.equal(f.engine.getState().sessionId, null);
});

test('a confirmed Stop stays stopped even if the app cache cannot be written', async (t) => {
  const cache = createRecordingCache();
  const f = await setup(t, { cache });
  await f.command('start');
  cache.save = () => {
    throw Object.assign(new Error('storage unavailable'), { code: 'storage' });
  };
  await f.command('stop');
  assert.equal(f.engine.getState().phase, 'saving');
});

test('failed retained media can be left for recovery without blocking every later recording', async (t) => {
  const f = await setup(t);
  await f.command('start');
  await f.command('stop');
  f.recorder.emit('recording-relay-failed', {
    sessionId: f.engine.getState().sessionId,
    permanent: true,
  });
  await flush();
  assert.equal(f.engine.getState().phase, 'processing-error');
  await f.command('newRecording');
  assert.equal(f.engine.getState().phase, 'idle');
  assert.equal(f.engine.getState().recordings[0].paused, true);
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'recording');
  assert.equal(f.engine.getState().recordings.length, 2);
});

test('a failed title update does not block an already playable recording', async (t) => {
  const f = await setup(t);
  await f.command('setPurpose', { text: 'Requested title' });
  await f.command('start');
  await f.command('stop');
  f.service.rename = async () => {
    throw new Error('rename failed');
  };
  f.recorder.finish();
  await flush();
  assert.equal(f.engine.getState().phase, 'finished');
  assert.equal(f.engine.getState().recordings[0].status, 'ready');
  assert.equal(f.engine.getState().recordings[0].pendingOperation, 'rename');
});

test('the account overview, a browsed collection and search are read-only views', async () => {
  const { engine, service, calls, command } = createFixture({
    records: [
      {
        id: 'v1',
        title: 'Standup',
        duration: 10,
        streamUrl: 'https://stream.example/v1.m3u8',
        playerUrl: 'https://player.example/v1',
      },
    ],
  });
  await command('signIn', { key: 'key' });
  let s = engine.getState();
  assert.equal(s.credits, 316.28);
  assert.deepEqual(
    s.collections.slice(0, 2).map((c) => c.name),
    ['Record.md Recordings', 'Product reviews'],
    'Record.md’s own collection comes first, the rest by name',
  );

  await command('openCollection', { id: 'collection-2' });
  s = engine.getState();
  assert.equal(s.browsing.status, 'ready');
  assert.deepEqual(
    s.browsing.recordings.map((r) => [r.title, r.readOnly, r.collectionId]),
    [
      ['Design critique', true, 'collection-2'],
      ['Sprint demo', true, 'collection-2'],
    ],
  );
  assert.equal(s.recordings.length, 1, 'Record.md’s own recordings are untouched');

  // A browsed video can be opened and read, never renamed or deleted.
  await command('openRecording', { id: 'shelf-1' });
  assert.equal(
    engine.getState().browsing.recordings[0].transcriptStatus,
    'ready',
  );
  await command('renameRecording', { id: 'shelf-1', text: 'Mine now' });
  await command('deleteRecording', { id: 'shelf-1' });
  assert.equal(
    calls.some(([name]) => name === 'rename'),
    false,
  );
  assert.equal(engine.getState().browsing.recordings.length, 2);

  // Record.md's own collection is the Recordings place, not a browsed one.
  await command('openCollection', { id: 'collection-1' });
  assert.equal(engine.getState().browsing, null);

  await command('search', { text: '  second thought ' });
  s = engine.getState();
  assert.equal(s.search.status, 'ready');
  assert.deepEqual(
    s.search.results.map((r) => [r.id, r.title, r.start]),
    [['v1', 'Standup', 4]],
  );
  await command('search', { text: 'nothing like this' });
  assert.deepEqual(engine.getState().search.results, []);
  await command('search', { text: '' });
  assert.equal(engine.getState().search.status, 'idle');

  await command('signOut');
  s = engine.getState();
  assert.deepEqual(
    [s.collections, s.credits, s.browsing, s.search.status],
    [[], null, null, 'idle'],
    'nothing about the account outlives sign-out',
  );
  assert.equal(typeof service.usage, 'function');
  engine.dispose();
});

test('collection actions update the sidebar and open collection, and protect the recording destination', async (t) => {
  const { engine, command, calls } = await setup(t);
  await command('openCollection', { id: 'collection-2' });
  await command('renameCollection', { id: 'collection-2', text: 'Reviews' });
  assert.equal(engine.getState().browsing.name, 'Reviews');
  assert.equal(
    engine.getState().collections.find((c) => c.id === 'collection-2').name,
    'Reviews',
  );
  await command('deleteCollection', { id: 'collection-2' });
  assert.equal(engine.getState().browsing, null);
  assert(!engine.getState().collections.some((c) => c.id === 'collection-2'));
  await command('renameCollection', { id: 'collection-1', text: 'Wrong' });
  await command('deleteCollection', { id: 'collection-1' });
  assert.equal(
    calls.filter(([name]) => /^(rename|delete)Collection$/.test(name)).length,
    2,
  );
});

test('an uncertain deleted collection remains reachable for reconciliation', async (t) => {
  const { engine, service, command } = await setup(t);
  const list = service.listCollections;
  service.pendingOperations = () => [
    { key: 'collection:collection-2', kind: 'delete' },
  ];
  service.listCollections = async () =>
    (await list()).filter((c) => c.id !== 'collection-2');
  await command('refresh');
  assert.equal(
    engine.getState().collections.find((c) => c.id === 'collection-2')
      .pendingOperation.kind,
    'delete',
  );
  service.reconcileCollectionAction = async () => {
    service.pendingOperations = () => [];
    return { reconciliationNeeded: false };
  };
  await command('reconcileCollectionAction', { id: 'collection-2' });
  assert(!engine.getState().collections.some((c) => c.id === 'collection-2'));
});

test('reconciling a collection rename refreshes its open heading', async (t) => {
  const { engine, service, command } = await setup(t);
  await command('openCollection', { id: 'collection-2' });
  await service.renameCollection('collection-2', 'Confirmed name');
  await command('reconcileCollectionAction', { id: 'collection-2' });
  assert.equal(engine.getState().browsing.name, 'Confirmed name');
});

test('granting screen access refreshes channels discovered before permission', async (t) => {
  const f = createFixture();
  t.after(() => f.engine.dispose());
  const readyChannels = await f.recorder.channels();
  readyChannels.displays.push({ id: 'display:2', name: 'Studio Display' });
  f.recorder.permission.screen = false;
  f.recorder.channels = async () =>
    f.recorder.permission.screen
      ? readyChannels
      : { displays: [], mics: [], systemAudio: [] };
  await f.command('signIn', { key: 'synthetic-key' });
  assert.equal(f.engine.getState().sources.screen, '');
  f.recorder.permission.screen = true;
  await f.command('checkPermission');
  assert.equal(f.engine.getState().channels.displays.length, 2);
  assert.equal(f.engine.getState().sources.screen, 'display:1');
  await f.command('setSource', { key: 'screen', value: 'display:2' });
  await f.command('setSource', { key: 'systemAudio', value: true });
  await f.command('start');
  assert.equal(
    f.calls.find(([name]) => name === 'start')[1].channels[0].channelId,
    'display:2',
  );
});

test('permission requests refresh newly available microphone choices too', async (t) => {
  const f = await setup(t);
  f.recorder.permission.mic = false;
  await f.command('checkPermission');
  const channels = await f.recorder.channels();
  f.recorder.channels = async () => ({
    ...channels,
    mics: [{ id: 'mic:new', name: 'New microphone' }],
  });
  f.recorder.requestPermission = async () => {
    f.recorder.permission.mic = true;
  };
  await f.command('setPermission', { key: 'mic', value: true });
  assert.equal(f.engine.getState().sources.microphone, 'mic:new');
});

test('device refresh preserves a valid choice, reconciles removal and never runs during capture', async (t) => {
  const f = await setup(t);
  const channels = await f.recorder.channels();
  let reads = 0;
  channels.displays.push({ id: 'display:2', name: 'Studio Display' });
  f.recorder.channels = async () => {
    reads++;
    return structuredClone(channels);
  };
  await f.command('refreshSources');
  await f.command('setSource', { key: 'screen', value: 'display:2' });
  await f.command('refreshSources');
  assert.equal(f.engine.getState().sources.screen, 'display:2');
  channels.displays.pop();
  await f.command('checkConnection');
  assert.equal(f.engine.getState().sources.screen, 'display:2');
  await f.command('start');
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
  await f.command('setSource', { key: 'screen', value: 'display:1' });
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'recording');
  const before = reads;
  await f.command('refreshSources');
  assert.equal(reads, before);
});

test('Start waits for discovery and refuses a replacement display', async (t) => {
  const f = await setup(t);
  const waiting = deferred();
  f.recorder.channels = () => waiting.promise;
  const refresh = f.command('refreshSources');
  await flush();
  f.engine.command('start');
  await flush();
  waiting.resolve({
    displays: [{ id: 'display:new', name: 'New display' }],
    mics: [],
    systemAudio: [],
  });
  await refresh;
  await f.engine.whenIdle();
  assert.equal(f.engine.getState().phase, 'idle');
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
  assert.equal(f.engine.getState().sources.screen, 'display:1');
});

test('an empty permitted display list is a recorder failure, not ready setup', async (t) => {
  const f = createFixture();
  t.after(() => f.engine.dispose());
  f.recorder.channels = async () => ({
    displays: [],
    mics: [],
    systemAudio: [],
  });
  await f.command('signIn', { key: 'synthetic-key' });
  assert.equal(f.engine.getState().account.status, 'signed-in');
  assert.equal(f.engine.getState().recorder.status, 'failed');
  assert.match(f.engine.getState().recorder.message, /No displays/);
});

test('a delayed device list cannot restore devices after sign-out', async (t) => {
  const f = await setup(t);
  const waiting = deferred();
  f.recorder.channels = () => waiting.promise;
  const refresh = f.command('refreshSources');
  await flush();
  f.engine.command('signOut');
  await flush();
  const before = f.engine.getState().channels;
  waiting.resolve({
    displays: [{ id: 'foreign', name: 'Old account device' }],
    mics: [],
    systemAudio: [],
  });
  await refresh;
  assert.equal(f.engine.getState().account.status, 'signed-out');
  assert.deepEqual(f.engine.getState().channels, before);
});

// What happens to a recording after it is on this Mac never blocks the next one.
test('a failed earlier recording, even after a failed recovery, never blocks Start', async (t) => {
  const f = await setup(t);
  await f.command('start');
  await f.command('stop');
  const failedSession = f.engine.getState().sessionId;
  f.recorder.emit('recording-relay-failed', {
    sessionId: failedSession,
    permanent: true,
  });
  await flush();
  assert.equal(f.engine.getState().phase, 'processing-error');
  // A reported case: Recover was tried, it failed again, and Start must still work.
  const failedId = f.engine.getState().recordings[0].id;
  await f.command('retryRecording', { id: failedId });
  f.recorder.emit('recording-relay-failed', {
    sessionId: failedSession,
    permanent: true,
  });
  await flush();
  assert.equal(f.engine.getState().recordings[0].status, 'error');
  assert.equal(f.engine.getState().recordings[0].paused, false);

  await f.command('start');
  const state = f.engine.getState();
  assert.equal(state.phase, 'recording');
  assert.equal(state.problem, null);
  assert.equal(state.recordings.length, 2);
  const earlier = state.recordings.find((r) => r.id === failedId);
  assert.equal(earlier.status, 'error', 'it waits to be recovered, untouched');
});

test('Start is available while the last recording is processed, and that one carries on', async (t) => {
  const f = await setup(t);
  await f.command('start');
  await f.command('stop');
  const first = f.engine.getState().sessionId;
  const firstId = f.engine.getState().recordings[0].id;
  assert.equal(f.engine.getState().phase, 'saving');

  await f.command('start'); // straight away, without waiting for processing
  assert.equal(f.engine.getState().phase, 'recording');
  // Sending a finished file does not depend on the recorder, so nothing is set aside.
  let earlier = f.engine.getState().recordings.find((r) => r.id === firstId);
  assert.equal(earlier.paused, undefined);
  assert.equal(earlier.status, 'processing');

  f.recorder.finish(first); // the first is ready while the second is still recording
  await flush();
  earlier = f.engine.getState().recordings.find((r) => r.id === firstId);
  assert.equal(earlier.status, 'ready');
  assert.equal(
    f.engine.getState().phase,
    'recording',
    'the new recording is not disturbed',
  );

  await f.command('stop');
  f.recorder.finish();
  await flush();
  assert.equal(
    f.engine.getState().recordings.filter((r) => r.status === 'ready').length,
    2,
  );
});

test("the recorder's id is kept from Start, and a capture is not shown as processing", async (t) => {
  const f = await setup(t);
  await f.command('start');
  const record = f.engine.getState().recordings[0];
  assert.equal(record.recordingId, `job-${f.recorder.active}`);
  assert.deepEqual(f.engine.getState().pending, []);
  await f.command('stop');
  assert.equal(f.engine.getState().phase, 'saving');
  assert.equal(f.engine.getState().pending[0].status, 'processing');
});

test('after a restart a capture cut short is found by its id; one the recorder never had needs recovery', async (t) => {
  const cache = createRecordingCache();
  const base = { title: 'Recording', marks: [], createdAt: 1 };
  cache.save('a'.repeat(64), [
    // Record.md closed while this was being captured: the recorder has it, as needing recovery.
    {
      ...base,
      id: 'local-cut',
      sessionId: 'rec-cut',
      recordingId: 'job-cut',
      status: 'processing',
      jobStage: 'recording',
    },
    // Sent by Record.md itself before 2.3.13; the recorder never had it.
    {
      ...base,
      id: 'local-old',
      sessionId: 'rec-old',
      recordingId: 'old-file',
      status: 'processing',
      jobStage: 'uploading',
    },
  ]);
  const f = createFixture({ cache });
  t.after(() => f.engine.dispose());
  f.recorder.jobs = [{ recordingId: 'job-cut', stage: 'failed' }];
  await f.command('signIn', { key: 'synthetic-key' });
  await flush();
  const byId = Object.fromEntries(
    f.engine.getState().recordings.map((r) => [r.id, r]),
  );
  assert.equal(
    f.engine.getState().recordings.length,
    2,
    'nothing is duplicated',
  );
  assert.equal(byId['local-cut'].status, 'error');
  assert.equal(byId['local-old'].status, 'error');
  assert.deepEqual(
    f.engine.getState().pending.map((p) => p.status),
    ['failed', 'failed'],
  );
});

test('a recording already in VideoDB that Record.md does not know is left to the library', async (t) => {
  const f = createFixture();
  t.after(() => f.engine.dispose());
  f.recorder.jobs = [
    {
      recordingId: 'job-gone',
      stage: 'complete',
      result: { videoId: 'deleted-video' },
    },
  ];
  await f.command('signIn', { key: 'synthetic-key' });
  await flush();
  assert.equal(f.engine.getState().recordings.length, 0);
});

test('a single window can be chosen and recorded; a display choice clears it', async (t) => {
  const f = await setup(t);
  await f.command('refreshWindows');
  assert.equal(f.engine.getState().windows.supported, true);
  assert.equal(f.engine.getState().windows.list.length, 3);
  await f.command('chooseWindow', { id: 'window:not-open' });
  assert.equal(
    f.engine.getState().sources.window,
    '',
    'only an open window can be chosen',
  );
  await f.command('chooseWindow', { id: 'window:c' });
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'recording');
  const video = f.calls.find(([name]) => name === 'start')[1].channels[0];
  assert.deepEqual([video.channelId, video.type], ['window:c', 'video']);
  await f.command('stop');
  f.recorder.finish();
  await flush();
  await f.command('setSource', { key: 'screen', value: 'display:1' });
  assert.equal(f.engine.getState().sources.window, '');
});

test('a chosen window that has closed is never replaced by the display', async (t) => {
  const f = await setup(t);
  await f.command('refreshWindows');
  await f.command('chooseWindow', { id: 'window:a' });
  f.recorder.openWindows = f.recorder.openWindows.filter(
    (w) => w.id !== 'window:a',
  );
  await f.command('start');
  const state = f.engine.getState();
  assert.equal(state.phase, 'idle', 'nothing starts');
  assert.equal(state.sources.window, 'window:a');
  assert.match(state.problem.message, /window has closed/);
  await f.command('start');
  assert.equal(
    f.calls.some(([name]) => name === 'start'),
    false,
  );
});

test('a recorded window can be switched and hidden without stopping', async (t) => {
  const f = await setup(t);
  await f.command('refreshWindows');
  await f.command('chooseWindow', { id: 'window:a' });
  await f.command('start');
  await f.command('switchWindow', { id: 'window:c' });
  assert.equal(f.engine.getState().sources.window, 'window:c');
  await f.command('setWindowHidden', { value: true });
  assert.equal(f.engine.getState().windowHidden, true);
  await f.command('setWindowHidden', { value: false });
  assert.deepEqual(
    f.calls.filter(([name]) =>
      ['switchWindow', 'setWindowEnabled'].includes(name),
    ),
    [
      ['switchWindow', 'window:c'],
      ['setWindowEnabled', false],
      ['setWindowEnabled', true],
    ],
  );
  // A window that has gone cannot be switched to, and the recording carries on.
  f.recorder.openWindows = f.recorder.openWindows.filter(
    (w) => w.id !== 'window:b',
  );
  await f.command('switchWindow', { id: 'window:b' });
  assert.equal(f.engine.getState().sources.window, 'window:c');
  assert.equal(f.engine.getState().phase, 'recording');
  assert.match(f.engine.getState().problem.message, /not open any more/);
  // Recording a display has no window to switch or hide.
  await f.command('stop');
  f.recorder.finish();
  await flush();
  await f.command('chooseWindow', { id: '' });
  await f.command('start');
  await f.command('setWindowHidden', { value: true });
  assert.equal(f.engine.getState().windowHidden, false);
});

test('the camera picture can be turned on and off at any time', async (t) => {
  const f = await setup(t);
  await f.command('setCamera', { value: true });
  assert.equal(f.engine.getState().sources.camera, true);
  await f.command('start');
  assert.equal(f.engine.getState().sources.camera, true, 'kept by a start');
  assert.ok(
    !f.calls.some(
      ([name, arg]) => name === 'start' && /camera/.test(JSON.stringify(arg)),
    ),
    'the camera is not a recorder source',
  );
  await f.command('setCamera', { value: false });
  assert.equal(f.engine.getState().sources.camera, false, 'while recording');
  await f.command('setCamera', { value: 'yes' });
  assert.equal(f.engine.getState().sources.camera, false, 'only on or off');
});

test('a mute waits for a pause or resume that is on its way', async (t) => {
  const f = await setup(t);
  await f.command('start');
  await f.command('setMuted', { key: 'mic', value: true });
  // The whole pause leaves the muted microphone alone: it is paused already.
  await f.command('pause');
  assert.deepEqual(f.calls.at(-1), ['pause', ['screen']]);
  // Resume and unmute pressed together: the unmute is not lost into a wrong state.
  const resumed = f.command('resume');
  const unmuted = f.command('setMuted', { key: 'mic', value: false });
  await Promise.all([resumed, unmuted]);
  const { muted, phase } = f.engine.getState();
  assert.equal(phase, 'recording');
  const resumedTracks = f.calls
    .filter(([name]) => name === 'resume')
    .flatMap(([, tracks]) => tracks);
  assert.equal(
    resumedTracks.includes('mic'),
    !muted.mic,
    'what is shown matches what the recorder was told',
  );
});

test('one sound source can be muted while the recording carries on', async (t) => {
  const f = await setup(t);
  await f.command('setSource', { key: 'systemAudio', value: true });
  await f.command('start');
  await f.command('setMuted', { key: 'mic', value: true });
  assert.deepEqual(f.engine.getState().muted, {
    mic: true,
    systemAudio: false,
  });
  assert.equal(f.engine.getState().phase, 'recording');
  assert.deepEqual(f.calls.at(-1), ['pause', ['mic']]);
  // A whole pause, then resume: the muted microphone stays silent.
  await f.command('pause');
  await f.command('resume');
  assert.deepEqual(f.calls.at(-1), ['resume', ['screen', 'system_audio']]);
  await f.command('setMuted', { key: 'mic', value: false });
  assert.deepEqual(f.calls.at(-1), ['resume', ['mic']]);
  // A source that is not being recorded cannot be muted, and a new recording starts unmuted.
  await f.command('stop');
  f.recorder.finish();
  await flush();
  await f.command('setSource', { key: 'systemAudio', value: false });
  await f.command('setMuted', { key: 'mic', value: true });
  assert.equal(f.engine.getState().muted.mic, false, 'nothing is recording');
  await f.command('start');
  await f.command('setMuted', { key: 'systemAudio', value: true });
  assert.deepEqual(f.engine.getState().muted, {
    mic: false,
    systemAudio: false,
  });
});

test('progress reaches the recording, then the stage after the file is sent', async (t) => {
  const f = await setup(t);
  await f.command('start');
  await f.command('stop');
  const sessionId = f.engine.getState().sessionId;
  f.recorder.emit('recording-progress', {
    sessionId,
    recordingId: `job-${sessionId}`,
    progress: 0.43,
  });
  await flush();
  let record = f.engine.getState().recordings[0];
  assert.equal(record.jobStage, 'sending');
  assert.equal(record.progress, 0.43);
  assert.equal(f.engine.getState().pending[0].progress, 0.43);
  f.recorder.emit('recording-progress', {
    sessionId,
    recordingId: `job-${sessionId}`,
    progress: 1,
  });
  await flush();
  record = f.engine.getState().recordings[0];
  assert.equal(record.jobStage, 'registering');
});

test('a send the connection lets down waits for a better one and is tried again by itself', async (t) => {
  const f = await setup(t, { retryDelay: () => 5 });
  // The next try is timed by fake timers: on a busy machine a real 5 ms timer could fire before
  // the wait is looked at.
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  await f.command('start');
  await f.command('stop');
  const sessionId = f.engine.getState().sessionId;
  f.recorder.emit('recording-relay-failed', { sessionId, permanent: false });
  await flush();
  // Nothing to press and nothing blocked: the tray is ready for the next recording.
  assert.equal(f.engine.getState().phase, 'idle');
  assert.equal(f.engine.getState().problem, null);
  assert.equal(f.engine.getState().pending[0].status, 'connection');
  assert.equal(
    f.engine.getState().recordings[0].jobStage,
    'waiting-connection',
  );
  assert.equal(f.calls.some(([name]) => name === 'relay'), false, 'not before its time');
  t.mock.timers.tick(5);
  await flush();
  await f.engine.whenIdle();
  assert(
    f.calls.some(([name, id]) => name === 'relay' && id === `job-${sessionId}`),
    'tried again without being asked',
  );
  f.recorder.finish(sessionId);
  await flush();
  assert.equal(f.engine.getState().recordings[0].status, 'ready');
});

// Time passes on fake timers, and what it set off settles.
async function passes(t, ms) {
  t.mock.timers.tick(ms);
  for (let i = 0; i < 5; i++) await flush();
}

test('the progress and the wait for a better connection survive the background poll', async (t) => {
  const f = await setup(t);
  // The poll every 3 s, on fake timers: a real wait of 3.3 s is slow and, on a busy machine, close.
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  // Counted, so the test fails if the poll never looks: then nothing could be overwritten.
  let looked = 0;
  f.recorder.recover = async () => (looked++, f.recorder.jobs);
  await f.command('start');
  await f.command('stop');
  const sessionId = f.engine.getState().sessionId;
  // The recorder lists it as plain processing, with a length only the poll brings in.
  f.recorder.jobs = f.recorder.jobs.map((j) =>
    j.sessionId === sessionId ? { ...j, metadata: { duration_seconds: 41 } } : j,
  );
  f.recorder.emit('recording-progress', {
    sessionId,
    recordingId: `job-${sessionId}`,
    progress: 0.43,
  });
  await flush();
  const shown = [];
  const off = f.engine.onState((s) => shown.push(s.recordings[0].jobStage));
  t.after(off);
  // The engine re-reads the recorder's list every 3 s while a recording is unfinished.
  let before = looked;
  await passes(t, 3300);
  await f.engine.whenIdle();
  assert.ok(looked > before, 'the poll looked');
  assert.equal(f.engine.getState().recordings[0].duration, 41, 'the poll read this recording');
  assert.equal(f.engine.getState().recordings[0].jobStage, 'sending');
  assert.equal(f.engine.getState().recordings[0].progress, 0.43);
  assert.equal(shown.includes('processing'), false, 'never flipped back');

  f.recorder.emit('recording-relay-failed', { sessionId, permanent: false });
  await flush();
  before = looked;
  await passes(t, 3300);
  await f.engine.whenIdle();
  assert.ok(looked > before, 'the poll looked again');
  assert.equal(
    f.engine.getState().recordings[0].jobStage,
    'waiting-connection',
  );
});

test('a Record.md reopened while the recorder delivers shows the progress at once', async (t) => {
  const f = await setup(t);
  // The poll every 3 s, on fake timers: a real wait of 3.3 s is slow and, on a busy machine, close.
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  await f.command('start');
  await f.command('stop');
  const sessionId = f.engine.getState().sessionId;
  f.recorder.jobs = f.recorder.jobs.map((j) =>
    j.sessionId === sessionId ? { ...j, progress: 0.61 } : j,
  );
  await passes(t, 3300); // the background poll
  await f.engine.whenIdle();
  const record = f.engine.getState().recordings[0];
  assert.equal(record.jobStage, 'sending');
  assert.equal(record.progress, 0.61);
});

test('quitting during delivery is not a failure, and the recorder’s progress wins on reopen', async (t) => {
  const cache = createRecordingCache();
  const f = await setup(t, { cache });
  // The poll every 3 s, on fake timers: a real wait of 3.3 s is slow and, on a busy machine, close.
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  await f.command('start');
  await f.command('stop');
  const sessionId = f.engine.getState().sessionId;
  await f.engine.shutdown();
  await flush();
  const record = f.engine.getState().recordings[0];
  assert.notEqual(record.jobStage, 'waiting-connection');
  assert.notEqual(record.status, 'error');

  // The old engine no longer polls after shutdown. Reopen its library with the same jobs.
  const reopened = createFixture({ cache, retryDelay: () => 60 * 60 * 1000 });
  t.after(() => reopened.engine.dispose());
  reopened.recorder.jobs = f.recorder.jobs;
  await reopened.command('signIn', { key: 'synthetic-key' });
  assert.equal(reopened.engine.getState().recordings[0].id, record.id);
  // A stage saved earlier gives way to the recorder's progress at the next look.
  reopened.recorder.emit('recording-relay-failed', { sessionId, permanent: false });
  await flush();
  assert.equal(reopened.engine.getState().recordings[0].jobStage, 'waiting-connection');
  reopened.recorder.jobs = reopened.recorder.jobs.map((j) =>
    j.sessionId === sessionId ? { ...j, progress: 0.3 } : j,
  );
  await passes(t, 3300);
  await reopened.engine.whenIdle();
  assert.equal(reopened.engine.getState().recordings[0].jobStage, 'sending');
  assert.equal(reopened.engine.getState().recordings[0].progress, 0.3);
});

test('while the recorder retries a delivery itself, Record.md only shows it waiting', async (t) => {
  const f = await setup(t, { retryDelay: () => 5 });
  // The poll every 3 s, on fake timers: a real wait of 3.3 s is slow and, on a busy machine, close.
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  // Counted, so the test fails if the poll never looks: then nothing could send it again.
  let looked = 0;
  f.recorder.recover = async () => (looked++, f.recorder.jobs);
  await f.command('start');
  await f.command('stop');
  const sessionId = f.engine.getState().sessionId;
  // The recorder lists it as plain processing, with a length only the poll brings in.
  f.recorder.jobs = f.recorder.jobs.map((j) =>
    j.sessionId === sessionId ? { ...j, metadata: { duration_seconds: 41 } } : j,
  );
  f.recorder.emit('recording-relay-failed', { sessionId, permanent: false, retrying: true });
  await flush();
  assert.equal(f.engine.getState().recordings[0].jobStage, 'waiting-connection');
  // Past both Record.md's own next try (5 ms here) and the background poll.
  const before = looked;
  await passes(t, 3300);
  await f.engine.whenIdle();
  assert.ok(looked > before, 'the poll looked');
  assert.equal(f.engine.getState().recordings[0].duration, 41, 'the poll read this recording');
  assert.equal(
    f.engine.getState().recordings[0].jobStage,
    'waiting-connection',
    'still shown waiting after the poll',
  );
  assert.equal(
    f.calls.some(([name]) => name === 'relay'),
    false,
    'the recorder is already trying again',
  );
});

test('a failed recorder job that captured nothing is not shown as a recording, and one shown before goes', async (t) => {
  const cache = createRecordingCache();
  cache.save('a'.repeat(64), [
    {
      id: 'local-earlier',
      title: 'Untitled recording',
      sessionId: 'recovered-job-refused-before',
      recordingId: 'job-refused-before',
      status: 'error',
      jobStage: 'failed',
      createdAt: 1,
    },
  ]);
  const f = createFixture({ cache });
  t.after(() => f.engine.dispose());
  f.recorder.jobs = [
    { recordingId: 'job-refused', stage: 'failed' },
    { recordingId: 'job-refused-before', stage: 'failed', metadata: { duration_seconds: 0 } },
    { recordingId: 'job-cut-short', stage: 'failed', metadata: { duration_seconds: 12 } },
  ];
  await f.command('signIn', { key: 'synthetic-key' });
  await flush();
  const recordings = f.engine.getState().recordings;
  assert.deepEqual(
    recordings.map((r) => r.recordingId),
    ['job-cut-short'],
    'only the job that captured something is recovered',
  );
  assert.equal(recordings[0].status, 'error');
});

test('a manual display choice outranks the remembered display', async (t) => {
  const f = createFixture();
  t.after(() => f.engine.dispose());
  const channels = await f.recorder.channels();
  channels.displays.push({ id: 'display:2', name: 'Studio Display' });
  f.recorder.channels = async () => structuredClone(channels);
  await f.command('configure', {
    sources: {},
    lastDisplay: { id: 'display:2', name: 'Studio Display' },
  });
  await f.command('signIn', { key: 'synthetic-key' });
  assert.equal(f.engine.getState().sources.screen, 'display:2');
  // A choice made by hand stands until the next restart.
  await f.command('setSource', { key: 'screen', value: 'display:1' });
  await f.command('refreshSources');
  assert.equal(f.engine.getState().sources.screen, 'display:1');
  channels.displays.pop();
  await f.command('configure', {
    sources: {},
    lastDisplay: { id: 'display:2', name: 'Studio Display' },
  });
  await f.command('refreshSources');
  assert.equal(f.engine.getState().sources.screen, 'display:1');
  assert.equal(f.engine.command('configure', { sources: {}, lastDisplay: { id: 2 } }), false);
});

test('a remembered display needs both its name and id', () => {
  const { pickDisplay } = require('../engine/videodb/source-discovery');
  const displays = [
    { id: 'display:0', name: 'Studio Display' },
    { id: 'display:1', name: 'Built-in display' },
  ];
  assert.equal(pickDisplay(displays, '', { id: 'display:1', name: 'Studio Display' }), '');
  assert.equal(pickDisplay(displays, 'display:1', { id: '', name: '' }), 'display:1');
  assert.equal(pickDisplay(displays, 'gone', null), '');
  const twins = [
    { id: 'display:0', name: 'Monitor' },
    { id: 'display:1', name: 'Monitor' },
  ];
  assert.equal(pickDisplay(twins, '', { id: 'display:1', name: 'Monitor' }), 'display:1');
  assert.equal(pickDisplay([], '', { id: 'display:1', name: 'Monitor' }), '');
});

test('a recorder held by another VideoDB app is named, and Record.md is ready by itself once it lets go', async (t) => {
  const f = createFixture({ busyRetryMs: 20 });
  t.after(() => f.engine.dispose());
  const channels = await f.recorder.channels();
  let held = true;
  f.recorder.channels = async () => {
    if (held)
      throw Object.assign(new Error('Another VideoDB recorder is already running for this user'), { code: 'INSTANCE_ALREADY_RUNNING' });
    return structuredClone(channels);
  };
  await f.command('signIn', { key: 'synthetic-key' });
  const busy = f.engine.getState().recorder;
  assert.equal(busy.status, 'failed');
  assert.equal(busy.busy, true);
  assert.equal(busy.message, "Another recording app is running. Quit it to record.");
  assert.doesNotMatch(busy.message, /connection/);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(f.engine.getState().recorder.status, 'failed', 'still held: still waiting');
  held = false;
  for (let i = 0; i < 20 && f.engine.getState().recorder.status !== 'ready'; i++)
    await new Promise((r) => setTimeout(r, 20));
  assert.equal(f.engine.getState().recorder.status, 'ready');
  assert.equal(f.engine.getState().recorder.busy, undefined);
});

test('a warning about a held recorder goes once the recorder is free', async (t) => {
  const f = createFixture({ busyRetryMs: 20 });
  t.after(() => f.engine.dispose());
  const channels = await f.recorder.channels();
  let held = true;
  const busyError = () => Object.assign(new Error('already running'), { code: 'INSTANCE_ALREADY_RUNNING' });
  f.recorder.channels = async () => { if (held) throw busyError(); return structuredClone(channels); };
  await f.command('signIn', { key: 'synthetic-key' });
  f.recorder.recover = async () => { if (held) throw busyError(); return []; };
  await f.command('refresh');
  f.engine.notice?.('');
  // Whatever asked the recorder last shows the held-recorder warning, not a connection problem.
  const { safeError } = require('../engine/videodb/errors');
  assert.equal(safeError(busyError()).code, 'recorder-busy');
  held = false;
  for (let i = 0; i < 20 && f.engine.getState().recorder.status !== 'ready'; i++)
    await new Promise((r) => setTimeout(r, 20));
  assert.equal(f.engine.getState().recorder.status, 'ready');
  assert.notEqual(f.engine.getState().problem?.kind, 'recorder-busy');
});

test('a recovery that fails once a held recorder is free is shown, not left unhandled', async (t) => {
  const f = createFixture({ busyRetryMs: 20 });
  t.after(() => f.engine.dispose());
  const unhandled = [];
  const heard = (error) => unhandled.push(error);
  process.on('unhandledRejection', heard);
  t.after(() => process.off('unhandledRejection', heard));
  const channels = await f.recorder.channels();
  let held = true;
  f.recorder.channels = async () => {
    if (held) throw Object.assign(new Error('already running'), { code: 'INSTANCE_ALREADY_RUNNING' });
    return structuredClone(channels);
  };
  await f.command('signIn', { key: 'synthetic-key' });
  assert.equal(f.engine.getState().recorder.busy, true);
  f.recorder.recover = async () => {
    throw Object.assign(new Error('offline'), { code: 'network' });
  };
  held = false;
  for (let i = 0; i < 20 && f.engine.getState().recorder.status !== 'ready'; i++)
    await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(f.engine.getState().recorder.status, 'ready');
  assert.deepEqual(unhandled, []);
  assert.ok(f.engine.getState().problem, 'the failure is shown');
});

async function delayedWindow(t) {
  const f = await setup(t);
  await f.command('refreshWindows');
  await f.command('chooseWindow', { id: 'window:a' });
  const lookup = deferred();
  let checks = 0;
  f.recorder.windows = () => {
    checks++;
    return lookup.promise;
  };
  f.engine.command('start');
  assert.equal(checks, 1);
  return {
    ...f,
    checks: () => checks,
    resolve: () => lookup.resolve({ supported: true, windows: f.recorder.openWindows }),
  };
}

for (const action of ['stop', 'shutdown', 'suspend']) {
  test(`${action} cancels an outstanding window check`, async (t) => {
    const f = await delayedWindow(t);
    if (action === 'shutdown' || action === 'suspend')
      await f.engine.shutdown({ suspend: action === 'suspend' });
    else f.engine.command(action);
    f.resolve();
    await f.engine.whenIdle();
    assert.equal(f.calls.some(([name]) => name === 'start'), false);
    await f.command('start');
    assert.equal(f.calls.some(([name]) => name === 'start'), action !== 'shutdown');
  });
}

test('two starts share one window check and start only once', async (t) => {
  const f = await delayedWindow(t);
  f.engine.command('start');
  assert.equal(f.checks(), 1);
  f.resolve();
  await f.engine.whenIdle();
  assert.equal(f.calls.filter(([name]) => name === 'start').length, 1);
});

test('a cancelled lookup cannot release a newer reservation', async (t) => {
  const f = await delayedWindow(t);
  f.engine.command('stop');
  const next = deferred();
  let checks = 0;
  f.recorder.windows = () => {
    checks++;
    return next.promise;
  };
  f.engine.command('start');
  f.resolve();
  await flush();
  f.engine.command('start');
  assert.equal(checks, 1);
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
  next.resolve({ supported: true, windows: f.recorder.openWindows });
  await f.engine.whenIdle();
  assert.equal(f.calls.filter(([name]) => name === 'start').length, 1);
});

for (const outcome of ['cancelled', 'refused']) {
  test(`a ${outcome} start returns to idle even if removing the placeholder fails on disk`, async (t) => {
    const cache = createRecordingCache();
    const f = await setup(t, { cache });
    const reply = deferred();
    f.recorder.start = () => reply.promise;
    f.engine.command('start');
    await flush();
    assert.equal(f.engine.getState().recordings.length, 1);
    cache.save = () => { throw new Error('disk full'); };
    if (outcome === 'cancelled') {
      f.engine.command('stop');
      reply.resolve({ cancelled: true });
    } else {
      reply.reject(Object.assign(new Error(), { refused: true }));
    }
    await f.engine.whenIdle();
    const state = f.engine.getState();
    assert.equal(state.phase, 'idle');
    assert.equal(state.sessionId, null);
    assert.equal(state.recordings.length, 0);
    assert.equal(state.recent.length, 0);
    assert.equal(state.pending.length, 0);
    assert.match(state.notice, /disk space/);
    assert.notEqual(state.problem?.kind, 'capture-unknown');
    assert.equal(f.calls.some(([name]) => name === 'stop'), false);
  });
}

test('sign-out invalidates discovery before recorder teardown finishes', async (t) => {
  const f = await delayedWindow(t);
  const teardown = deferred();
  f.recorder.shutdown = () => teardown.promise;
  f.engine.command('signOut');
  f.resolve();
  await flush();
  assert.equal(f.engine.getState().account.status, 'signed-in');
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
  teardown.resolve();
  await f.engine.whenIdle();
  assert.equal(f.engine.getState().account.status, 'signed-out');
});

test('Stop during native start waits for acknowledgement and stops exactly once', async (t) => {
  const f = await setup(t);
  const ack = deferred();
  const start = f.recorder.start.bind(f.recorder);
  f.recorder.start = async (args) => {
    const result = await start(args);
    await ack.promise;
    return result;
  };
  f.engine.command('start');
  await flush();
  assert.deepEqual(f.calls.map(([name]) => name), ['start']);
  f.engine.command('stop');
  await flush();
  assert.deepEqual(f.calls.map(([name]) => name), ['start']);
  ack.resolve();
  await f.engine.whenIdle();
  assert.deepEqual(f.calls.filter(([name]) => name === 'stop'), [['stop']]);
  assert.equal(f.engine.getState().phase, 'saving');
});

test('refreshing a closed window blocks repeated starts until explicit reselection', async (t) => {
  const f = await setup(t);
  await f.command('refreshWindows');
  await f.command('chooseWindow', { id: 'window:a' });
  const original = f.recorder.openWindows;
  f.recorder.openWindows = original.filter((w) => w.id !== 'window:a');
  await f.command('refreshWindows');
  await f.command('refreshSources');
  await f.command('start');
  // A reused window id does not count as a new choice.
  f.recorder.openWindows = original;
  await f.command('refreshWindows');
  await f.command('start');
  assert.deepEqual(f.engine.getState().problem, {
    kind: 'source', message: 'That window has closed. Choose what to record.',
  });
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
  await f.command('chooseWindow', { id: 'window:c' });
  await f.command('start');
  assert.equal(f.calls.find(([name]) => name === 'start')[1].channels[0].channelId, 'window:c');
});

for (const replacement of ['display:2', 'display:1']) {
  test(`Start detects display removal before refresh, including replacement on ${replacement}`, async (t) => {
    const f = await setup(t);
    await f.command('setSource', { key: 'screen', value: 'display:1' });
    const channels = await f.recorder.channels();
    f.recorder.channels = async () => ({
      ...channels, displays: [{ id: replacement, name: 'External display' }],
    });
    await f.command('start');
    await f.command('refreshSources');
    await f.command('start');
    assert.equal(f.engine.getState().problem.kind, 'source');
    assert.equal(f.calls.some(([name]) => name === 'start'), false);
    await f.command('setSource', { key: 'screen', value: replacement });
    assert.equal(f.engine.getState().problem, null);
    await f.command('start');
    assert.equal(f.calls.find(([name]) => name === 'start')[1].channels[0].channelId, replacement);
  });
}

test('a missing remembered display needs a new choice even at launch', async (t) => {
  const f = createFixture();
  t.after(() => f.engine.dispose());
  await f.command('configure', {
    sources: {}, lastDisplay: { id: 'display:2', name: 'External display' },
  });
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('start');
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
  await f.command('setSource', { key: 'screen', value: 'display:1' });
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'recording');
});

test('a display removal cancels an in-flight device check and requests a fresh list', async (t) => {
  const f = await setup(t);
  const original = await f.recorder.channels();
  const stale = deferred();
  f.recorder.channels = () => stale.promise;
  f.engine.command('start');
  await flush();
  f.recorder.channels = async () => ({
    ...original, displays: [{ id: 'display:2', name: 'External display' }],
  });
  const change = f.engine.displaysChanged(true);
  stale.resolve(original);
  await change;
  await f.engine.whenIdle();
  assert.equal(f.engine.getState().channels.displays[0].id, 'display:2');
  assert.equal(f.engine.getState().problem.kind, 'source');
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
});

test('a native missing target refusal requires a new choice even if discovery still lists it', async (t) => {
  const f = await setup(t);
  await f.command('refreshWindows');
  await f.command('chooseWindow', { id: 'window:a' });
  const start = f.recorder.start;
  f.recorder.start = async () => {
    throw Object.assign(new Error(), { refused: true, targetMissing: true });
  };
  await f.command('start');
  f.recorder.start = start;
  await f.command('refreshWindows');
  await f.command('start');
  assert.equal(f.engine.getState().problem.kind, 'source');
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
  await f.command('setSource', { key: 'screen', value: 'display:1' });
  await f.command('start');
  assert.equal(f.calls.find(([name]) => name === 'start')[1].channels[0].channelId, 'display:1');
});

async function withDisplays(t, names) {
  const f = createFixture();
  t.after(() => f.engine.dispose());
  const channels = await f.recorder.channels();
  const show = (names) => {
    channels.displays = names.map((name, i) => ({ id: `display:${i + 1}`, name }));
  };
  show(names);
  f.recorder.channels = async () => structuredClone(channels);
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('setSource', { key: 'screen', value: 'display:1' });
  return { ...f, show };
}

test('a same-name monitor renumbered to the removed display id needs reselection', async (t) => {
  const f = await withDisplays(t, ['Monitor', 'Monitor']);
  // The second monitor takes the first monitor's id.
  f.show(['Monitor']);
  await f.engine.displaysChanged(true);
  await f.command('start');
  f.show(['Monitor', 'Monitor']); // a stale list cannot undo the block
  await f.command('refreshSources');
  f.show(['Monitor']);
  await f.command('refreshSources');
  await f.command('start');
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
  assert.equal(f.engine.getState().problem.kind, 'source');
  await f.command('setSource', { key: 'screen', value: 'display:1' });
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'recording');
});

test('an ambiguous display change found at Start blocks even without a removal event', async (t) => {
  const f = await withDisplays(t, ['Monitor', 'Monitor']);
  f.show(['Monitor']);
  await f.command('start');
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
});

test('a known removal with unchanged ids and names cannot prove display continuity', async (t) => {
  const f = await withDisplays(t, ['Monitor']);
  await f.engine.displaysChanged(true);
  await f.command('start');
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
});

test('removing a distinct display keeps the unique selected display available', async (t) => {
  const f = await withDisplays(t, ['Built-in', 'External']);
  f.show(['Built-in']);
  await f.engine.displaysChanged(true);
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'recording');
});

test('ambiguous display removal leaves a chosen window alone', async (t) => {
  const f = await withDisplays(t, ['Monitor', 'Monitor']);
  await f.command('refreshWindows');
  await f.command('chooseWindow', { id: 'window:a' });
  f.show(['Monitor']);
  await f.engine.displaysChanged(true);
  await f.command('start');
  assert.equal(f.calls.find(([name]) => name === 'start')[1].channels[0].channelId, 'window:a');
});

test('the bar keeps the no-displays instruction until reconnect and then requires a choice', async (t) => {
  const { recorderBar } = await import('../ui/bar/bar.js');
  const f = await withDisplays(t, ['Monitor']);
  f.show([]);
  await f.engine.displaysChanged(true);
  for (let attempt = 0; attempt < 3; attempt++) {
    const state = f.engine.getState();
    assert.match(state.recorder.message, /No displays are available/);
    assert.equal(state.problem.message, state.recorder.message);
    assert.ok(recorderBar(state).includes(state.recorder.message));
    await f.command('start');
  }
  f.show(['Monitor']);
  await f.engine.displaysChanged(false);
  await f.command('start');
  assert.match(recorderBar(f.engine.getState()), /A selected recording source is unavailable/);
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
  await f.command('setSource', { key: 'screen', value: 'display:1' });
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'recording');
});

test('a list requested before removal cannot erase the evidence of duplicate names', async (t) => {
  const f = await withDisplays(t, ['Monitor', 'Monitor']);
  const old = deferred();
  const channels = f.recorder.channels;
  f.recorder.channels = () => old.promise;
  f.engine.command('refreshSources');
  await flush();
  f.show(['Monitor']);
  f.recorder.channels = channels;
  const changed = f.engine.displaysChanged(true);
  old.resolve(await channels());
  await changed;
  await f.command('start');
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
});

test('adding another display with the same name requires a new choice', async (t) => {
  const f = await withDisplays(t, ['Monitor']);
  f.show(['Monitor', 'Monitor']);
  await f.engine.displaysChanged(false);
  await f.command('start');
  assert.equal(f.calls.some(([name]) => name === 'start'), false);
  await f.command('setSource', { key: 'screen', value: 'display:2' });
  await f.command('start');
  assert.equal(f.calls.find(([name]) => name === 'start')[1].channels[0].channelId, 'display:2');
});

test('the legacy continueLater branch and field are gone while manual retry for paused recordings works', async (t) => {
  assert.equal(persisted('continueLater'), false);
  const directJobs = createJobs(
    { get: () => ({ phase: 'idle', recordings: [] }), scope: () => 's', find: () => null },
    { service: {}, recorder: {} },
  );
  t.after(() => directJobs.dispose());
  assert.equal('continueSetAside' in directJobs, false);

  const cache = createRecordingCache();
  const f = await setup(t, { cache });
  await f.command('start');
  await f.command('stop');
  const firstSession = f.engine.getState().sessionId;
  const firstId = f.engine.getState().recordings[0].id;
  f.recorder.emit('recording-relay-failed', {
    sessionId: firstSession,
    permanent: true,
  });
  await flush();
  await f.command('newRecording');
  assert.equal(f.engine.getState().recordings[0].paused, true);

  // Another recording completing never auto-retries the paused recording.
  await f.command('start');
  await f.command('stop');
  const secondSession = f.engine.getState().sessionId;
  f.recorder.finish(secondSession);
  await flush();
  const pausedBefore = f.engine.getState().recordings.find((r) => r.id === firstId);
  assert.equal(pausedBefore.paused, true);
  assert.equal(pausedBefore.status, 'error');
  assert.equal(f.calls.some(([name]) => name === 'relay'), false);

  // Manual retry still sends and completes the paused recording.
  await f.command('retryRecording', { id: firstId });
  assert.equal(f.calls.filter(([name]) => name === 'relay').length, 1);
  f.recorder.finish(firstSession);
  await flush();
  const recovered = f.engine.getState().recordings.find((r) => r.id === firstId);
  assert.equal(recovered.paused, false);
  assert.equal(recovered.status, 'ready');
});

for (const recordingId of ['rec', null]) {
  test(`a silent restored take ${recordingId ? 'with' : 'without'} a recording id expires across sign-in and can be retried`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
    const cache = createRecordingCache();
    cache.save('a'.repeat(64), [{
      id: 'take', sessionId: 'take-session', captureSessionId: 'live', recordingId,
      title: 'Practice', status: 'processing', jobStage: 'waiting-connection',
    }]);
    const f = await setup(t, { cache });
    const take = () => f.engine.getState().recordings[0];
    const day = 24 * 60 * 60 * 1000;
    await passes(t, day / 2);
    await f.command('signOut');
    await f.command('signIn', { key: 'synthetic-key' });
    await passes(t, day / 2 - 1);
    assert.equal(take().jobStage, 'waiting-connection');
    await passes(t, 1);
    assert.equal(take().status, 'error');
    assert.equal(take().jobStage, 'failed');
    f.recorder.emit('recording-token-error', { sessionId: 'take-session', retrying: true });
    await passes(t, 1);
    assert.equal(take().status, 'error', 'a late retry notice cannot start an unbounded wait');
    await f.command('retryRecording', { id: 'take' });
    assert.equal(take().status, 'processing');
    if (recordingId) assert.ok(f.calls.some(([name, id]) => name === 'relay' && id === recordingId));
    f.recorder.finish('take-session');
    await passes(t, 1);
    assert.equal(take().status, 'ready');
    await passes(t, day);
    assert.equal(take().status, 'ready', 'a stale deadline cannot undo completion');
  });
}

const liveDay = 24 * 60 * 60 * 1000;
const liveGrace = 10 * 60 * 1000;

async function liveWait(t, { restart = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const cache = createRecordingCache();
  const record = {
    id: 'take', sessionId: 'take-session', captureSessionId: 'live',
    title: 'Practice', status: 'processing', jobStage: 'waiting-connection',
  };
  cache.save('a'.repeat(64), [record]);
  const deadline = Date.now() + liveDay;
  let f = await setup(t, { cache });
  // Move only the wall clock. The scheduled timeout has not counted the time asleep.
  const now = Date.now;
  let offset = 0;
  t.mock.method(Date, 'now', () => now() + offset);
  if (restart) {
    f.engine.dispose();
    offset = 2 * liveDay;
    f = await setup(t, { cache });
  }
  return {
    ...f, cache, record, deadline,
    take: () => f.engine.getState().recordings[0],
    wake(ms) {
      offset += ms;
      f.engine.recheckLiveWaits();
    },
  };
}

async function expiresIn(t, f, ms) {
  await passes(t, ms - 1);
  assert.equal(f.take().jobStage, 'waiting-connection');
  assert.equal(f.take().liveWaitUntil, f.deadline);
  await passes(t, 1);
  assert.equal(f.take().status, 'error');
  assert.equal(f.take().jobStage, 'failed');
}

test('a two-day clock jump between launches leaves time for a live completion', async (t) => {
  const f = await liveWait(t, { restart: true });
  await passes(t, liveGrace - 1);
  assert.equal(f.take().status, 'processing');
  assert.equal(f.take().liveWaitUntil, f.deadline);
  f.recorder.finish('take-session');
  await passes(t, 1);
  assert.equal(f.take().status, 'ready');
});

test('a silent live take expires ten minutes after a two-day clock jump between launches', async (t) => {
  const f = await liveWait(t, { restart: true });
  await expiresIn(t, f, liveGrace);
  await f.command('retryRecording', { id: 'take' });
  assert.equal(f.take().liveWaitUntil, Date.now() + liveDay);
});

test('waking past the live deadline gives the recorder ten minutes to report', async (t) => {
  const f = await liveWait(t);
  f.wake(liveDay + 1);
  await expiresIn(t, f, liveGrace);
});

test('a live timer less than a minute late still expires without grace', async (t) => {
  const f = await liveWait(t);
  await passes(t, liveDay + 60 * 1000 - 1);
  assert.equal(f.take().status, 'error');
});

test('a live timer a minute late before resume starts just one grace', async (t) => {
  const f = await liveWait(t);
  await passes(t, liveDay + 60 * 1000);
  assert.equal(f.take().status, 'processing');
  await passes(t, 1000);
  f.wake(0);
  await expiresIn(t, f, liveGrace - 1000);
});

for (const first of ['resume', 'timer']) {
  test(`grace ending during sleep expires with ${first} first`, async (t) => {
    const f = await liveWait(t);
    f.wake(liveDay + 1);
    assert.equal(f.take().status, 'processing');
    if (first === 'resume') f.wake(liveGrace * 2);
    else await passes(t, liveGrace * 2);
    assert.equal(f.take().status, 'error');
    f.wake(0);
    assert.equal(f.take().status, 'error');
  });
}

test('waking before the live deadline counts sleep towards the original wait', async (t) => {
  const f = await liveWait(t);
  f.wake(liveDay - 5000);
  await expiresIn(t, f, 5000);
});

test('two wakes and signing back in with a pending retry cannot extend the live grace', async (t) => {
  const f = await liveWait(t, { restart: true });
  // A recorder restart clears the live timer. A connection failure can now queue
  // a retry before signing back in restores the live wait.
  await f.engine.shutdown({ suspend: true });
  f.recorder.emit('recording-token-error', { sessionId: 'take-session' });
  await flush();
  await f.command('signIn', { key: 'synthetic-key' });
  await passes(t, 1000);
  f.wake(1000);
  await f.command('signOut');
  assert.equal(f.engine.getState().account.status, 'signed-out');
  await f.command('signIn', { key: 'synthetic-key' });
  f.wake(1000);
  await expiresIn(t, f, liveGrace - 3000);
});

test('a live deadline reached while awake expires exactly on time', async (t) => {
  const f = await liveWait(t);
  await expiresIn(t, f, liveDay);
});

test('switching accounts during grace gives a same-id take its own grace', async (t) => {
  const f = await liveWait(t, { restart: true });
  assert.equal(f.take().status, 'processing');
  await passes(t, 1000);
  const scopeId = 'b'.repeat(64);
  f.cache.save(scopeId, [{ ...f.record, sessionId: 'other', liveWaitUntil: f.deadline }]);
  f.service.signIn = async () => ({ scopeId });
  await f.command('signIn', { key: 'synthetic-key' });
  assert.equal(f.take().sessionId, 'other');
  await expiresIn(t, f, liveGrace);
});

test('waking keeps live progress and still counts sleep towards expiry', async (t) => {
  const f = await liveWait(t);
  f.recorder.emit('recording-progress', { sessionId: 'take-session', progress: 0.4 });
  await flush();
  f.wake(liveDay - 1000);
  await passes(t, 999);
  assert.equal(f.take().jobStage, 'sending');
  assert.equal(f.take().progress, 0.4);
  await passes(t, 1);
  assert.equal(f.take().status, 'error');
});

test('a note arriving during Stop stays with the recording through saving', async (t) => {
  const f = await setup(t);
  await f.command('start');
  const { sessionId } = f.engine.getState();
  f.advance(8000);
  await f.command('pause');
  const stop = deferred();
  f.recorder.stop = () => stop.promise;
  f.engine.command('stop');
  assert.equal(f.engine.getState().phase, 'stopping');
  f.engine.command('mark', { sessionId, at: 5, text: 'Five', markId: 'first' });
  stop.resolve();
  await f.engine.whenIdle();
  const s = f.engine.getState();
  assert.equal(s.phase, 'saving');
  assert.deepEqual(s.recordings[0].marks, [{ at: 5, text: 'Five' }]);
  assert.deepEqual(s.marks, s.recordings[0].marks);
  assert.equal(s.lastMarkId, 'first');
});

for (const ending of ['saving', 'finished', 'idle', 'waiting for connection', 'stopped']) {
  test('a note keeps its moment after Stop while ' + ending, async (t) => {
    const f = await setup(t);
    await f.command('start');
    const { sessionId } = f.engine.getState();
    f.advance(8000);
    if (ending === 'saving') f.recorder.emit('recording-complete', { sessionId });
    else {
      if (ending === 'stopped') f.recorder.stop = async () => { throw new Error(); };
      await f.command('stop');
      if (ending === 'waiting for connection')
        f.recorder.emit('recording-relay-failed', { sessionId, permanent: false });
      if (ending === 'finished' || ending === 'idle') {
        f.recorder.finish();
        await flush();
        if (ending === 'idle') await f.command('newRecording');
      }
    }
    await flush();
    assert.equal(f.engine.getState().phase, ending === 'waiting for connection' ? 'idle' : ending);
    await f.command('mark', { text: 'No session' });
    await f.command('mark', { sessionId, at: 4, text: 'Four' });
    if (ending === 'stopped') {
      f.recorder.stop = async () => {};
      await f.command('stop');
    }
    assert.deepEqual(f.engine.getState().recordings[0].marks, [{ at: 4, text: 'Four' }]);
  });
}

test('a note sent during the next Start belongs to the first recording alone', async (t) => {
  const f = await setup(t);
  await f.command('start');
  const { sessionId } = f.engine.getState();
  f.advance(8000);
  await f.command('stop');
  const start = deferred();
  f.recorder.start = () => start.promise;
  f.engine.command('start');
  await flush();
  const next = f.engine.getState();
  assert.equal(next.phase, 'starting');
  f.engine.command('mark', { sessionId: next.sessionId, text: 'Too early' });
  f.engine.command('mark', { sessionId, at: 3, text: 'First' });
  start.resolve({ recordingId: 'second' });
  await f.engine.whenIdle();
  await f.command('mark', { sessionId, at: 2, text: 'Earlier', markId: 'late' });
  await f.command('mark', { sessionId: 'unknown', text: 'Other', markId: 'unknown' });
  const s = f.engine.getState();
  assert.deepEqual(s.recordings[1].marks, [
    { at: 2, text: 'Earlier' }, { at: 3, text: 'First' },
  ]);
  assert.deepEqual(s.recordings[0].marks, []);
  assert.deepEqual(s.marks, []);
  assert.equal(s.lastMarkId, 'late');
});

test('a note needs a recording that started, even while checking an uncertain Start', async (t) => {
  const f = await setup(t);
  f.recorder.start = async () => { throw new Error(); };
  await f.command('start');
  const { sessionId } = f.engine.getState();
  const note = { sessionId, text: 'Words', markId: 'missing' };
  f.recorder.stop = async () => {
    f.engine.command('mark', note);
    return { nothing: true };
  };
  await f.command('stop');
  await f.command('mark', note);
  assert.equal(f.engine.getState().recordings.length, 0);
  assert.notEqual(f.engine.getState().lastMarkId, note.markId);
  for (const value of ['', 4, null, 'x'.repeat(181)]) {
    assert.equal(f.engine.command('mark', { sessionId: value }), false);
    assert.equal(f.engine.command('mark', { markId: value }), false);
  }
});

test('signing in again lets an overdue AI Assist take finish within its original ten minutes', async (t) => {
  const { ServiceError } = require('../engine/videodb/errors');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const cache = createRecordingCache();
  const deadline = Date.now() - liveDay;
  cache.save('a'.repeat(64), ['finishing', 'silent'].map((id) => ({
    id, sessionId: id, captureSessionId: `live-${id}`, recordingId: `job-${id}`,
    title: 'Practice', status: 'processing', jobStage: 'sending', liveWaitUntil: deadline,
  })));
  const f = await setup(t, { cache });
  const take = (id) => f.engine.getState().recordings.find((r) => r.id === id);
  await passes(t, liveGrace / 2);
  f.service.signInWithToken = async () => { throw new ServiceError('authentication', 'Sign in again.'); };
  await f.command('signInWithBrowser');
  assert.equal(f.engine.getState().account.status, 'invalid');
  f.recorder.emit('recording-progress', { sessionId: 'finishing', progress: 0.5 });
  assert.equal(f.engine.getState().pending.find((p) => p.id === 'finishing').status, 'processing');

  // A wake while disconnected or waiting for sign-in leaves the timers alone.
  const schedule = t.mock.method(globalThis, 'setTimeout');
  f.engine.recheckLiveWaits();
  const signIn = f.command('signIn', { key: 'saved' });
  assert.equal(f.engine.getState().account.status, 'checking');
  f.engine.recheckLiveWaits();
  assert.equal(schedule.mock.callCount(), 0);
  schedule.mock.restore();
  await signIn;
  assert.equal(f.engine.getState().account.status, 'signed-in');

  // Restarting the recorder also keeps the first deadline.
  f.service.signInWithToken = async () => ({ scopeId: 'b'.repeat(64) });
  await f.command('signInWithBrowser');
  assert.deepEqual(f.engine.getState().recordings, []);
  await f.command('signIn', { key: 'saved' });
  await passes(t, liveGrace / 2 - 1);
  assert.equal(take('finishing').liveWaitUntil, deadline);
  assert.equal(take('finishing').status, 'processing');
  assert.equal(take('silent').status, 'processing');
  f.recorder.finish('finishing');
  await passes(t, 1);
  assert.equal(take('finishing').status, 'ready');
  assert.equal(take('silent').status, 'error');
});
