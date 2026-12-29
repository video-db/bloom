// Practice mode when the live transcript is late or drops: the streams are asked for again until
// Stop, a dropped connection is started again, the lines it missed are filled in afterwards, and
// the coach says nothing about lines that did not come.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createFixture, deferred, flush } = require('./helpers/fixture');
const { manualTime, socket } = require('./helpers/practice');
const { createLive, watchSocket, storedLinesOf } = require('../engine/videodb/live');
const answers = require('./helpers/videodb-answers');
const { createRecordingCache } = require('../engine/videodb/cache');
const { ServiceError } = require('../engine/videodb/errors');
const { idle } = require('../main/updater');

const SPEECH = 'so this is the part of the talk where we walk through what the product does for the team every day';

function liveFixture({ micAfter = 0, hidden = false, cache } = {}) {
  const time = manualTime();
  const f = createFixture({
    ...(cache ? { cache } : {}),
    practiceOptions: { clock: time.clock, timers: time.timers },
    ...(hidden ? { tipsHidden: () => true } : {}),
  });
  const sockets = [];
  const prompts = [];
  const looks = [];
  const stored = []; // lines VideoDB kept for the stream: { text, start, end } epoch s
  const started = time.now();
  Object.assign(f.service, {
    async practiceSession() {
      return { collectionId: 'collection-1', captureSessionId: 'cap-1', token: 'client-token', socket: socket() };
    },
    async liveMic() {
      looks.push(time.now());
      return time.now() - started >= micAfter ? { id: 'rts-mic' } : null;
    },
    async transcribe(stream) {
      f.calls.push(['transcribe', stream.id]);
      const ws = socket();
      sockets.push(ws);
      return ws;
    },
    async stopTranscript(stream) {
      f.calls.push(['stopTranscript', stream?.id]);
    },
    closeSocket: (ws) => ws?.close?.(),
    async storedLines(stream, range) {
      f.calls.push(['storedLines', range]);
      return stored.filter((l) => l.end >= range.from && l.start <= range.to);
    },
    async generateText(prompt, options) {
      prompts.push({ prompt, options });
      return options.model === 'pro' ? { checks: [] } : { tip: '', checks: [] };
    },
  });
  f.recorder.ownerName = () => 'bloom-owner';
  // Seconds into the take, as VideoDB's epoch seconds.
  const at = (s) => started / 1000 + s;
  const line = (text, from, to) => ({ channel: 'transcript', data: { text, is_final: true, start: at(from), end: at(to) } });
  const say = (text, from, to) => sockets.at(-1).say(line(text, from, to));
  const coach = () => f.engine.getState().coach;
  async function begin(goal = 'Talk practice in under two minutes') {
    await f.command('signIn', { key: 'synthetic-key' });
    await f.command('setPractice', { on: true });
    await f.command('setPracticeGoal', { text: goal });
    await f.command('start');
    await time.advance(10);
  }
  async function stop() {
    f.engine.command('stop');
    await time.advance(20000);
    await f.engine.whenIdle();
    await time.advance(10);
  }
  const reviews = () => prompts.filter(({ options }) => options.model === 'pro');
  return { f, time, sockets, prompts, looks, stored, at, say, coach, begin, stop, reviews, started };
}

test('streams that did not come in the first minutes are asked for again until Stop, and tips start when they come', async (t) => {
  const x = liveFixture({ micAfter: 4 * 60 * 1000 });
  t.after(() => x.f.engine.dispose());
  await x.begin();
  await x.time.advance(3 * 60 * 1000 + 1000);
  assert.equal(x.coach().status, 'unavailable');
  assert.equal(x.coach().message, 'Live tips are not available for this recording. Feedback comes afterwards.');
  assert.equal(x.sockets.length, 0);
  // Before this fix the looks ended at three minutes.
  await x.time.advance(150 * 1000);
  assert.equal(x.sockets.length, 1, 'the late stream is transcribed');
  assert.equal(x.coach().status, 'live');
  x.say(SPEECH, 320, 326);
  await x.time.advance(3000);
  assert.equal(x.f.engine.getState().coach.readings.fillers.total, 0);
  const looks = x.looks.length;
  await x.time.advance(10 * 60 * 1000);
  assert.equal(x.looks.length, looks, 'found: nobody looks any more');
});

test('a live transcript that could not start is asked for again; one refused for credit is not', async (t) => {
  for (const [what, error, live] of [
    ['a lost connection', new Error('VideoDB Error: Request failed: socket hang up'), true],
    ['no credit', Object.assign(new Error('Insufficient credit'), { status: 402 }), false],
  ]) {
    const x = liveFixture();
    try {
      const real = x.f.service.transcribe;
      let first = true;
      x.f.service.transcribe = async (stream) => {
        if (first) {
          first = false;
          throw error;
        }
        return real(stream);
      };
      await x.begin();
      assert.equal(x.coach().status, 'unavailable', what);
      await x.time.advance(5000);
      assert.equal(x.coach().status, live ? 'live' : 'unavailable', what);
      assert.equal(x.sockets.length, live ? 1 : 0, what);
      if (!live) assert.equal(x.coach().message, 'Live tips need VideoDB credit. Feedback comes afterwards.');
    } finally {
      x.f.engine.dispose();
    }
  }
});

test('a take whose tips would be in the recording keeps them hidden after a late or failed first start', async (t) => {
  for (const [what, setup] of [
    ['a late stream', { micAfter: 4 * 60 * 1000 }],
    ['a failed first start', {}],
  ]) {
    const x = liveFixture({ hidden: true, ...setup });
    try {
      if (what === 'a failed first start') {
        const real = x.f.service.transcribe;
        let first = true;
        x.f.service.transcribe = async (stream) => {
          if (first) {
            first = false;
            throw new Error('VideoDB Error: Request failed: socket hang up');
          }
          return real(stream);
        };
      }
      await x.begin();
      assert.equal(x.coach().status, 'hidden', what);
      await x.time.advance(6 * 60 * 1000);
      assert.equal(x.sockets.length, 1, `${what}: the live transcript runs, for the feedback`);
      assert.equal(x.coach().status, 'hidden', what);
      x.say('um um um so this is um it', 355, 358);
      await x.time.advance(6000);
      assert.equal(x.coach().tip, null, `${what}: no tip`);
    } finally {
      x.f.engine.dispose();
    }
  }
});

test('Stop ends the later looks for the streams', async (t) => {
  const x = liveFixture({ micAfter: Infinity });
  t.after(() => x.f.engine.dispose());
  await x.begin();
  await x.time.advance(4 * 60 * 1000);
  assert.ok(x.looks.length > 0);
  await x.stop();
  const looks = x.looks.length;
  await x.time.advance(30 * 60 * 1000);
  assert.equal(x.looks.length, looks);
});

test('a dropped live transcript is started again; no tips are made from the stretch it missed, and its stored lines fill it', async (t) => {
  const x = liveFixture();
  t.after(() => x.f.engine.dispose());
  await x.begin('Talk practice in under five minutes');
  assert.equal(x.coach().status, 'live');
  await x.time.advance(8000);
  x.say(SPEECH, 1, 7);
  await x.time.advance(1000);
  // The connection drops at 9 s, and comes back after the network does.
  x.f.service.transcribe = (() => {
    const real = x.f.service.transcribe;
    let failures = 2;
    return async (stream) => {
      if (failures-- > 0) throw Object.assign(new Error('VideoDB Error: Request failed: getaddrinfo ENOTFOUND'), {});
      return real(stream);
    };
  })();
  x.sockets[0].close();
  await x.time.advance(30 * 1000);
  // Thirty seconds without a line: before this fix, the pause tip said "Keep going".
  assert.notEqual(x.coach().tip?.kind, 'pause');
  assert.ok(!x.coach().tips.some((tip) => tip.kind === 'pause'), 'no tip about a silence nobody heard');
  assert.equal(x.sockets.length, 2, 'started again on a new connection');
  assert.ok(x.f.calls.some(([name]) => name === 'stopTranscript'), 'the old transcript is stopped first');
  // VideoDB kept what was said while the connection was down.
  x.stored.push({ text: 'and this is what was said while the connection was gone', start: x.at(12), end: x.at(17) });
  await x.time.advance(5000);
  x.say('and here the live lines are back again', 40, 44);
  await x.time.advance(3000);
  const ask = x.f.calls.find(([name]) => name === 'storedLines');
  assert.ok(ask, 'the gap is read from the stored lines');
  assert.ok(ask[1].from <= x.at(9) && ask[1].to >= x.at(40));
  assert.equal(x.coach().readings.longestPause < 20, true, 'the missed stretch is no pause');
  await x.stop();
  const record = x.f.engine.getState().recordings[0];
  assert.equal(record.feedback.status, 'ready');
  assert.match(x.reviews().at(-1).prompt, /while the connection was gone/);
  assert.equal(x.reviews().length, 1);
});

test('a live transcript that VideoDB accepts and drops at once is not started again every second', async (t) => {
  const x = liveFixture();
  t.after(() => x.f.engine.dispose());
  await x.begin('Talk practice in under five minutes');
  await x.time.advance(8000);
  x.say(SPEECH, 1, 7);
  await x.time.advance(1000);
  // From now on every new connection closes as soon as it opens.
  const real = x.f.service.transcribe;
  x.f.service.transcribe = async (stream) => {
    const ws = await real(stream);
    queueMicrotask(() => ws.close());
    return ws;
  };
  const starts = () => x.f.calls.filter(([name]) => name === 'transcribe').length;
  const before = starts();
  x.sockets.at(-1).close();
  await x.time.advance(60 * 1000);
  const minute = starts() - before;
  assert.ok(minute >= 3 && minute <= 6, `${minute} starts in the first minute`);
  const later = starts();
  await x.time.advance(5 * 60 * 1000);
  assert.ok(starts() - later <= 11, 'then about one every 30 s');
  // Once the connection holds and lines come, a later drop starts from the shortest wait again.
  x.f.service.transcribe = real;
  await x.time.advance(31 * 1000);
  const back = starts();
  const at = (x.time.now() - x.started) / 1000;
  x.say('and the live lines are back again now', at - 4, at - 1);
  await x.time.advance(1000);
  x.sockets.at(-1).close();
  await x.time.advance(1500);
  assert.equal(starts(), back + 1, 'started again after a second');
});

test('lines missed while the internet was off come from the recording\'s transcript, and the review waits for them', async (t) => {
  const x = liveFixture();
  t.after(() => x.f.engine.dispose());
  await x.begin('Talk practice in under five minutes');
  await x.time.advance(8000);
  x.say(SPEECH, 1, 7);
  await x.time.advance(1000);
  x.sockets[0].close(); // Wi-Fi off at 9 s: nothing reaches VideoDB, so nothing is stored
  await x.time.advance(29 * 1000);
  x.say('back online now and the talk goes on to its ending', 32, 37);
  await x.time.advance(3000);
  await x.stop();
  const record = () => x.f.engine.getState().recordings[0];
  assert.equal(record().feedback.status, 'ready', 'the rules\' feedback on what was heard, at once');
  assert.equal(x.reviews().length, 0, 'the review waits for the whole take');
  // The recording's transcript: its clock is the take's, and it has the words of the gap.
  const said = [
    ...SPEECH.split(' ').map((word, i) => ({ word, start: 1 + i * 0.3, end: 1.25 + i * 0.3 })),
    ...'the gap had this whole sentence about pricing in it.'.split(' ').map((word, i) => ({ word, start: 14 + i * 0.4, end: 14.3 + i * 0.4 })),
    ...'back online now and the talk goes on to its ending'.split(' ').map((word, i) => ({ word, start: 32 + i * 0.45, end: 32.3 + i * 0.45 })),
  ];
  x.f.service.transcript = async () => ({ status: 'ready', text: said.map((w) => w.word).join(' '), words: said });
  x.f.recorder.finish();
  for (let i = 0; i < 10; i++) await flush();
  await x.f.engine.whenIdle();
  await x.time.advance(10);
  await x.f.engine.whenIdle();
  assert.equal(x.reviews().length, 1, 'asked once, with the whole take');
  const prompt = x.reviews()[0].prompt;
  assert.match(prompt, /whole sentence about pricing/);
  assert.equal((prompt.match(/back online now/g) || []).length, 1, 'a line the live transcript had is not added twice');
  assert.equal(record().feedback.status, 'ready');
});

for (const signOut of [false, true]) {
  test(`fast delivery while transcript shutdown waits: ${signOut ? 'sign-out cancels review' : 'restart waits for feedback'}`, async (t) => {
    const x = liveFixture();
    const { engine, recorder, service, command } = x.f;
    t.after(() => engine.dispose());
    const shutdown = deferred();
    service.stopTranscript = () => shutdown.promise;
    await command('configure', { autoTranscribe: false });
    await x.begin();
    await x.time.advance(8000);
    x.say(SPEECH, 1, 7);
    await x.time.advance(1000);
    await command('stop');
    recorder.finish();
    await x.time.advance(10);
    const state = engine.getState();
    const away = { windowsOpen: false, systemIdleSeconds: 3600 };
    assert.equal(state.phase, 'finished');
    assert.equal(idle({ ...away, state }), true);
    if (signOut) {
      await command('signOut');
      assert.equal(engine.getState().account.status, 'signed-out');
    } else {
      assert.equal(idle({ ...away, state, busy: engine.working() }), false);
    }
    shutdown.resolve();
    await x.time.advance(20000);
    assert.equal(x.reviews().length, signOut ? 0 : 1);
    assert.equal(engine.working(), false);
    if (!signOut) assert.equal(engine.getState().recordings[0].feedback.status, 'ready');
  });
}

test('reviews can finish at the deadline but each closing transcript still holds the update', async (t) => {
  const x = liveFixture();
  const { engine, recorder, service, command } = x.f;
  t.after(() => engine.dispose());
  await command('configure', { sources: {}, autoTranscribe: false });
  await x.begin();
  const first = deferred();
  const second = deferred();
  for (const shutdown of [first, second]) {
    if (shutdown === second) await command('start');
    service.stopTranscript = () => shutdown.promise;
    await x.time.advance(8000);
    x.say(SPEECH, 1, 7);
    await x.time.advance(1000);
    await command('stop');
    recorder.finish();
    await x.time.advance(10);
  }
  const canUpdate = () => idle({
    state: engine.getState(), busy: engine.working(), windowsOpen: false, systemIdleSeconds: 3600,
  });
  await x.time.advance(20000);
  assert.equal(x.reviews().length, 2, 'both deadlines and final lines windows passed');
  assert.equal(canUpdate(), false, 'both shutdowns are still outstanding');
  second.resolve();
  await x.time.advance(10);
  assert.equal(canUpdate(), false, 'the earlier shutdown is still outstanding');
  first.resolve();
  await x.time.advance(10);
  assert.equal(canUpdate(), true);
});

test('a take waiting for its recording\'s transcript holds back a silent update until its review is written, and no longer than the wait', async (t) => {
  const x = liveFixture();
  t.after(() => x.f.engine.dispose());
  await x.begin('Talk practice in under five minutes');
  await x.time.advance(8000);
  x.say(SPEECH, 1, 7);
  await x.time.advance(1000);
  x.sockets[0].close(); // Wi-Fi off: a gap the recording's transcript must fill
  await x.time.advance(29 * 1000);
  x.say('back online now and the talk goes on to its ending', 32, 37);
  await x.time.advance(3000);
  await x.stop();
  x.f.service.transcript = async () => ({ status: 'processing', text: '', words: [] });
  x.f.recorder.finish(); // sent; VideoDB is still making its transcript
  for (let i = 0; i < 10; i++) await flush();
  await x.f.engine.whenIdle();
  const away = { windowsOpen: false, systemIdleSeconds: 3600 };
  const update = () =>
    idle({ ...away, state: x.f.engine.getState(), busy: !!x.f.engine.working() });
  assert.equal(x.f.engine.getState().recordings[0].feedback.status, 'ready', 'the rules\' feedback meanwhile');
  assert.equal(idle({ ...away, state: x.f.engine.getState() }), true, 'state alone does not show the wait');
  assert.equal(x.f.engine.working(), true);
  assert.equal(update(), false, 'the paid review is still to come');
  await x.time.advance(9 * 60 * 1000);
  assert.equal(update(), false, 'still within the wait');
  // The recording's transcript never came: the wait ends, the review is asked for with what was heard.
  await x.time.advance(60 * 1000);
  await x.f.engine.whenIdle();
  assert.equal(x.reviews().length, 1);
  assert.equal(x.f.engine.working(), false);
  assert.equal(update(), true);
});

test('a take whose recording\'s transcript is being read still holds back a silent update', async (t) => {
  const x = liveFixture();
  t.after(() => x.f.engine.dispose());
  await x.begin('Talk practice in under five minutes');
  await x.time.advance(8000);
  x.say(SPEECH, 1, 7);
  await x.time.advance(1000);
  x.sockets[0].close(); // Wi-Fi off: a gap the recording's transcript must fill
  await x.time.advance(29 * 1000);
  x.say('back online now and the talk goes on to its ending', 32, 37);
  await x.time.advance(3000);
  await x.stop();
  // The library reads the finished transcript; AI Assist's own read of it is slow to answer.
  const words = SPEECH.split(' ').map((word, i) => ({ word, start: 1 + i * 0.3, end: 1.25 + i * 0.3 }));
  let reads = 0;
  let answer;
  x.f.service.transcript = () => {
    reads += 1;
    const found = { status: 'ready', text: SPEECH, words };
    return reads === 1 ? Promise.resolve(found) : new Promise((resolve) => (answer = () => resolve(found)));
  };
  x.f.recorder.finish();
  for (let i = 0; i < 10; i++) await flush();
  assert.equal(reads, 2, 'AI Assist is reading the transcript');
  assert.equal(x.reviews().length, 0);
  assert.equal(x.f.engine.working(), true, 'out of the wait, not yet in the review: still owed');
  answer();
  for (let i = 0; i < 10; i++) await flush();
  await x.f.engine.whenIdle();
  await x.time.advance(10);
  assert.equal(x.reviews().length, 1);
  assert.equal(x.f.engine.working(), false);
});

test('with nothing missed, the review is asked for at Stop as before', async (t) => {
  const x = liveFixture();
  t.after(() => x.f.engine.dispose());
  await x.begin();
  await x.time.advance(8000);
  x.say(SPEECH, 1, 7);
  await x.time.advance(3000);
  await x.stop();
  assert.equal(x.reviews().length, 1);
  assert.ok(!x.f.calls.some(([name]) => name === 'storedLines'), 'no gap: nothing more is read');
});

test('the review\'s second request goes to no account signed in meanwhile, and not for a take that is gone', async (t) => {
  const settle = async (x) => {
    for (let i = 0; i < 20; i++) await flush();
    await x.time.advance(10);
  };
  const signOut = async (x) => {
    x.f.engine.command('signOut');
    await settle(x);
    assert.equal(x.f.engine.getState().account.status, 'signed-out');
  };
  const remove = async (x) => {
    x.f.engine.command('deleteRecording', { id: x.f.engine.getState().recordings[0].id });
    await settle(x);
    assert.equal(x.f.engine.getState().recordings.length, 0);
  };
  for (const [what, meanwhile, first] of [
    ['signed out before one more try', signOut, answers.operationFailed],
    ['signed out before the basic model is asked', signOut, answers.modelRefusedAtOnce],
    ['the take deleted before one more try', remove, answers.operationFailed],
  ]) {
    const x = liveFixture();
    try {
      await x.begin();
      await x.time.advance(8000);
      x.say(SPEECH, 1, 7);
      await x.time.advance(1000);
      const asked = [];
      let answer;
      x.f.service.generateText = (prompt, options) => {
        asked.push(options.model);
        return asked.length === 1 ? new Promise((resolve, reject) => (answer = reject)) : Promise.resolve({ checks: [] });
      };
      x.f.engine.command('stop');
      for (let i = 0; i < 40 && !asked.length; i++) await x.time.advance(1000);
      assert.equal(asked.length, 1, `${what}: the review is asked for`);
      // The recording is processed (sign-out waits for that), then the account or the take changes.
      x.f.recorder.finish();
      await settle(x);
      await meanwhile(x);
      answer(first());
      await x.time.advance(10 * 1000);
      await settle(x);
      assert.equal(asked.length, 1, what);
    } finally {
      x.f.engine.dispose();
    }
  }
});

function failingCache(t) {
  const inner = createRecordingCache();
  const cache = {
    failures: 0,
    get warning() {
      return inner.warning;
    },
    load: (id) => inner.load(id),
    save(id, records) {
      if (cache.failures > 0) {
        cache.failures--;
        throw new ServiceError('storage', 'The library could not be saved.');
      }
      return inner.save(id, records);
    },
  };
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => (console.warn = warn));
  return cache;
}

test('an unsaved library restores completed and still live turns, dropping a request that ended while signed out', async (t) => {
  const cache = failingCache(t);
  const f = createFixture({ cache });
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('start');
  await f.command('stop');
  f.recorder.finish();
  await flush();
  await f.engine.whenIdle();
  const { id } = f.engine.getState().recordings[0];
  await f.command('turnInto', { id, kind: 'bug' });
  const turns = () => f.engine.getState().recordings[0].turns;
  const ready = turns().bug;
  assert.equal(ready.status, 'ready');
  const abandoned = deferred();
  const live = deferred();
  f.service.generateText = () => abandoned.promise;
  f.engine.command('turnInto', { id, kind: 'guide' });
  f.service.generateText = () => live.promise;
  f.engine.command('turnInto', { id, kind: 'pr' });
  assert.equal(turns().guide.status, 'working');
  cache.failures = Infinity;
  f.engine.command('signOut');
  await flush();
  assert.equal(f.engine.getState().account.status, 'signed-out');
  abandoned.resolve({ markdown: 'Too late' });
  await flush();
  f.engine.command('signIn', { key: 'synthetic-key' });
  await flush();
  assert.deepEqual(turns().bug, ready);
  assert.equal(turns().pr.status, 'working');
  assert.equal(turns().guide, undefined);
  live.resolve({ markdown: 'Finished' });
  await f.engine.whenIdle();
  assert.equal(turns().pr.status, 'ready');
  assert.equal(idle({ state: f.engine.getState(), windowsOpen: false, systemIdleSeconds: 3600 }), true);
});

test('a review that ends part-way never leaves the take\'s feedback pending, and the account\'s waiting change brings it back settled', async (t) => {
  const settle = async (x) => {
    for (let i = 0; i < 20; i++) await flush();
    await x.time.advance(10);
  };
  // The disk refuses the library as the account is left: its change waits in memory, feedback
  // 'pending' and all.
  const cache = failingCache(t);
  const x = liveFixture({ cache });
  t.after(() => x.f.engine.dispose());
  await x.begin();
  await x.time.advance(8000);
  x.say(SPEECH, 1, 7);
  await x.time.advance(1000);
  const asked = [];
  let answer;
  x.f.service.generateText = (prompt, options) => {
    asked.push(options.model);
    return asked.length === 1 ? new Promise((resolve, reject) => (answer = reject)) : Promise.resolve({ checks: [] });
  };
  x.f.engine.command('stop');
  for (let i = 0; i < 40 && !asked.length; i++) await x.time.advance(1000);
  assert.equal(asked.length, 1, 'the review is asked for');
  assert.equal(x.f.engine.getState().recordings[0].feedback.status, 'pending');
  x.f.recorder.finish();
  await settle(x);
  cache.failures = Infinity;
  x.f.engine.command('signOut');
  await settle(x);
  assert.equal(x.f.engine.getState().account.status, 'signed-out');
  // VideoDB asks for one more try; by then nobody is signed in, so none goes.
  answer(answers.operationFailed());
  await x.time.advance(10 * 1000);
  await settle(x);
  assert.equal(asked.length, 1);
  await x.f.command('signIn', { key: 'synthetic-key' });
  await settle(x);
  const state = x.f.engine.getState();
  assert.equal(state.recordings[0].feedback.status, 'failed', 'not shown as still coming');
  assert.equal(idle({ state, windowsOpen: false, systemIdleSeconds: 3600 }), true, 'a silent update is not held back');
});

test('a connection that stops answering pings is noticed; one whose server never answers is never cut', async () => {
  const time = manualTime();
  const raw = () => {
    const handlers = { pong: new Set(), message: new Set() };
    return {
      readyState: 1,
      pings: 0,
      answers: true,
      on(name, fn) {
        handlers[name]?.add(fn);
      },
      off(name, fn) {
        handlers[name]?.delete(fn);
      },
      ping() {
        this.pings += 1;
        if (this.answers) for (const fn of handlers.pong) fn();
      },
    };
  };
  const a = raw();
  let dead = null;
  watchSocket({ _connection: a }, { timers: time.timers, clock: time.clock, onDead: (seen) => (dead = seen) });
  await time.advance(31 * 1000);
  assert.equal(dead, null);
  const lastPong = time.now() - 1000;
  a.answers = false; // the network is gone
  await time.advance(60 * 1000);
  assert.ok(dead !== null && dead <= lastPong + 1000, 'reported with its last sign of life');
  const b = raw();
  b.answers = false;
  let cut = false;
  watchSocket({ _connection: b }, { timers: time.timers, clock: time.clock, onDead: () => (cut = true) });
  await time.advance(10 * 60 * 1000);
  assert.equal(cut, false);
  assert.ok(b.pings > 0);
  assert.equal(watchSocket({}, {}), null, 'a connection without a way to ping is left alone');
});

test('stored lines are read from the SDK\'s answer shape, in seconds or milliseconds', () => {
  const base = 1_700_000_000;
  const lines = storedLinesOf({
    transcriptionRecords: [
      { text: ' later  line ', start: base + 5, end: base + 7 },
      { text: 'first line', start: (base + 1) * 1000, end: (base + 3) * 1000 },
      { text: 'not final yet', start: base + 8, end: base + 9, isFinal: false },
      { text: '', start: base + 10, end: base + 11 },
    ],
    nextPage: false,
    totalCount: 4,
  });
  assert.deepEqual(lines, [
    { text: 'first line', start: base + 1, end: base + 3 },
    { text: 'later line', start: base + 5, end: base + 7 },
  ]);
});

// Use the SDK for the stream and every stop request. Only session discovery is local.
async function transcriptServer(t, respond) {
  const { connect, RTStream } = require('videodb-capture');
  const requests = [];
  const firstRequest = deferred();
  const server = require('node:http').createServer((req, res) => {
    const closed = deferred();
    req.socket.once('close', () => closed.resolve(performance.now()));
    const request = { method: req.method, path: req.url, closed: closed.promise, body: '' };
    requests.push(request);
    firstRequest.resolve(request);
    req.on('data', (chunk) => { request.body += chunk; });
    req.on('end', () => respond(res, req));
  });
  server.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const conn = connect({ apiKey: 'test', baseUrl: `http://127.0.0.1:${server.address().port}` });
  conn.getCaptureSession = async () => ({
    refresh: async () => {},
    rtstreams: [new RTStream(conn.vhttp, { id: 'mic', channelId: 'mic:1' })],
  });
  return { conn, requests, firstRequest: firstRequest.promise };
}

function transcriptService(account, stopTimeoutMs) {
  return createLive({ account, read: (_, run) => run(), stopTimeoutMs });
}

for (const trickle of [false, true]) {
  test(`transcript stop cancels a ${trickle ? 'trickling' : 'silent'} response at its total limit`, { timeout: 15000 }, async (t) => {
    const server = await transcriptServer(t, (res) => {
      if (!trickle) return;
      res.write('{');
      const timer = setInterval(() => res.write(' '), 10);
      res.on('close', () => clearInterval(timer));
    });
    const limit = 200;
    const live = transcriptService(() => server, limit);
    const stream = await live.liveMic({});
    const start = performance.now();
    await live.stopTranscript(stream);
    const elapsed = performance.now() - start;
    assert.ok(elapsed >= limit - 10 && elapsed < 5000, `stop took ${elapsed} ms`);
    assert.equal(server.requests.length, 1);
    const closed = await server.requests[0].closed;
    assert.ok(closed - start < 5000, 'the server saw the connection close');
  });
}

test('a processing answer accepts the graceful stop without polling', { timeout: 15000 }, async (t) => {
  const server = await transcriptServer(t, (res, req) => {
    res.end(JSON.stringify(req.method === 'POST'
      ? { status: 'processing', data: { output_url: '/result' } }
      : { success: true, data: {} }));
  });
  const live = transcriptService(() => server, 2000);
  await live.stopTranscript(await live.liveMic({}));
  assert.equal(server.requests.length, 1);
  const { method, path, body } = server.requests[0];
  assert.equal(method, 'POST');
  assert.equal(path, '/rtstream/mic/transcription');
  assert.deepEqual(JSON.parse(body), { action: 'stop', mode: 'graceful', engine: 'assemblyai' });
});

test('transcript stops keep the connection that read each stream across account changes', async (t) => {
  const answer = (res) => res.end('{}');
  const first = await transcriptServer(t, answer);
  const second = await transcriptServer(t, answer);
  let current = first;
  const live = transcriptService(() => current, 500);
  const oldStream = await live.liveMic({});
  current = second;
  const newStream = await live.liveMic({});
  await live.stopTranscript(oldStream);
  assert.equal(first.requests.length, 1);
  assert.equal(second.requests.length, 0);
  current = null;
  await live.stopTranscript(newStream);
  assert.equal(second.requests.length, 1);
});

test('each take keeps its recording and feedback while updates wait for both stop limits', { timeout: 15000 }, async (t) => {
  const x = liveFixture();
  const { engine, recorder, service, command } = x.f;
  t.after(() => engine.dispose());
  await command('configure', { sources: {}, autoTranscribe: false });
  async function finishTake(limit, begin) {
    const server = await transcriptServer(t, () => {});
    const live = transcriptService(() => server, limit);
    service.liveMic = live.liveMic;
    service.stopTranscript = live.stopTranscript;
    await begin();
    await x.time.advance(8000);
    x.say(SPEECH, 1, 7);
    await x.time.advance(1000);
    const start = performance.now();
    await command('stop');
    recorder.finish();
    await x.time.advance(20000);
    const { closed } = await server.firstRequest;
    return { start, limit, closed };
  }
  const first = await finishTake(200, x.begin);
  const second = await finishTake(2000, () => command('start'));
  const canUpdate = () => idle({
    state: engine.getState(), busy: engine.working(), windowsOpen: false, systemIdleSeconds: 3600,
  });
  assert.equal(x.reviews().length, 2);
  assert.equal(canUpdate(), false);
  assert.ok((await first.closed) - first.start >= first.limit - 10);
  await flush();
  assert.equal(canUpdate(), false, 'the second take still has time left');
  assert.ok((await second.closed) - second.start >= second.limit - 10);
  await flush();
  assert.equal(canUpdate(), true);
  const { phase, recordings } = engine.getState();
  assert.equal(phase, 'finished');
  assert.equal(recordings.length, 2);
  for (const record of recordings) {
    assert.ok(record.videoId);
    assert.equal(record.practice.goal, 'Talk practice in under two minutes');
    assert.equal(record.feedback.status, 'ready');
  }
});

test('changing account keeps your library as it was (1)', async (t) => {
  const cache = createRecordingCache();
  const x = liveFixture({ cache });
  const { engine, service, recorder, command, scopeId } = x.f;
  t.after(() => engine.dispose());
  await command('configure', { sources: {}, autoTranscribe: false });
  await x.begin();
  await x.time.advance(8000);
  x.say(SPEECH, 1, 7);
  await x.time.advance(1000);
  let attempts = 0;
  service.generateText = async () => {
    if (++attempts === 1) throw answers.operationFailed();
    return { checks: [] };
  };
  await command('stop');
  recorder.finish();
  await x.time.advance(4000);
  assert.equal(attempts, 1);
  assert.equal(engine.working(), true);
  engine.flush();
  const saved = cache.load(scopeId);
  const closed = deferred();
  recorder.shutdown = () => closed.promise;
  recorder.recover = async () => [];
  service.signInWithToken = async () => ({ scopeId: 'b'.repeat(64) });
  service.listRecordings = async () => [];
  service.reconcileRecording = async () => ({ reconciliationNeeded: true });
  engine.command('signInWithBrowser');
  await flush();
  assert.equal(engine.getState().account.status, 'checking');
  await x.time.advance(3000);
  assert.equal(attempts, 1);
  assert.equal(engine.working(), false);
  closed.resolve();
  await engine.whenIdle();
  assert.deepEqual(engine.getState().recordings, []);
  await command('signIn', { key: 'saved' });
  assert.deepEqual(engine.getState().recordings, saved);
  assert.deepEqual(cache.load(scopeId), saved);
});
