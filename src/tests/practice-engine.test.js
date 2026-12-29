const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createFixture, flush } = require('./helpers/fixture');
const { manualTime, socket } = require('./helpers/practice');
const { titleFrom } = require('../engine/videodb/practice');
const { windowSystem, tipsWouldBeRecorded } = require('../main/window-system');
const { modelRefusedAtOnce } = require('./helpers/videodb-answers');

function practiceFixture({ review = { checks: [] }, tip = { tip: '', checks: [] }, failText = false, platform = 'darwin' } = {}) {
  const time = manualTime();
  const system = windowSystem({ platform, env: {} });
  const f = createFixture({
    practiceOptions: { clock: time.clock, timers: time.timers },
    tipsHidden: (state) => tipsWouldBeRecorded(state, system),
  });
  const transcript = socket();
  const prompts = [];
  Object.assign(f.service, {
    async practiceSession({ endUserId, title }) {
      f.calls.push(['practiceSession', endUserId, title]);
      return { collectionId: 'collection-1', captureSessionId: 'cap-1', token: 'client-token', socket: socket() };
    },
    async liveMic() {
      return { id: 'rts-mic' };
    },
    async transcribe(stream) {
      f.calls.push(['transcribe', stream.id]);
      return transcript;
    },
    async stopTranscript() {},
    closeSocket: (ws) => ws?.close?.(),
    async generateText(prompt, options) {
      prompts.push({ prompt, options });
      if (failText) throw Object.assign(new Error('Insufficient credit'), { status: 402 });
      return options.model === 'pro' ? review : tip;
    },
  });
  f.recorder.ownerName = () => 'bloom-owner';
  const at = (seconds) => (time.now() / 1000 - 0) + seconds;
  return { f, time, transcript, prompts, at };
}

const line = (text, start, end) => ({ channel: 'transcript', data: { text, is_final: true, start, end } });

test('a goal becomes a short title', () => {
  assert.equal(titleFrom('A 60-second launch intro for YouTube. Hook in 10 seconds.'), 'A 60-second launch intro for YouTube.');
  assert.equal(titleFrom('x'.repeat(100)).length, 78);
  assert.equal(titleFrom(''), '');
});

test('a practice take records as a live session, gives tips, and feedback after Stop', async (t) => {
  const { f, time, transcript, prompts } = practiceFixture();
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  // Two displays: tips beside the control are not recorded.
  f.engine.getState().channels.displays.length === 1 &&
    (await (async () => {
      const channels = await f.recorder.channels();
      channels.displays.push({ id: 'display:2', name: 'Studio Display' });
      f.recorder.channels = async () => channels;
      await f.command('refreshSources');
    })());
  await f.command('setPractice', { on: true });
  await f.command('setPracticeGoal', { text: 'A 60-second intro. No filler words.' });
  await f.command('start');
  const start = f.calls.find(([name]) => name === 'start')[1];
  assert.deepEqual(start.live.captureSessionId, 'cap-1');
  assert.equal(start.title, 'A 60-second intro.');
  assert.deepEqual(f.calls.find(([n]) => n === 'practiceSession').slice(1), ['bloom-owner', 'A 60-second intro.']);
  await time.advance(10);
  assert.equal(f.engine.getState().coach.status, 'live');
  const base = time.now() / 1000;
  transcript.say(line('So um this is um the um intro to our product', base + 1, base + 5));
  await time.advance(6000);
  const coach = f.engine.getState().coach;
  assert.equal(coach.readings.fillers.total, 3);
  assert.equal(coach.tip?.kind, 'fillers');
  assert.equal(coach.fresh, true);
  await f.command('seenCoach');
  assert.equal(f.engine.getState().coach.fresh, false);
  await time.advance(8000);
  assert.equal(f.engine.getState().coach.tip, null, 'a tip goes after a few seconds');
  await f.command('showLastTip');
  assert.equal(f.engine.getState().coach.tip.kind, 'fillers');
  await f.command('muteCoach', { value: true });
  assert.equal(f.engine.getState().coach.tip, null);
  f.engine.command('stop');
  await time.advance(5000);
  await f.engine.whenIdle();
  await time.advance(10);
  const record = f.engine.getState().recordings[0];
  assert.equal(record.practice.goal, 'A 60-second intro. No filler words.');
  assert.equal(record.captureSessionId, 'cap-1');
  assert.equal(record.feedback.status, 'ready');
  assert.equal(record.feedback.fillers.total, 3);
  assert.equal(f.engine.getState().coach, null);
  assert(!JSON.stringify(prompts).includes('client-token'));
});

test('on one display recorded whole, tips show where the card is kept out of the recording', async () => {
  for (const platform of ['darwin', 'win32']) {
    const { f, time, transcript } = practiceFixture({ platform });
    try {
      await f.command('signIn', { key: 'synthetic-key' });
      assert.equal(f.engine.getState().channels.displays.length, 1);
      await f.command('setPractice', { on: true });
      await f.command('setPracticeGoal', { text: 'Talk practice' });
      await f.command('start');
      await time.advance(10);
      assert.equal(f.engine.getState().coach.status, 'live', platform);
      const base = time.now() / 1000;
      transcript.say(line('um um um so this is um it', base + 1, base + 3));
      await time.advance(6000);
      assert.equal(f.engine.getState().coach.tip?.kind, 'fillers', platform);
    } finally {
      f.engine.dispose();
    }
  }
});

test('on Linux, on one display recorded whole, tips stay hidden; feedback still comes', async (t) => {
  const { f, time, transcript } = practiceFixture({ platform: 'linux' });
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  assert.equal(f.engine.getState().channels.displays.length, 1);
  await f.command('setPractice', { on: true });
  await f.command('setPracticeGoal', { text: 'Talk practice' });
  await f.command('start');
  await time.advance(10);
  assert.equal(f.engine.getState().coach.status, 'hidden');
  const base = time.now() / 1000;
  transcript.say(line('um um um so this is it', base + 1, base + 3));
  await time.advance(6000);
  assert.equal(f.engine.getState().coach.tip, null);
  f.engine.command('stop');
  await time.advance(5000);
  await f.engine.whenIdle();
  await time.advance(10);
  assert.equal(f.engine.getState().recordings[0].feedback.status, 'ready');
});

test('a refused live session leaves nothing behind and says so', async (t) => {
  const { f } = practiceFixture();
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  f.service.practiceSession = async () => {
    const { ServiceError } = require('../engine/videodb/errors');
    throw new ServiceError('credits', 'Your VideoDB account has no credit left.');
  };
  await f.command('setPractice', { on: true });
  await f.command('start');
  const state = f.engine.getState();
  assert.equal(state.phase, 'idle');
  assert.equal(state.recordings.length, 0);
  assert.equal(state.problem.kind, 'credits');
  assert(!f.calls.some(([name]) => name === 'start'));
});

test('Record another take starts again with the same goal', async (t) => {
  const { f, time } = practiceFixture();
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('setPractice', { on: true });
  await f.command('setPracticeGoal', { text: 'Pitch in 90 seconds' });
  await f.command('start');
  f.engine.command('stop');
  await time.advance(5000);
  await f.engine.whenIdle();
  f.recorder.finish();
  await flush();
  const first = f.engine.getState().recordings[0];
  await f.command('setPracticeGoal', { text: 'something else' });
  await f.command('setPractice', { on: false });
  f.engine.command('recordAnotherTake', { id: first.id });
  await time.advance(10);
  await f.engine.whenIdle();
  const starts = f.calls.filter(([name]) => name === 'start');
  assert.equal(starts.length, 2);
  assert.equal(starts[1][1].title, 'Pitch in 90 seconds');
  assert.equal(f.engine.getState().practice.goal, 'Pitch in 90 seconds');
});

test('a take started within seconds of Stop keeps its coach when the last one finishes', async (t) => {
  const { f, time } = practiceFixture();
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('setPractice', { on: true });
  await f.command('setPracticeGoal', { text: 'Pitch in 90 seconds' });
  await f.command('start');
  await time.advance(10);
  assert.ok(f.engine.getState().coach);
  await f.command('stop');
  await time.advance(10);
  assert.notEqual(f.engine.getState().phase, 'recording');
  // The last take's final lines are still coming in (4 s) when the next one starts.
  await f.command('start');
  await time.advance(10);
  assert.equal(f.engine.getState().phase, 'recording');
  const coach = f.engine.getState().coach;
  assert.ok(coach, 'the new take has its coach');
  await time.advance(5000);
  assert.deepEqual(f.engine.getState().coach?.goal, coach.goal, 'and keeps it after the last take finished');
  assert.ok(f.engine.getState().coach);
  // Its own Stop still clears it.
  await f.command('stop');
  await time.advance(5000);
  await f.engine.whenIdle();
  await time.advance(10);
  assert.equal(f.engine.getState().coach, null);
});

test('a practice take whose recording ends without Stop is finished once, with what was heard', async (t) => {
  for (const lose of ['recorder exits', 'local recording fails']) {
    const { f, time, transcript, prompts } = practiceFixture();
    try {
      await f.command('signIn', { key: 'synthetic-key' });
      await f.command('setPractice', { on: true });
      await f.command('setPracticeGoal', { text: 'Talk practice' });
      await f.command('start');
      await time.advance(10);
      assert.equal(f.engine.getState().coach.status, 'live', lose);
      const base = time.now() / 1000;
      transcript.say(line('So this is the intro to our product and what it does for you and your team every single day of the week', base + 1, base + 5));
      await time.advance(3000);
      const session = f.engine.getState().sessionId;
      if (lose === 'recorder exits') f.recorder.emit('error', {});
      else f.recorder.emit('local-recording-failed', { sessionId: session });
      await time.advance(5000);
      await f.engine.whenIdle();
      await time.advance(10);
      const state = f.engine.getState();
      assert.equal(state.phase, 'stopped', lose);
      assert.equal(state.coach, null, `${lose}: the tips end`);
      assert.equal(transcript.closed, true, `${lose}: the live transcript is closed`);
      assert.equal(state.recordings[0].feedback.status, 'ready', lose);
      const reviews = () => prompts.filter(({ options }) => options.model === 'pro').length;
      assert.equal(reviews(), 1, lose);
      // Stop afterwards does not finish it again.
      f.engine.command('stop');
      await time.advance(5000);
      await f.engine.whenIdle();
      await time.advance(10);
      assert.equal(reviews(), 1, `${lose}: reviewed once`);
    } finally {
      f.engine.dispose();
    }
  }
});

test('a discarded practice take is not sent for the paid review', async (t) => {
  const { f, time, transcript, prompts } = practiceFixture();
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('setPractice', { on: true });
  await f.command('setPracticeGoal', { text: 'Talk practice' });
  await f.command('start');
  await time.advance(10);
  const base = time.now() / 1000;
  transcript.say(line('So this is the intro to our product and what it does for you and your team every single day of the week', base + 1, base + 5));
  await time.advance(3000);
  f.engine.command('discardRecording');
  await time.advance(5000);
  await f.engine.whenIdle();
  await time.advance(10);
  assert.equal(prompts.filter(({ options }) => options.model === 'pro').length, 0);
  const record = f.engine.getState().recordings[0];
  assert.ok(Number.isFinite(record.discardedAt));
  assert.equal(record.feedback.status, 'ready', 'the rules still give feedback, if it is restored');
  assert.equal(f.engine.getState().coach, null);
});

test('a practice take still being sent is not marked failed when the next recording starts', async (t) => {
  const { f, time } = practiceFixture();
  t.after(() => f.engine.dispose());
  // As the recorder does: a take is a live session with no owner, so listing by owner leaves it out.
  const takes = new Set();
  const start = f.recorder.start.bind(f.recorder);
  f.recorder.start = async (args) => {
    if (args.live) takes.add(args.sessionId);
    return start(args);
  };
  // The poll for recordings the recorder holds runs every 3 s; on fake timers, so the test
  // does not wait 3 s for it.
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  let looked = 0;
  f.recorder.recover = async () => (looked++, f.recorder.jobs.filter((job) => !takes.has(job.sessionId)));
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('setPractice', { on: true });
  await f.command('setPracticeGoal', { text: 'Pitch in 90 seconds' });
  await f.command('start');
  const first = f.engine.getState().sessionId;
  f.engine.command('discardRecording');
  await time.advance(5000);
  await f.engine.whenIdle();
  await f.command('start');
  const before = looked;
  t.mock.timers.tick(3100);
  for (let i = 0; i < 5; i++) await flush();
  assert.ok(looked > before, 'the poll looked');
  const take = () => f.engine.getState().recordings.find((r) => r.sessionId === first);
  assert.notEqual(take().status, 'error', 'still being sent');
  f.recorder.finish(first);
  for (let i = 0; i < 5; i++) await flush();
  assert.equal(take().status, 'ready');
});

test('AI Assist waits for sign-in and checks its arguments', async (t) => {
  const { f } = practiceFixture();
  t.after(() => f.engine.dispose());
  await f.command('configure', { sources: {}, practiceGoal: 'Saved goal' });
  assert.equal(f.engine.getState().practice.goal, '');
  assert.equal(f.engine.command('setPracticeGoal', { text: 'x'.repeat(501) }), false);
  assert.equal(f.engine.command('setPractice', { on: 'yes' }), false);
  assert.equal(f.engine.command('recordAnotherTake', { id: '' }), false);
});

test('a practice take keeps its goal and feedback after a restart, but not feedback still being made', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createRecordingCache } = require('../engine/videodb/cache');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-cache-'));
  try {
    const file = path.join(dir, 'library.json');
    const scope = 'b'.repeat(64);
    const base = { sessionId: 's', title: 'Take', duration: 10, marks: [], status: 'ready' };
    createRecordingCache(file).save(scope, [
      { ...base, id: 'one', practice: { goal: 'Pitch' }, captureSessionId: 'cap-1', feedback: { status: 'ready', met: 1, total: 2 } },
      { ...base, id: 'two', practice: { goal: 'Pitch' }, feedback: { status: 'pending', goal: 'Pitch' } },
    ]);
    const [one, two] = createRecordingCache(file).load(scope);
    assert.deepEqual(one.practice, { goal: 'Pitch' });
    assert.equal(one.captureSessionId, 'cap-1');
    assert.equal(one.feedback.met, 1);
    assert.equal(two.feedback.status, 'failed', 'feedback left unfinished is not shown as still coming');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the review falls back to the standard model when VideoDB refuses the larger one, with no length limit', async (t) => {
  const { f, time, transcript, prompts } = practiceFixture({
    review: { checks: [{ label: 'Under one minute', status: 'met', detail: 'Ended at 0:40.', quote: '', at: 40 }] },
  });
  t.after(() => f.engine.dispose());
  const generate = f.service.generateText;
  const asked = [];
  f.service.generateText = async (prompt, options) => {
    asked.push(options);
    // A free account: VideoDB refuses the larger model by its code.
    if (options.model === 'pro') throw modelRefusedAtOnce();
    // The standard model answers the review as the larger one would have.
    return generate(prompt, { ...options, model: /Review the whole take/.test(prompt) ? 'pro' : options.model });
  };
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('setPractice', { on: true });
  await f.command('setPracticeGoal', { text: 'Talk practice in under one minute' });
  await f.command('start');
  await time.advance(10);
  const base = time.now() / 1000;
  transcript.say(line('this is a practice take with enough words in it to be reviewed by the coach after the take has stopped today', base + 1, base + 9));
  await time.advance(3000);
  f.engine.command('stop');
  await time.advance(5000);
  await f.engine.whenIdle();
  await time.advance(10);
  assert.deepEqual(asked.slice(-2).map((o) => o.model), ['pro', 'basic']);
  assert(asked.at(-1).timeoutMs >= 60000, 'a review may take longer than other requests');
  assert.deepEqual(asked.slice(-2).map((o) => o.maxTokens), [undefined, undefined], 'a limit can leave the larger model no room to answer');
  assert(prompts.length);
  const feedback = f.engine.getState().recordings[0].feedback;
  assert.equal(feedback.status, 'ready');
  // The review's length check gives way to the counted one.
  assert.deepEqual(feedback.checks.map((c) => c.label), ['Keep it to 60 seconds', 'Few filler words']);
});

test('Stop during Practice setup cancels capture and removes the placeholder', async (t) => {
  const { f } = practiceFixture();
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('setPractice', { on: true });
  const prepare = f.service.practiceSession;
  f.service.practiceSession = (options) => {
    f.engine.command('stop');
    return prepare(options);
  };
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'idle');
  assert.equal(f.engine.getState().recordings.length, 0);
  assert(!f.calls.some(([name]) => name === 'start'));
});

for (const route of ['recordTake', 'recordAnotherTake']) {
  for (const audio of [false, true]) {
    test(`${route} restores audio defaults (enabled: ${audio}) after a finished recording`, async (t) => {
      const { f, time } = practiceFixture();
      t.after(() => f.engine.dispose());
      await f.command('signIn', { key: 'synthetic-key' });
      await f.command('configure', { sources: { mic: audio, systemAudio: audio } });
      for (const key of ['mic', 'systemAudio'])
        await f.command('setSource', { key, value: !audio });
      await f.command('setPractice', { on: true });
      await f.command('setPracticeGoal', { text: 'Talk practice' });
      await f.command('start');
      f.engine.command('stop');
      await time.advance(5000);
      await f.engine.whenIdle();
      f.recorder.finish();
      await flush();
      const { phase, recordings } = f.engine.getState();
      assert.equal(phase, 'finished');
      await f.command('setPractice', { on: false });
      const id = recordings[0].id;
      await f.command(route, route === 'recordTake' ? { id, from: 2 } : { id });
      const tracks = f.calls.filter(([name]) => name === 'start')
        .map(([, args]) => args.channels.map((c) => c.channelId));
      const display = ['display:1'];
      const all = [...display, 'mic:1', 'system_audio:1'];
      assert.deepEqual(tracks, audio ? [display, all] : [all, display]);
    });
  }
}

test('Stop waits at most ten seconds for the live transcript to stop before collecting final lines', async (t) => {
  const { f, time, transcript } = practiceFixture();
  t.after(() => f.engine.dispose());
  f.service.stopTranscript = () => new Promise(() => {});
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('setPractice', { on: true });
  await f.command('start');
  await time.advance(10);
  assert.equal(f.engine.getState().coach.status, 'live');
  f.engine.command('stop');
  await time.advance(13999); // ten seconds plus four for final lines
  assert.equal(transcript.closed, false);
  await time.advance(1);
  assert.equal(transcript.closed, true);
  assert.equal(f.engine.getState().coach, null);
});

test('a take finishing after sign-out keeps its goal and feedback, and tips end at sign-out', async (t) => {
  const { f, time, transcript } = practiceFixture();
  t.after(() => f.engine.dispose());
  await f.command('signInWithBrowser');
  await f.command('setPractice', { on: true });
  await f.command('setPracticeGoal', { text: 'Pitch' });
  await f.command('start');
  await time.advance(10);
  const base = time.now() / 1000;
  transcript.say(line('So um this is um the um intro to our product', base + 1, base + 5));
  await time.advance(6000);
  assert.ok(f.engine.getState().coach.tip);
  await f.command('stop');
  f.recorder.finish();
  await time.advance(10);
  assert.ok(f.engine.getState().coach);
  await f.command('signOut');
  assert.equal(f.engine.getState().account.status, 'signed-out');
  await f.command('showLastTip');
  assert.equal(f.engine.getState().coach, null);
  await time.advance(5000);
  await f.command('signInWithBrowser');
  const record = f.engine.getState().recordings.find((r) => r.practice);
  assert.equal(record.practice.goal, 'Pitch');
  assert.equal(record.feedback.goal, 'Pitch');
  assert.equal(record.feedback.status, 'ready');
  assert.equal(record.feedback.fillers.total, 3);
});
