// What a library refresh and signing out keep on this computer: versions, marks and notes exist
// only here, so neither a short list nor signing out (Change account is one) takes them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFixture, deferred, flush } = require('./helpers/fixture');
const { createRecordingCache } = require('../engine/videodb/cache');
const { createLibraryCommands } = require('../engine/videodb/library-commands');
const { ServiceError } = require('../engine/videodb/errors');
const { SAVE_FAILED } = require('../engine/videodb/cache');

const SCOPE = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

const video = (id, title = `Recording ${id}`) => ({
  id,
  title,
  duration: 12,
  streamUrl: `https://stream.example/${id}.m3u8`,
  playerUrl: `https://player.example/${id}`,
});
// A recording as this computer keeps it: its version, marks and note exist nowhere else.
const held = (id) => ({
  id,
  videoId: id,
  title: `Recording ${id}`,
  duration: 12,
  status: 'ready',
  jobStage: 'complete',
  marks: [{ at: 3, text: `A note on ${id}` }],
  transcript: `What was said in ${id}.`,
  versions: [
    {
      id: `version-${id}`,
      recipe: 'tidy',
      name: 'Tidy',
      streamUrl: `https://stream.example/version-${id}.m3u8`,
      playerUrl: `https://player.example/version-${id}`,
      duration: 10,
    },
  ],
});

function tempCache(t, scopes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-library-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'library.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, scopes }));
  return { file, cache: createRecordingCache(file), saved: () => JSON.parse(fs.readFileSync(file, 'utf8')).scopes };
}

async function until(check, what) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting for ${what}`);
}

async function signedIn(t, { ids = ['v1', 'v2', 'v3'], remote = ids } = {}) {
  const store = tempCache(t, { [SCOPE]: ids.map(held) });
  const f = createFixture({ cache: store.cache, records: remote.map((id) => video(id)) });
  t.after(() => f.engine.dispose());
  const asked = [];
  const reconcile = f.service.reconcileRecording;
  f.service.reconcileRecording = async (id) => {
    asked.push(id);
    return reconcile(id);
  };
  await f.command('signIn', { key: 'synthetic-key' });
  return { f, store, asked, ids: () => f.engine.getState().recordings.map((r) => r.id) };
}

const versionsOf = (f, id) =>
  f.engine.getState().recordings.find((r) => r.id === id)?.versions?.map((v) => v.id);

test('an empty library answer keeps every recording, with its versions, marks and notes', async (t) => {
  const { f, store, asked, ids } = await signedIn(t);
  f.service.listRecordings = async () => [];
  await f.command('refresh');
  assert.deepEqual(ids(), ['v1', 'v2', 'v3']);
  assert.deepEqual(versionsOf(f, 'v2'), ['version-v2']);
  // VideoDB still has each one when asked about it by itself.
  await until(() => asked.length === 3, 'each recording to be asked about');
  await flush();
  assert.deepEqual(ids(), ['v1', 'v2', 'v3']);
  const saved = store.saved()[SCOPE];
  assert.deepEqual(saved.map((r) => r.id), ['v1', 'v2', 'v3']);
  assert.deepEqual(saved.find((r) => r.id === 'v3').marks, [{ at: 3, text: 'A note on v3' }]);
  assert.equal(saved.find((r) => r.id === 'v1').versions[0].id, 'version-v1');
});

test('a short library answer keeps what it leaves out and updates what it includes', async (t) => {
  const { f, asked, ids } = await signedIn(t);
  f.service.listRecordings = async () => [video('v2', 'Renamed elsewhere')];
  await f.command('refresh');
  assert.deepEqual(ids().sort(), ['v1', 'v2', 'v3']);
  assert.equal(f.engine.getState().recordings.find((r) => r.id === 'v2').title, 'Renamed elsewhere');
  assert.deepEqual(versionsOf(f, 'v2'), ['version-v2'], 'kept by its video id');
  await until(() => asked.length === 2, 'the two left out to be asked about');
  assert.deepEqual(asked.sort(), ['v1', 'v3']);
  assert.deepEqual(versionsOf(f, 'v1'), ['version-v1']);
});

test('a recording VideoDB no longer has goes; the others keep their versions', async (t) => {
  const { f, store, ids } = await signedIn(t);
  f.remote.delete('v2'); // deleted in VideoDB, for example from the console
  await f.command('refresh');
  await until(() => !ids().includes('v2'), 'the deleted recording to go');
  assert.deepEqual(ids(), ['v1', 'v3']);
  assert.deepEqual(versionsOf(f, 'v3'), ['version-v3']);
  f.engine.dispose(); // Record.md quits: the change waiting to be written is written
  assert.deepEqual(store.saved()[SCOPE].map((r) => r.id), ['v1', 'v3']);
});

test('offline, a refresh changes nothing: neither the list nor a check by id removes a recording', async (t) => {
  const { f, store, asked, ids } = await signedIn(t);
  const offline = () => new ServiceError('network', 'Record.md can’t reach VideoDB.');
  f.service.listRecordings = async () => {
    throw offline();
  };
  await f.command('refresh');
  assert.ok(f.engine.getState().problem, 'the failed refresh is reported');
  assert.deepEqual(ids(), ['v1', 'v2', 'v3']);
  assert.equal(asked.length, 0);
  // The list answers empty, but asking about each recording fails too.
  f.service.listRecordings = async () => [];
  f.service.reconcileRecording = async (id) => {
    asked.push(id);
    throw offline();
  };
  await f.command('refresh');
  await until(() => asked.length === 1, 'a check by id to be tried');
  await flush();
  assert.equal(asked.length, 1, 'one failure ends the checks until later');
  assert.deepEqual(ids(), ['v1', 'v2', 'v3']);
  assert.deepEqual(store.saved()[SCOPE].map((r) => r.versions[0].id), ['version-v1', 'version-v2', 'version-v3']);
});

test('the SDK asks for a collection’s videos in one request with no paging, so one answer is all there is to fetch', async () => {
  const { Collection } = require('videodb-capture');
  const requests = [];
  const http = {
    get: async (parts, options) => {
      requests.push([parts, options]);
      return { data: { videos: [{ id: 'v1', name: 'One' }] } };
    },
  };
  const videos = await new Collection(http, { id: 'collection-1', name: 'Record.md Recordings' }).getVideos();
  assert.equal(videos.length, 1);
  // If a later SDK pages, this fails and the library must fetch every page.
  assert.deepEqual(requests, [[['video'], { params: { collection_id: 'collection-1' } }]]);
});

test('a library larger than one answer is checked a few at a time and never loses a recording', async () => {
  const records = Array.from({ length: 150 }, (_, i) => held(`v${i}`));
  let state = { recordings: records };
  const ctx = {
    get: () => state,
    scope: () => SCOPE,
    set: (patch) => (state = { ...state, ...patch }),
    records: (list) => (state = { ...state, recordings: list }),
  };
  const asked = [];
  let clock = 0;
  const service = {
    // The first 100 only, as an API that stops at a page would answer.
    listRecordings: async () => records.slice(0, 100).map((r) => video(r.id)),
    pendingOperations: () => [],
    reconcileRecording: async (id) => {
      asked.push(id);
      return { exists: true, recording: video(id), reconciliationNeeded: false };
    },
  };
  const library = createLibraryCommands(ctx, service, { now: () => clock });
  await library.refresh();
  await library.checked();
  assert.equal(state.recordings.length, 150);
  assert.equal(asked.length, 20, 'twenty asked about in one refresh');
  assert.ok(asked.every((id) => Number(id.slice(1)) >= 100));
  // Soon after, the next twenty; the ones just asked about wait.
  await library.refresh();
  await library.checked();
  assert.equal(new Set(asked).size, 40);
  clock += 15 * 60 * 1000;
  await library.refresh();
  await library.checked();
  assert.equal(asked.length, 60);
  assert.equal(state.recordings.length, 150);
  assert.ok(state.recordings.every((r) => r.versions?.length === 1 && r.marks.length === 1));
});

test('signing out keeps the account’s library on this computer, so signing in again brings its versions and notes back', async (t) => {
  const other = [held('elsewhere')];
  const store = tempCache(t, { [SCOPE]: ['v1', 'v2'].map(held), [OTHER]: other });
  const f = createFixture({ cache: store.cache, records: [video('v1'), video('v2')] });
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  assert.equal(f.engine.getState().recordings.length, 2);
  // Change account is a sign-out: what exists only here must outlive it.
  await f.command('signOut');
  assert.equal(f.engine.getState().account.status, 'signed-out');
  assert.deepEqual(f.engine.getState().recordings, [], 'nothing of the account is shown once signed out');
  const saved = store.saved();
  assert.deepEqual(saved[SCOPE].map((r) => r.versions[0].id), ['version-v1', 'version-v2']);
  assert.deepEqual(saved[SCOPE].map((r) => r.marks[0].text), ['A note on v1', 'A note on v2']);
  assert.deepEqual(saved[OTHER].map((r) => r.id), ['elsewhere']);
  await f.command('signIn', { key: 'synthetic-key' });
  assert.deepEqual(versionsOf(f, 'v1'), ['version-v1']);
  assert.equal(f.engine.getState().recordings.find((r) => r.id === 'v2').marks[0].text, 'A note on v2');
});

test('an unsent recording outlives sign-out and finishes, with its notes, at the next sign-in', async (t) => {
  const store = tempCache(t, { [SCOPE]: [held('v1')] });
  const f = createFixture({ cache: store.cache, records: [video('v1')] });
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('start');
  await f.command('mark', { text: 'The second thought' });
  await f.command('stop');
  const sessionId = f.recorder.active;
  // Sending failed for now: the recording waits, and signing out is allowed.
  f.recorder.emit('recording-relay-failed', { sessionId, permanent: true });
  await flush();
  const unsent = f.engine.getState().recordings.find((r) => r.sessionId === sessionId);
  assert.ok(unsent.recordingId && !unsent.videoId);
  await f.command('signOut');
  assert.equal(f.engine.getState().account.status, 'signed-out');
  assert.deepEqual(store.saved()[SCOPE].map((r) => r.id).sort(), [unsent.id, 'v1'].sort());
  // The same account signs in again; the recorder still has the recording and sends it.
  await f.command('signIn', { key: 'synthetic-key' });
  assert.equal(f.engine.getState().recordings.find((r) => r.id === unsent.id)?.recordingId, unsent.recordingId);
  f.recorder.finish(sessionId);
  await until(
    () => f.engine.getState().recordings.find((r) => r.id === unsent.id)?.status === 'ready',
    'the unsent recording to finish',
  );
  assert.deepEqual(
    f.engine.getState().recordings.find((r) => r.id === unsent.id).marks.map((m) => m.text),
    ['The second thought'],
  );
});

test('an unsent take outlives sign-out and still joins the recording it continues', async (t) => {
  // The original's own id is not its video id, as for a recording made on this computer.
  const original = { ...held('v1'), id: 'local-original' };
  const store = tempCache(t, { [SCOPE]: [original] });
  const f = createFixture({ cache: store.cache, records: [video('v1')] });
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('recordTake', { id: original.id, from: 4 });
  const take = f.engine.getState().recordings.find((r) => r.takeOf);
  assert.deepEqual(take.takeOf, { id: original.id, from: 4 });
  f.advance(6000);
  await f.command('stop');
  const sessionId = f.recorder.active;
  f.recorder.emit('recording-relay-failed', { sessionId, permanent: true });
  await flush();
  await f.command('signOut');
  assert.equal(f.engine.getState().account.status, 'signed-out');
  await f.command('signIn', { key: 'synthetic-key' });
  // The original keeps its own id after the refresh, so the take still finds it.
  assert.ok(f.engine.getState().recordings.some((r) => r.id === original.id && r.videoId === 'v1'));
  f.recorder.finish(sessionId);
  await until(
    () => f.engine.getState().recordings.find((r) => r.id === original.id)?.take?.status === 'ready',
    'the take to be joined',
  );
  const joined = f.engine.getState().recordings.find((r) => r.id === original.id).take;
  assert.equal(joined.takeId, take.id);
  assert.deepEqual(
    f.calls.filter(([n]) => n === 'joinTake').map(([, args]) => [args.videoId, args.from]),
    [['v1', 4]],
  );
});

test('a check by id keeps a record when an uncertain rename is unsettled, and stops when the account changes', async () => {
  let scope = SCOPE;
  let state = { recordings: ['v1', 'v2', 'v3'].map(held) };
  const ctx = {
    get: () => state,
    scope: () => scope,
    set: (patch) => (state = { ...state, ...patch }),
    records: (list) => (state = { ...state, recordings: list }),
  };
  const asked = [];
  const service = {
    listRecordings: async () => [],
    pendingOperations: () => [],
    reconcileRecording: async (id) => {
      asked.push(id);
      // Not found, but a rename of it is still uncertain: settled by the person, not here.
      if (id === 'v1') return { exists: false, recording: null, reconciliationNeeded: true };
      // The account changes while VideoDB is asked about the second.
      scope = OTHER;
      return { exists: false, recording: null, reconciliationNeeded: false };
    },
  };
  const library = createLibraryCommands(ctx, service);
  await library.refresh();
  await library.checked();
  assert.deepEqual(asked, ['v1', 'v2'], 'no check after the account changed');
  assert.deepEqual(state.recordings.map((r) => r.id), ['v1', 'v2', 'v3']);
});

// An account change whose write fails: library.json fails as many times as `failures` says.
function failingCache(t, scopes) {
  const store = tempCache(t, scopes);
  const cache = {
    failures: 0,
    get warning() {
      return store.cache.warning;
    },
    load: (id) => store.cache.load(id),
    save(id, records) {
      if (cache.failures > 0) {
        cache.failures--;
        throw new ServiceError('storage', 'The library could not be saved.');
      }
      return store.cache.save(id, records);
    },
  };
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => (console.warn = warn));
  return { ...store, cache };
}
// A recording made on this computer and not yet sent: renaming it is a change kept only here.
const local = (id) => ({ ...held(id), videoId: undefined });
const titles = (records) => Object.fromEntries((records || []).map((r) => [r.id, r.title]));
const shownTitle = (f, id) => f.engine.getState().recordings.find((r) => r.id === id)?.title;

test('an account change whose write fails tries again, and the account’s last change is kept on its own', async (t) => {
  const store = failingCache(t, { [SCOPE]: [local('mine')], [OTHER]: [local('theirs')] });
  const f = createFixture({ cache: store.cache });
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  await f.command('renameRecording', { id: 'mine', text: 'Named by the first account' });
  store.cache.failures = 2; // the write as the account changes, and the first try again
  await f.command('signOut');
  assert.equal(store.saved()[SCOPE][0].title, 'Recording mine', 'not written yet');
  t.mock.timers.tick(250);
  assert.equal(store.saved()[SCOPE][0].title, 'Recording mine', 'the first try again fails too');
  t.mock.timers.tick(1000);
  assert.deepEqual(titles(store.saved()[SCOPE]), { mine: 'Named by the first account' });
  assert.equal(f.engine.getState().notice, '', 'written in the end, so nothing to say');
  f.service.signIn = async () => ({ scopeId: OTHER });
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('renameRecording', { id: 'theirs', text: 'Named by the second account' });
  t.mock.timers.tick(250);
  assert.deepEqual(titles(store.saved()[SCOPE]), { mine: 'Named by the first account' });
  assert.deepEqual(titles(store.saved()[OTHER]), { theirs: 'Named by the second account' });
});

test('an account change whose write keeps failing says so, keeps the change apart from the next account’s, and writes it later', async (t) => {
  const store = failingCache(t, { [SCOPE]: [local('mine')], [OTHER]: [local('theirs')] });
  const f = createFixture({ cache: store.cache });
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  await f.command('renameRecording', { id: 'mine', text: 'Named by the first account' });
  store.cache.failures = Infinity;
  await f.command('signOut');
  for (const ms of [250, 1000, 4000]) t.mock.timers.tick(ms);
  assert.equal(f.engine.getState().notice, SAVE_FAILED, 'the usual notice, once trying again has not helped');
  // Another account signs in and changes its own library while the disk still fails.
  f.service.signIn = async () => ({ scopeId: OTHER });
  await f.command('signIn', { key: 'synthetic-key' });
  assert.deepEqual(f.engine.getState().recordings.map((r) => r.id), ['theirs'], 'nothing of the first account is shown');
  await f.command('renameRecording', { id: 'theirs', text: 'Named by the second account' });
  t.mock.timers.tick(250);
  assert.equal(f.engine.getState().notice, SAVE_FAILED);
  assert.deepEqual(titles(store.saved()[SCOPE]), { mine: 'Recording mine' }, 'nothing written yet');
  // The first account comes back before anything could be written: its change is still there.
  await f.command('signOut');
  f.service.signIn = async () => ({ scopeId: SCOPE });
  await f.command('signIn', { key: 'synthetic-key' });
  assert.equal(shownTitle(f, 'mine'), 'Named by the first account');
  assert.equal(shownTitle(f, 'theirs'), undefined);
  // The disk works again: the next write writes each account's library to that account.
  store.cache.failures = 0;
  await f.command('renameRecording', { id: 'mine', text: 'Named again' });
  t.mock.timers.tick(250);
  assert.deepEqual(titles(store.saved()[SCOPE]), { mine: 'Named again' });
  assert.deepEqual(titles(store.saved()[OTHER]), { theirs: 'Named by the second account' });
});

test('a recording started by the next account also writes the last account’s waiting change', async (t) => {
  const store = failingCache(t, { [SCOPE]: [local('mine')], [OTHER]: [] });
  const f = createFixture({ cache: store.cache });
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  await f.command('renameRecording', { id: 'mine', text: 'Named by the first account' });
  store.cache.failures = 5; // the account change, its three tries again, and the next sign-in
  await f.command('signOut');
  for (const ms of [250, 1000, 4000]) t.mock.timers.tick(ms);
  f.service.signIn = async () => ({ scopeId: OTHER });
  await f.command('signIn', { key: 'synthetic-key' });
  assert.deepEqual(titles(store.saved()[SCOPE]), { mine: 'Recording mine' }, 'not written yet');
  await f.command('start'); // written at once, before the recorder starts
  assert.deepEqual(titles(store.saved()[SCOPE]), { mine: 'Named by the first account' });
  assert.equal(store.saved()[OTHER].length, 1);
  assert.ok(!store.saved()[OTHER].some((r) => r.id === 'mine'));
});

for (const [number, name, args] of [
  [2, 'renameRecording', { id: 'v1', text: 'New title' }],
  [3, 'deleteRecording', { id: 'v1' }],
  [4, 'refresh', {}],
]) {
  test(`changing account keeps your library as it was (${number})`, async (t) => {
    const { f, store } = await signedIn(t);
    f.engine.flush();
    const saved = store.saved()[SCOPE];
    const next = { ...held('v1'), sessionId: 'session', title: 'Second library' };
    store.cache.save(OTHER, [next]);
    const closed = deferred();
    const calls = [];
    const list = f.service.listRecordings;
    f.service.signInWithToken = async () => ({ scopeId: OTHER });
    f.recorder.shutdown = () => closed.promise;
    f.recorder.windows = async () => calls.push('windows');
    f.service.prepareDownload = async () => calls.push('download');
    f.service.rename = async () => calls.push('rename');
    f.service.deleteRecording = async () => calls.push('delete');
    f.service.listRecordings = async () => {
      calls.push('list');
      return [video('v1', next.title)];
    };
    f.engine.command('signInWithBrowser');
    await flush();
    assert.equal(f.engine.getState().account.status, 'checking');
    f.engine.command(name, args);
    await flush();
    assert.deepEqual(calls, []);
    f.recorder.emit('recording-progress', { sessionId: next.sessionId, progress: 0.4 });
    f.engine.command('refreshWindows');
    await assert.rejects(f.engine.prepareDownload(next.id));
    await flush();
    assert.deepEqual(f.engine.getState().recordings, store.cache.load(OTHER));
    assert.deepEqual(calls, []);
    closed.resolve();
    await f.engine.whenIdle();
    assert.deepEqual(calls, ['list']);
    f.service.listRecordings = list;
    await f.command('signIn', { key: 'saved' });
    f.engine.flush();
    assert.deepEqual(store.saved()[SCOPE], saved);
  });
}
