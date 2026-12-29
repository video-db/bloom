// The managed recorder adapter against a fake SDK client and a fake service: VideoDB
// authorises a recording before capture, the recorder sends it after Stop, and Record.md only
// ever deals in recording ids.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Channels, AudioChannel, VideoChannel } = require('videodb-capture');
const { createLocalRecorder } = require('../engine/videodb/local-recorder');
const { createVideoDBEngine } = require('../engine/videodb/engine');
const { createRecordingCache } = require('../engine/videodb/cache');
const { canSignOut } = require('../engine/videodb/model');

const { createFixture, deferred } = require('./helpers/fixture');
const { manualTime, socket } = require('./helpers/practice');

const flush = () => new Promise((resolve) => setImmediate(resolve));
const OWNER = `bloom-${'a'.repeat(24)}`;

class CaptureCommandError extends Error {
  constructor(code) {
    super(code);
    this.name = 'CaptureCommandError';
    this.code = code;
  }
}

function fixture({ managed = true, jobs = [], resolutions } = {}) {
  const calls = [];
  const waits = new Map(); // recordingId -> { resolve, reject }
  let serial = 0;
  let startError = null;
  let stopError = null;
  let client = null;
  class Client extends EventEmitter {
    constructor(options) {
      super();
      calls.push(['construct', options.apiUrl, options.clientName]);
      this.getRecorderToken = options.getRecorderToken;
      this.jobs = jobs;
      client = this;
    }
    async getCapabilities() {
      return { managedDeferredRecording: managed, ...(resolutions ? { resolutions } : {}) };
    }
    async listChannels() {
      const audio = (channelId, name) => new AudioChannel({ channelId, name, type: 'audio' });
      return new Channels(
        [audio('mic:usb', 'USB mic'), audio('mic:default', 'Default')],
        [new VideoChannel({ channelId: 'display:1', type: 'video', name: 'Built-in display' })],
        [audio('system_audio:default', 'System audio')],
      );
    }
    async getWindows() {
      return {
        supported: true,
        supportsDeferredWindow: true,
        supportsSwitchWindow: false,
        supportsPlaceholder: false,
        supportsSetWindowEnabled: false,
        supportsAddWindowMidRecording: false,
        windows: [
          {
            channelId: 'window:1',
            token: ['window', 1].join('-'),
            appName: 'Notes',
            title: 'Plan',
            bundleId: 'com.apple.Notes',
            width: 900,
            height: 600,
            isOnScreen: true,
          },
          {
            channelId: 'window:2',
            token: ['window', 2].join('-'),
            appName: 'Notes',
            title: '',
            bundleId: 'com.apple.Notes',
            width: 400,
            height: 300,
            isOnScreen: false,
          },
          {
            channelId: 'window:3',
            token: ['window', 3].join('-'),
            appName: 'Record.md',
            title: 'Record.md',
            bundleId: 'com.videodb.record-md',
            width: 1180,
            height: 760,
            isOnScreen: true,
          },
        ],
      };
    }
    async startRecording(options) {
      calls.push(['start', options]);
      if (startError) {
        const error = startError;
        startError = null;
        throw error;
      }
      return { recordingId: `rec-${++serial}`, mode: 'deferred' };
    }
    async stopRecording() {
      calls.push(['stop']);
      if (stopError) {
        const error = stopError;
        stopError = null;
        throw error;
      }
      return {
        recordingId: `rec-${serial}`,
        status: 'ready',
        durationSeconds: 12.5,
      };
    }
    async listRecordings({ owner }) {
      calls.push(['list', owner]);
      // SDK 0.4.3 ManagedRecording defaults for fields the scenario leaves unchanged.
      return this.jobs.filter((job) => job.owner === owner).map((job) => ({
        name: null, createdAt: 1000, durationSeconds: null, result: null,
        partial: false, partialReason: null, errorCode: null, retryable: false,
        ...job,
      }));
    }
    async relayRecording(options) {
      calls.push(['relay', options]);
      const job = this.jobs.find((j) => j.recordingId === options.recordingId);
      return job?.stage === 'complete'
        ? {
            recordingId: job.recordingId,
            status: 'complete',
            result: job.result,
          }
        : { recordingId: options.recordingId, status: 'accepted' };
    }
    waitForProcessing({ recordingId, sessionId }) {
      const key = recordingId || sessionId;
      calls.push(['wait', key]);
      return new Promise((resolve, reject) =>
        waits.set(key, { resolve, reject }),
      );
    }
    async startSession(options) {
      calls.push(['startSession', options]);
      return { sessionId: options.sessionId };
    }
    async stopSession() {
      calls.push(['stopSession']);
    }
    async pauseTracks(tracks) {
      calls.push(['pause', tracks]);
    }
    async resumeTracks(tracks) {
      calls.push(['resume', tracks]);
    }
    async shutdown(options) {
      calls.push(['shutdown', options]);
    }
  }
  let minted = 0;
  const service = {
    apiUrl: 'https://api.example.test',
    scopeId: 'a'.repeat(64),
    offline: false,
    cachedIdentity: () =>
      service.scopeId ? { scopeId: service.scopeId } : null,
    async recorderAuthorization({ owner, collectionId }) {
      if (service.offline) throw new Error('getaddrinfo ENOTFOUND');
      calls.push(['authorise', owner, collectionId]);
      return {
        token: `token-${++minted}`,
        collectionId: collectionId || 'collection-bloom',
      };
    },
  };
  const recorder = createLocalRecorder({
    CaptureClient: Client,
    service,
    permissionStatus: () => true,
  });
  const events = [];
  recorder.onEvent((name, payload) => events.push([name, payload]));
  return {
    recorder,
    service,
    calls,
    events,
    waits,
    client: () => client,
    named: (name) => calls.filter(([n]) => n === name),
    failStart(error) {
      startError = error;
    },
    failStop(error) {
      stopError = error;
    },
    // The recorder says VideoDB has the recording, as the SDK does: an event and the wait.
    complete(recordingId, videoId = `video-${recordingId}`) {
      const payload = { recordingId, owner: OWNER, result: { videoId } };
      client.emit('processing-complete', payload);
      waits.get(recordingId)?.resolve(payload);
    },
    fail(recordingId) {
      client.emit('processing-failed', {
        recordingId,
        owner: OWNER,
        errorCode: 'UPLOAD_FAILED',
      });
      waits.get(recordingId)?.reject(new CaptureCommandError('UPLOAD_FAILED'));
    },
  };
}
const channels = [
  { channelId: 'display:1', type: 'video', isPrimary: true, store: false },
  { channelId: 'mic:default', type: 'audio', store: false },
];

test('Start is authorised by VideoDB first; only the default sound sources are offered', async () => {
  const f = fixture();
  const found = await f.recorder.channels();
  assert.deepEqual(found.mics, [{ id: 'mic:default', name: 'Microphone' }]);
  const started = await f.recorder.start({
    sessionId: 'rec-a',
    channels,
    title: 'Demo',
  });
  assert.deepEqual(started, { recordingId: 'rec-1' });
  assert.deepEqual(f.named('construct'), [
    ['construct', 'https://api.example.test', 'record-md'],
  ]);
  assert.deepEqual(f.named('authorise'), [['authorise', OWNER, undefined]]);
  assert.deepEqual(f.named('start')[0][1], {
    live: false,
    owner: OWNER,
    collectionId: 'collection-bloom',
    uploadToken: 'token-1',
    name: 'Demo',
    channels: [
      { channelId: 'display:1', type: 'video' },
      { channelId: 'mic:default', type: 'audio' },
    ],
  });
});

test('1080p is asked for only from a recorder that offers it; 720p is never named', async () => {
  const start = async (options, resolution) => {
    const f = fixture(options);
    await f.recorder.channels();
    await f.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo', resolution });
    return f.named('start')[0][1].resolution;
  };
  assert.equal(await start({ resolutions: ['720p', '1080p'] }, '1080p'), '1080p');
  assert.equal(await start({ resolutions: ['720p', '1080p'] }, '720p'), undefined);
  // An older recorder says nothing about sizes and refuses a start that names one.
  assert.equal(await start({}, '1080p'), undefined);
});

test('a Start that cannot be authorised, or that the recorder refuses, is a plain no', async () => {
  const offline = fixture();
  offline.service.offline = true;
  await assert.rejects(
    offline.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' }),
    (error) =>
      error.refused === true && /Check your connection/.test(error.message),
  );
  assert.equal(offline.named('start').length, 0, 'nothing was captured');

  const outdated = fixture({ managed: false });
  await assert.rejects(
    outdated.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' }),
    { refused: true },
  );
  assert.equal(outdated.named('start').length, 0);

  const refused = fixture();
  refused.failStart(new CaptureCommandError('TARGET_NOT_FOUND'));
  await assert.rejects(
    refused.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' }),
    (error) =>
      error.refused === true && error.targetMissing && /no longer available/.test(error.message),
  );
  // Another app holds the recorder: a refusal that says so, cleared once it is free.
  const held = fixture();
  await held.recorder.channels();
  held.client().getCapabilities = async () => {
    throw Object.assign(new Error('already running'), { code: 'INSTANCE_ALREADY_RUNNING' });
  };
  await assert.rejects(
    held.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' }),
    (error) => error.refused === true && error.code === 'recorder-busy',
  );
  assert.equal(held.named('start').length, 0);
  // No answer at all is not a refusal: capture may have begun.
  const silent = fixture();
  silent.failStart(new Error('socket closed'));
  await assert.rejects(
    silent.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' }),
    (error) => error.refused === undefined,
  );

  const signedOut = fixture();
  signedOut.service.scopeId = null;
  await assert.rejects(
    signedOut.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' }),
    { code: 'signed-out' },
  );
});

test("VideoDB's plan limit and an empty balance are told apart from other refusals, for usage data only", async () => {
  // VideoDB refuses the recorder's authorisation: no credit (402), or the Free plan's limit.
  const answer = (status, body) =>
    Object.assign(new Error(`Error ${status}: ${body.message}`), {
      status,
      code: body.error_code,
      data: body,
      response: { status, data: body },
    });
  const cases = [
    [answer(402, { message: 'Insufficient credit. Add credits to continue.' }), 'insufficient-credit'],
    [answer(403, { error_code: 'usage_limit_reached', message: 'Add credits to record more.' }), 'plan-limit'],
    [answer(403, { message: 'This account cannot access that recording.' }), undefined],
  ];
  for (const [error, reason] of cases) {
    const f = fixture();
    await f.recorder.channels();
    f.service.recorderAuthorization = async () => {
      throw error;
    };
    await assert.rejects(
      f.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' }),
      (e) => e.refused === true && e.reason === reason && !/credit|plan/i.test(e.message),
    );
  }
  // The capture program passes VideoDB's refusal on as words only.
  const words = fixture();
  await words.recorder.channels();
  const refusal = new CaptureCommandError('SESSION_FAILED');
  refusal.message = 'Free plan includes 5 recordings. Add credits to record more.';
  words.failStart(refusal);
  await assert.rejects(
    words.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' }),
    (e) => e.refused === true && e.reason === 'plan-limit',
  );
  // A model the account may not use is not a recording refusal.
  const { refusalReason } = require('../engine/videodb/errors');
  assert.equal(refusalReason({ code: 'feature_requires_pro', data: { data: { feature: 'model' } } }), null);
  assert.equal(refusalReason({ code: 'feature_requires_pro', data: { data: { feature: 'clip_edit' } } }), 'plan-limit');
  assert.equal(refusalReason(new Error('getaddrinfo ENOTFOUND')), null);
});

test('after Stop the recorder sends the recording; Record.md only waits for the video', async () => {
  const f = fixture();
  await f.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' });
  await f.recorder.stop();
  assert.deepEqual(f.events.at(-1), [
    'local-recording-ready',
    {
      recordingId: 'rec-1',
      sessionId: 'rec-a',
      stage: 'processing',
      metadata: { duration_seconds: 12.5 },
    },
  ]);
  const waiting = f.recorder.wait({ sessionId: 'rec-a' });
  await flush();
  f.complete('rec-1');
  assert.deepEqual(await waiting, {
    recordingId: 'rec-1',
    sessionId: 'rec-a',
    result: { videoId: 'video-rec-1' },
  });
  assert.deepEqual(f.events.at(-1), [
    'processing-complete',
    {
      recordingId: 'rec-1',
      sessionId: 'rec-a',
      result: { videoId: 'video-rec-1' },
    },
  ]);
  assert.equal(f.named('relay').length, 0, 'Record.md sends nothing itself');
  assert.equal(
    JSON.stringify(f.events).includes('/'),
    false,
    'no path ever reaches the engine',
  );
});

test('the recorder gets a fresh token whenever it asks, for this account only', async () => {
  const f = fixture();
  await f.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' });
  const ask = f.client().getRecorderToken;
  const request = {
    recordingId: 'rec-1',
    owner: OWNER,
    collectionId: 'collection-then',
    purpose: 'recording-delivery',
    forceRefresh: true,
  };
  assert.equal(await ask(request), 'token-2');
  assert.equal(await ask(request), 'token-3');
  assert.deepEqual(f.named('authorise').at(-1), [
    'authorise',
    OWNER,
    'collection-then',
  ]);
  assert.equal(await ask({ ...request, owner: 'bloom-someone-else' }), null);
});

test('a recording that fails to reach VideoDB is reported, and handing it back sends it once', async () => {
  const f = fixture();
  await f.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' });
  await f.recorder.stop();
  const waiting = f.recorder.wait({ sessionId: 'rec-a' });
  await flush();
  f.fail('rec-1');
  await assert.rejects(waiting, { code: 'unavailable' });
  // Not final: the recorder still has it and can send it again.
  assert.deepEqual(f.events.at(-1), [
    'recording-relay-failed',
    { recordingId: 'rec-1', sessionId: 'rec-a', permanent: false },
  ]);
  f.client().jobs = [
    { recordingId: 'rec-1', owner: OWNER, stage: 'needs_recovery' },
  ];
  await f.recorder.relay('rec-1');
  const relayed = f.named('relay').at(-1)[1];
  assert.deepEqual(relayed, {
    recordingId: 'rec-1',
    owner: OWNER,
    uploadToken: 'token-2',
  });
  const again = f.recorder.wait({ recordingId: 'rec-1' });
  await flush();
  assert.equal(f.named('relay').length, 1, 'taken on once, not twice');
  f.complete('rec-1');
  assert.equal((await again).result.videoId, 'video-rec-1');
});

test('Recover says plainly when the recorder never had a recording, and never sends a finished one', async () => {
  const f = fixture({
    jobs: [
      {
        recordingId: 'rec-done',
        owner: OWNER,
        stage: 'complete',
        result: { videoId: 'video-done' },
      },
    ],
  });
  await assert.rejects(f.recorder.relay('from-2.3'), {
    code: 'not-found',
    message: /earlier version of the app/,
  });
  await f.recorder.relay('rec-done');
  assert.equal(f.named('relay').length, 0);
  assert.deepEqual(f.events.at(-1), [
    'processing-complete',
    {
      recordingId: 'rec-done',
      sessionId: undefined,
      result: { videoId: 'video-done' },
    },
  ]);
});

test('after a restart the recorder lists this account only, and an unfinished one is sent on', async () => {
  const job = (recordingId, stage, extra = {}) => ({
    recordingId,
    owner: OWNER,
    stage,
    durationSeconds: 9,
    ...extra,
  });
  const f = fixture({
    jobs: [
      job('rec-ready', 'ready'),
      job('rec-uploaded', 'uploaded'),
      job('rec-done', 'complete', { result: { videoId: 'video-done' } }),
      job('rec-broken', 'needs_recovery'),
      job('rec-cut', 'recording'),
      job('rec-dropped', 'discarded'),
      { ...job('rec-theirs', 'ready'), owner: 'bloom-someone-else' },
    ],
  });
  const found = await f.recorder.recover();
  assert.deepEqual(
    found.map(({ recordingId, stage }) => [recordingId, stage]),
    [
      ['rec-ready', 'processing'],
      ['rec-uploaded', 'processing'],
      ['rec-done', 'complete'],
      ['rec-broken', 'failed'],
      ['rec-cut', 'failed'],
    ],
  );
  assert.equal(found[2].result.videoId, 'video-done');
  assert.equal(f.named('relay').length, 0, 'listing sends nothing');
  // Waiting for one found after a restart hands it back to the recorder first.
  const waiting = f.recorder.wait({ recordingId: 'rec-ready' });
  await flush();
  await flush();
  assert.equal(f.named('relay').at(-1)[1].recordingId, 'rec-ready');
  f.complete('rec-ready');
  assert.equal((await waiting).result.videoId, 'video-rec-ready');
  // A finished one resolves at once; a broken one is not sent without Recover.
  assert.equal(
    (await f.recorder.wait({ recordingId: 'rec-done' })).result.videoId,
    'video-done',
  );
  await assert.rejects(f.recorder.wait({ recordingId: 'rec-broken' }), {
    code: 'unavailable',
  });
  assert.equal(f.named('relay').length, 1);
});

test('the recording being captured is never listed for recovery', async () => {
  const f = fixture();
  await f.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' });
  f.client().jobs = [
    { recordingId: 'rec-1', owner: OWNER, stage: 'recording' },
  ];
  assert.deepEqual(await f.recorder.recover(), []);
});

test('a capture that could not be finished ends Stop; one that may still run keeps Stop available', async () => {
  const f = fixture();
  await f.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' });
  f.failStop(new CaptureCommandError('FINALIZE_FAILED'));
  assert.equal(await f.recorder.stop(), undefined);
  f.client().jobs = [{ recordingId: 'rec-1', owner: OWNER, stage: 'failed' }];
  await assert.rejects(f.recorder.wait({ sessionId: 'rec-a' }), {
    code: 'unavailable',
  });

  const unsure = fixture();
  await unsure.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' });
  unsure.failStop(new Error('socket closed'));
  await assert.rejects(unsure.recorder.stop());
  // The recorder says nothing is being recorded, and Record.md knew of nothing either.
  const idle = fixture();
  idle.failStop(new Error('No managed recording is active'));
  assert.deepEqual(await idle.recorder.stop(), { nothing: true });
});

test('quitting finishes a capture first and never waits for a recording to reach VideoDB', async () => {
  const f = fixture();
  await f.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' });
  await f.recorder.pause(['screen']);
  assert.deepEqual(f.named('pause')[0][1], ['display:1']);
  await f.recorder.shutdown();
  assert.deepEqual(
    f.calls.slice(-3).map(([name]) => name),
    ['pause', 'stop', 'shutdown'],
  );
  assert.deepEqual(f.named('shutdown')[0][1], { waitForProcessing: false });
});

test("only windows that can be recorded are offered: on screen, and not Record.md's own", async () => {
  const f = fixture();
  assert.deepEqual(await f.recorder.windows(), {
    supported: true,
    windows: [
      { id: 'window:1', app: 'Notes', title: 'Plan', width: 900, height: 600 },
    ],
  });
});

test('the microphone is asked for by Record.md itself, and its answer is the status', async () => {
  const { createLocalRecorder } = require('../engine/videodb/local-recorder');
  const asked = [];
  const make = (answer) =>
    createLocalRecorder({
      CaptureClient: class extends EventEmitter {
        async requestPermission(kind) {
          asked.push(['recorder', kind]);
        }
      },
      service: { cachedIdentity: () => null },
      // macOS's own reading in this process still says "not asked" after the answer.
      permissionStatus: () => false,
      permissionDecided: () => false,
      askMicrophone: async () => {
        asked.push(['bloom', 'microphone']);
        return answer;
      },
    });
  const yes = make(true);
  const after = await yes.requestPermission('mic');
  assert.equal(after.mic, true);
  assert.equal(after.micDecided, true);
  assert.equal(yes.permissions().mic, true, 'and it stays so');
  const no = make(false);
  assert.equal((await no.requestPermission('mic')).mic, false);
  assert.deepEqual(
    asked,
    [
      ['bloom', 'microphone'],
      ['bloom', 'microphone'],
    ],
    'the recorder is never asked for the microphone',
  );
  // Screen Recording still goes through the recorder.
  await yes.requestPermission('screen');
  assert.deepEqual(asked.at(-1), ['recorder', 'screen-capture']);
});

test('the recorder’s progress reaches the engine, and a reopened Record.md sees it in the list', async () => {
  const f = fixture();
  await f.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' });
  await f.recorder.stop();
  f.client().emit('processing-progress', {
    recordingId: 'rec-1',
    owner: OWNER,
    percent: 43,
    etaSeconds: 120,
  });
  // Another account's recording says nothing here.
  f.client().emit('processing-progress', {
    recordingId: 'rec-x',
    owner: 'bloom-someone-else',
    percent: 10,
    etaSeconds: null,
  });
  assert.deepEqual(
    f.events.filter(([name]) => name === 'recording-progress'),
    [['recording-progress', { recordingId: 'rec-1', sessionId: 'rec-a', progress: 0.43 }]],
  );
  f.client().jobs = [
    {
      recordingId: 'rec-1',
      owner: OWNER,
      stage: 'uploaded',
      partial: false,
      partialReason: null,
      progress: { percent: 61, etaSeconds: null },
    },
  ];
  const [listed] = await f.recorder.recover();
  assert.equal(listed.stage, 'processing');
  assert.equal(listed.progress, 0.61);
});

test('only a delivery the recorder says it cannot retry is final', async () => {
  const f = fixture();
  await f.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' });
  await f.recorder.stop();
  f.client().emit('processing-failed', {
    recordingId: 'rec-1',
    owner: OWNER,
    errorCode: 'GONE',
    retryable: false,
  });
  assert.deepEqual(f.events.at(-1), [
    'recording-relay-failed',
    { recordingId: 'rec-1', sessionId: 'rec-a', permanent: true },
  ]);
});

test('a delivery the recorder is still retrying waits for a connection without Record.md stepping in', async () => {
  const f = fixture();
  await f.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' });
  await f.recorder.stop();
  f.client().emit('processing-failed', {
    recordingId: 'rec-1',
    owner: OWNER,
    errorCode: 'NETWORK',
    retryable: true,
    retrying: true,
  });
  assert.deepEqual(f.events.at(-1), [
    'recording-relay-failed',
    { recordingId: 'rec-1', sessionId: 'rec-a', permanent: false, retrying: true },
  ]);
  // Waiting to try again: no estimate, no progress shown.
  f.client().emit('processing-progress', {
    recordingId: 'rec-1', owner: OWNER, percent: 12, etaSeconds: null,
  });
  assert.equal(f.events.filter(([n]) => n === 'recording-progress').length, 0);
  f.client().jobs = [
    { recordingId: 'rec-1', owner: OWNER, stage: 'uploaded', partial: false, partialReason: null, progress: { percent: 12, etaSeconds: null } },
  ];
  assert.equal((await f.recorder.recover())[0].progress, undefined);
  // Moving again: a measured estimate brings the bar back.
  f.client().emit('processing-progress', {
    recordingId: 'rec-1', owner: OWNER, percent: 20, etaSeconds: 40,
  });
  assert.deepEqual(
    f.events.filter(([n]) => n === 'recording-progress').at(-1)[1].progress,
    0.2,
  );
});

test('Stop waits as long as the recorder may take to finish a long recording', () => {
  const { stopBudget } = require('../engine/videodb/local-recorder');
  assert.equal(stopBudget(60), 160000); // short: the recorder's 155 s floor and a margin
  assert.equal(stopBudget(3600), 940000); // an hour: 15 min + 30 s, and a margin
});

for (const live of [false, true]) {
  test(`engine Stop during ${live ? 'live capabilities' : 'managed authorisation'} prevents dispatch`, async (t) => {
    const f = createFixture();
    t.after(() => f.engine.dispose());
    await f.command('signIn', { key: 'synthetic-key' });
    const native = fixture();
    await native.recorder.channels();
    f.recorder.start = native.recorder.start;
    const wait = deferred();
    let entered = false;
    let liveStarts = 0;
    if (live) {
      await f.command('setPractice', { on: true });
      f.service.practiceSession = async () => ({
        collectionId: 'collection-1', captureSessionId: 'cap-1', token: 'client-token', socket: {},
      });
      native.client().getCapabilities = () => {
        entered = true;
        return wait.promise;
      };
      native.client().startSession = () => { liveStarts++; };
    } else {
      const authorise = native.service.recorderAuthorization;
      native.service.recorderAuthorization = async (options) => {
        entered = true;
        await wait.promise;
        return authorise(options);
      };
    }
    f.engine.command('start');
    await flush();
    assert.equal(entered, true);
    f.engine.command('stop');
    wait.resolve({ managedDeferredRecording: true });
    await f.engine.whenIdle();
    assert.equal(liveStarts, 0);
    assert.equal(native.named('start').length, 0);
    assert.equal(f.engine.getState().phase, 'idle');
    assert.equal(f.engine.getState().recordings.length, 0);
    if (!live) {
      await f.command('start');
      assert.equal(native.named('start').length, 1);
      assert.equal(f.engine.getState().phase, 'recording');
    }
  });
}

test('lookup tables retire completed and permanently failed takes, keep retryable ones, and clear on sign-out', async () => {
  const f = fixture();
  f.service.clientToken = (owner) => (owner ? 'live-token' : null);

  // 1. Repeated completed managed sessions: terminal event before waiter finishes.
  await f.recorder.start({ sessionId: 'sess-1', channels, title: 'One' });
  await f.recorder.stop();
  const wait1 = f.recorder.wait({ sessionId: 'sess-1' });
  await flush();
  f.complete('rec-1', 'vid-1');
  assert.equal((await wait1).result.videoId, 'vid-1');
  await assert.rejects(f.recorder.wait({ sessionId: 'sess-1' }), { code: 'not-found' });
  const eventsBeforeRetired = f.events.length;
  f.client().emit('processing-failed', { recordingId: 'rec-1', owner: OWNER, retryable: false });
  assert.equal(f.events.length, eventsBeforeRetired);

  // 2. Managed session where waiter resolves before terminal event: event still gets sessionId, then retires.
  await f.recorder.start({ sessionId: 'sess-2', channels, title: 'Two' });
  await f.recorder.stop();
  const wait2 = f.recorder.wait({ sessionId: 'sess-2' });
  await flush();
  f.waits.get('rec-2').resolve({ recordingId: 'rec-2', result: { videoId: 'vid-2' } });
  assert.equal((await wait2).sessionId, 'sess-2');
  f.client().emit('processing-complete', { recordingId: 'rec-2', owner: OWNER, result: { videoId: 'vid-2' } });
  assert.deepEqual(f.events.at(-1), [
    'processing-complete',
    { recordingId: 'rec-2', sessionId: 'sess-2', result: { videoId: 'vid-2' } },
  ]);
  await assert.rejects(f.recorder.wait({ sessionId: 'sess-2' }), { code: 'not-found' });

  // 3. Practice live session: retires both sessions and practice lookups after event and waiter.
  await f.recorder.start({
    sessionId: 'sess-live',
    channels,
    live: { captureSessionId: 'cap-1', token: 'tok-1' },
  });
  await f.recorder.stop();
  const waitLive = f.recorder.wait({ sessionId: 'sess-live' });
  await flush();
  f.client().emit('local-recording-ready', { sessionId: 'cap-1', recordingId: 'rec-live' });
  f.client().emit('processing-complete', {
    recordingId: 'rec-live',
    sessionId: 'cap-1',
    result: { videoId: 'vid-live' },
  });
  // Still waiting on waitForProcessing; token lookup remains active until the waiter finishes.
  assert.equal(await f.client().getRecorderToken({ sessionId: 'cap-1' }), 'live-token');
  f.waits.get('cap-1').resolve({ recordingId: 'rec-live', result: { videoId: 'vid-live' } });
  assert.equal((await waitLive).sessionId, 'sess-live');
  assert.equal(await f.client().getRecorderToken({ sessionId: 'cap-1' }), null);
  await assert.rejects(f.recorder.wait({ sessionId: 'sess-live' }), { code: 'not-found' });

  // 4. Retryable failure retains lookup mappings until retry succeeds.
  await f.recorder.start({ sessionId: 'sess-retry', channels, title: 'Retry' });
  await f.recorder.stop();
  const waitRetry = f.recorder.wait({ sessionId: 'sess-retry' });
  await flush();
  f.fail('rec-3');
  await assert.rejects(waitRetry, { code: 'unavailable' });
  f.client().jobs = [{ recordingId: 'rec-3', owner: OWNER, stage: 'needs_recovery' }];
  await f.recorder.relay('rec-3');
  const waitRetry2 = f.recorder.wait({ sessionId: 'sess-retry' });
  await flush();
  f.complete('rec-3', 'vid-3');
  assert.deepEqual(await waitRetry2, {
    recordingId: 'rec-3',
    sessionId: 'sess-retry',
    result: { videoId: 'vid-3' },
  });
  await assert.rejects(f.recorder.wait({ sessionId: 'sess-retry' }), { code: 'not-found' });

  // 5. Permanent failure without an active waiter retires immediately.
  await f.recorder.start({ sessionId: 'sess-perm', channels, title: 'Perm' });
  await f.recorder.stop();
  f.client().emit('processing-failed', { recordingId: 'rec-4', owner: OWNER, retryable: false });
  await assert.rejects(f.recorder.wait({ sessionId: 'sess-perm' }), { code: 'not-found' });

  // 6. Sign-out (shutdown) clears remaining active/retryable entries.
  await f.recorder.start({ sessionId: 'sess-signout', channels, title: 'Leaving' });
  await f.recorder.stop();
  const waitLeaving = f.recorder.wait({ sessionId: 'sess-signout' });
  await flush();
  f.fail('rec-5');
  await assert.rejects(waitLeaving, { code: 'unavailable' });
  await f.recorder.start({
    sessionId: 'sess-live-2',
    channels,
    live: { captureSessionId: 'cap-2', token: 'tok-2' },
  });
  await f.recorder.stop();
  await f.recorder.shutdown();
  await assert.rejects(f.recorder.wait({ sessionId: 'sess-signout' }), { code: 'not-found' });
  await assert.rejects(f.recorder.wait({ sessionId: 'sess-live-2' }), { code: 'not-found' });
  await f.recorder.channels();
  assert.equal(await f.client().getRecorderToken({ sessionId: 'cap-2' }), null);
});

function createPracticeRecoveryHarness({ withRecordingId }) {
  const time = manualTime();
  const base = createFixture();
  const waits = new Map();
  let currentScope = null;
  let client = null;
  class Client extends EventEmitter {
    constructor(options) {
      super();
      this.getRecorderToken = options.getRecorderToken;
      client = this;
    }
    async getCapabilities() {
      return { managedDeferredRecording: true };
    }
    async listChannels() {
      const audio = (channelId, name) => new AudioChannel({ channelId, name, type: 'audio' });
      return new Channels(
        [audio('mic:default', 'Default')],
        [new VideoChannel({ channelId: 'display:1', type: 'video', name: 'Built-in display' })],
        [],
      );
    }
    async listRecordings() {
      return [];
    }
    async startSession(options) {
      return {
        sessionId: options.sessionId,
        ...(withRecordingId ? { recordingId: 'rec-live-1' } : {}),
      };
    }
    async stopSession() {}
    waitForProcessing({ recordingId, sessionId }) {
      const key = recordingId || sessionId;
      return new Promise((resolve, reject) => waits.set(key, { resolve, reject }));
    }
    async shutdown() {
      for (const [key, wait] of waits) {
        wait.reject(new Error('Recorder exited before processing completed'));
        waits.delete(key);
      }
    }
  }
  const scopes = {
    'key-a': 'a'.repeat(64),
    'key-b': 'b'.repeat(64),
  };
  const service = {
    ...base.service,
    apiUrl: 'https://api.example.test',
    cachedIdentity: () => (currentScope ? { scopeId: currentScope } : null),
    signIn: async (key) => {
      currentScope = scopes[key] || scopes['key-a'];
      return { scopeId: currentScope };
    },
    signOut() {
      currentScope = null;
    },
    clientToken: (owner) => (owner ? `client-token-${owner}` : null),
    recorderAuthorization: async () => ({ token: 'upload-tok', collectionId: 'collection-1' }),
    practiceSession: async () => ({
      collectionId: 'collection-1',
      captureSessionId: 'cap-1',
      token: 'client-token',
      socket: socket(),
    }),
    listRecordings: async () => [],
    getPlayback: async (id) => ({
      id,
      title: 'Practice take',
      duration: 12,
      streamUrl: `https://stream.example/${id}.m3u8`,
      playerUrl: `https://player.example/${id}`,
    }),
  };
  const recorder = createLocalRecorder({
    CaptureClient: Client,
    service,
    permissionStatus: () => true,
  });
  const engine = createVideoDBEngine({
    service,
    recorder,
    cache: createRecordingCache(),
    autoRestore: false,
    practiceOptions: { clock: time.clock, timers: time.timers },
    saveDelayMs: 0,
  });
  async function command(name, args = {}) {
    engine.command(name, args);
    await engine.whenIdle();
  }
  return { engine, recorder, command, waits, client: () => client };
}

for (const withRecordingId of [false, true]) {
  test(`retryable AI Assist upload recovers after sign-out and same-account sign-in (${withRecordingId ? 'with' : 'without'} recordingId at start)`, async (t) => {
    const h = createPracticeRecoveryHarness({ withRecordingId });
    t.after(() => h.engine.dispose());

    await h.command('signIn', { key: 'key-a' });
    await h.command('setPractice', { on: true });
    await h.command('start');
    await h.command('stop');
    await flush();

    // Token refresh / delivery fails retryably while waiting for a connection.
    const waitKey = withRecordingId ? 'rec-live-1' : 'cap-1';
    h.client().emit('recording-token-error', {
      ...(withRecordingId ? { recordingId: 'rec-live-1' } : {}),
      sessionId: 'cap-1',
      retryable: true,
    });
    h.waits.get(waitKey)?.reject(new CaptureCommandError('TOKEN_FAILED'));
    await flush();
    assert.equal(canSignOut(h.engine.getState()), true);

    await h.command('signOut');
    assert.equal(h.engine.getState().account.status, 'signed-out');

    await h.command('signIn', { key: 'key-a' });
    assert.equal(h.engine.getState().account.status, 'signed-in');

    await flush(); // account recovery runs in the background
    const restored = h.engine.getState().recordings[0];
    assert.equal(restored.status, 'processing');
    assert.equal(restored.jobStage, 'waiting-connection');

    // SDK asks for a fresh client token for the retained practice take and then finishes it.
    assert.equal(
      await h.client().getRecorderToken({ sessionId: 'cap-1' }),
      `client-token-bloom-${'a'.repeat(24)}`,
    );
    h.client().emit('processing-complete', {
      recordingId: 'rec-live-1',
      sessionId: 'cap-1',
      result: { videoId: 'video-live-1' },
    });
    await flush();
    await h.engine.whenIdle();
    await flush();

    const record = h.engine.getState().recordings[0];
    assert.equal(record.status, 'ready');
    assert.equal(record.videoId, 'video-live-1');
  });
}

test('a change of connection blocks stale callbacks even before the next restore', async () => {
  const f = fixture();
  let connected = f.service.scopeId;
  f.service.activeScope = () => connected;
  let requests = 0;
  f.service.clientToken = async () => {
    requests++;
    return 'live-token';
  };
  const take = { sessionId: 'cap-1', recordingId: 'rec-live' };
  f.recorder.restore([{ sessionId: 'take', captureSessionId: take.sessionId, recordingId: take.recordingId }]);
  await f.recorder.channels();
  const client = f.client();
  const pending = client.getRecorderToken(take);
  connected = 'b'.repeat(64);
  assert.equal(await pending, null);
  assert.equal(await client.getRecorderToken(take), null);
  assert.equal(requests, 1);
  client.emit('processing-complete', take);
  client.emit('recording-failed', { recordingId: take.recordingId });
  assert.deepEqual(f.events, []);
  f.recorder.restore([]);
  await assert.rejects(f.recorder.wait({ sessionId: 'take' }), { code: 'not-found' });
});

for (const { direct, withRecordingId } of [
  { direct: false, withRecordingId: false },
  { direct: true, withRecordingId: false },
  { direct: true, withRecordingId: true },
]) {
  const how = direct ? 'directly' : 'after sign-out';
  test(`AI Assist isolates retained sessions when switching accounts ${how} (${withRecordingId ? 'with' : 'without'} recordingId)`, async (t) => {
    const h = createPracticeRecoveryHarness({ withRecordingId });
    t.after(() => h.engine.dispose());

    await h.command('signIn', { key: 'key-a' });
    await h.command('setPractice', { on: true });
    await h.command('start');
    await h.command('stop');
    await flush();

    const session = { sessionId: 'cap-1' };
    const take = { ...session, recordingId: 'rec-live-1' };
    h.client().emit('recording-token-error', { ...(withRecordingId ? take : session), retryable: true });
    const waitKey = withRecordingId ? take.recordingId : session.sessionId;
    h.waits.get(waitKey).reject(new CaptureCommandError('TOKEN_FAILED'));
    await flush();

    await h.command('signOut');
    if (direct) {
      await h.command('signIn', { key: 'key-a' });
      assert.equal(await h.client().getRecorderToken(session), `client-token-bloom-${'a'.repeat(24)}`);
    }
    await h.command('signIn', { key: 'key-b' });
    assert.equal(h.engine.getState().account.status, 'signed-in');
    assert.equal(await h.client().getRecorderToken(session), null);

    const events = [];
    h.recorder.onEvent((name) => events.push(name));
    h.client().emit('recording-live', session);
    h.client().emit('local-recording-ready', take);
    h.client().emit('processing-progress', { ...take, percent: 50 });
    h.client().emit('recording-token-error', { recordingId: take.recordingId, retryable: true });
    h.client().emit('processing-complete', { ...take, result: { videoId: 'video-live-1' } });
    await flush();
    await h.engine.whenIdle();

    assert.deepEqual(events, []);
    assert.deepEqual(h.engine.getState().recordings, []);
  });
}

for (const during of [false, true]) {
  test(`managed token refresh stops when accounts change ${during ? 'during' : 'before'} authorisation`, async () => {
    const f = fixture();
    await f.recorder.start({ sessionId: 'rec-a', channels, title: 'Demo' });
    const entered = Promise.withResolvers();
    const reply = Promise.withResolvers();
    let calls = 0;
    f.service.recorderAuthorization = ({ current }) => {
      calls++;
      entered.resolve(current);
      return reply.promise;
    };
    const pending = f.client().getRecorderToken({ owner: OWNER, collectionId: 'collection-then' });
    const current = during && await entered.promise;
    f.service.scopeId = 'b'.repeat(64);
    reply.resolve({ token: 'late' });
    const token = await pending;
    assert.equal(calls, Number(during));
    assert.equal(token, null);
    if (during) assert.equal(current(), false);
  });
}

test('manual retry of a restored live take uses a fresh session token without a managed owner', async () => {
  const f = fixture();
  const take = { sessionId: 'take', recordingId: 'rec', captureSessionId: 'live' };
  f.recorder.restore([take]);
  f.service.clientToken = async (owner, current) => {
    assert.equal(owner, OWNER);
    assert.equal(current(), true);
    return 'fresh';
  };
  await f.recorder.relay(take.recordingId, take.sessionId);
  assert.deepEqual(f.named('relay'), [['relay', { recordingId: 'rec', uploadToken: 'fresh' }]]);
  assert.equal(f.named('list').length, 0);
});

async function reopen(t, live, status) {
  const { newRecord } = require('../engine/videodb/model');
  const { ServiceError } = require('../engine/videodb/errors');
  const saved = 'a'.repeat(64);
  const other = 'b'.repeat(64);
  const record = {
    ...newRecord({ id: 'draft', sessionId: 'session', title: 'Unfinished demo' }),
    recordingId: 'rec',
    jobStage: 'sending',
    ...(live ? { captureSessionId: 'take' } : {}),
  };
  const cache = createRecordingCache();
  cache.save(saved, [record]);
  const job = { recordingId: 'rec', ...(live ? { sessionId: 'take' } : { owner: OWNER }) };
  const f = fixture({ jobs: live ? [] : [{ ...job, stage: 'ready' }] });
  const base = createFixture();
  t.after(() => base.engine.dispose());
  let active = null;
  const connect = async (choice) => {
    if (choice === 'refused') throw new ServiceError('authentication', 'Try again.');
    active = choice === 'other' ? other : saved;
    return { scopeId: active };
  };
  Object.assign(f.service, base.service, {
    cachedIdentity: () => ({ scopeId: saved }),
    activeScope: () => active,
    async restore() {
      throw new ServiceError(status === 'invalid' ? 'authentication' : 'network', 'Try again.');
    },
    signIn: connect,
    signInWithToken: ({ userId }) => connect(userId),
    clientToken(owner) {
      f.calls.push(['authorise', owner]);
      return 'approved';
    },
    getPlayback: async () => ({ title: record.title, streamUrl: 'https://stream.example/demo' }),
  });
  let browser;
  const engine = createVideoDBEngine({
    service: f.service, recorder: f.recorder, cache,
    beforeLibrary: async () => {},
    browserSignIn: {
      available: () => true,
      pending: () => !!browser,
      start: () => (browser = deferred()).promise,
      cancel() {
        browser?.reject(Object.assign(new ServiceError('cancelled', 'Cancelled.'), { browser: true }));
        browser = null;
      },
    },
  });
  t.after(() => engine.dispose());
  await engine.ready;
  const state = engine.getState;
  assert.equal(state().account.status, status);
  assert.equal(state().pending[0].status, 'processing');
  async function signIn(method, choice) {
    if (method === 'browser') {
      engine.command('signInWithBrowser');
      if (choice === 'cancel') engine.command('cancelSignIn');
      else {
        browser?.resolve({ userId: choice });
        browser = null;
      }
    } else engine.command('signIn', { key: choice });
    await engine.whenIdle();
    await flush();
  }
  async function finish() {
    assert.equal(active, saved);
    assert.equal(state().account.status, 'signed-in');
    assert.equal(state().pending[0].id, record.id);
    assert.ok(await f.client().getRecorderToken(job));
    if (live) f.client().emit('processing-complete', { ...job, result: { videoId: 'video' } });
    else {
      assert.equal(f.named('relay').at(-1)[1].owner, OWNER);
      f.complete(job.recordingId);
    }
    await flush();
    assert.equal(state().recordings[0].id, record.id);
    assert.equal(state().recordings[0].status, 'ready');
    assert.equal(state().pending.length, 0);
  }
  async function visitOther(method) {
    const { panel } = await import('../ui/panel/panel.js');
    const before = f.calls.length;
    const states = [];
    engine.onState((s) => {
      if (active === other && s.account.status === 'signed-in') states.push(s);
    });
    await signIn(method, 'other');
    assert.equal(active, other);
    assert.equal(await f.client().getRecorderToken(job), null);
    f.client().emit('processing-complete', { ...job, result: { videoId: 'video' } });
    await flush();
    assert.deepEqual(f.calls.slice(before).filter(([name]) => ['authorise', 'relay'].includes(name)), []);
    assert.ok(states.length);
    for (const s of states) {
      assert.deepEqual(s.recordings, []);
      assert.deepEqual(s.pending, []);
      assert.deepEqual(s.recent, []);
      assert.equal(s.sessionId, null);
      assert.equal(s.result, null);
      assert.equal(s.phase, 'idle');
      assert.doesNotMatch(panel(s), /Unfinished demo/);
    }
    assert.equal(cache.load(saved)[0].id, record.id);
  }
  return { ...f, job, engine, state, signIn, finish, visitOther };
}

for (const live of [false, true]) {
  const kind = live ? 'an AI Assist take' : 'a recording';

  test(`Try again resumes ${kind} after starting offline`, async (t) => {
    const h = await reopen(t, live, 'offline');
    h.service.restore = () => h.service.signIn('saved');
    h.engine.command('checkConnection');
    await h.engine.whenIdle();
    await flush();
    await h.finish();
  });

  for (const status of ['invalid', 'offline']) {
    for (const method of ['browser', 'key']) {
      test(`signing in again by ${method} resumes ${kind} after reopening (${status})`, async (t) => {
        const h = await reopen(t, live, status);
        const before = h.state();
        const { connect } = await import('../ui/onboarding/views.js');
        const { panel } = await import('../ui/panel/panel.js');
        assert.match(connect(before, {}), /data-act="(browser|retry)">/);
        assert.match(panel(before), /data-(ui="open-onboarding"|command="checkConnection")>/);
        await h.signIn(method, method === 'browser' ? 'cancel' : 'refused');
        assert.equal(h.state().problem.kind, method === 'browser' ? 'cancelled' : 'authentication');
        assert.deepEqual(h.state().account, before.account);
        assert.deepEqual(h.state().recordings, before.recordings);
        assert.equal(h.client(), null);
        await h.signIn(method, 'saved');
        await h.finish();
      });

      test(`an unfinished ${live ? 'AI Assist take' : 'recording'} waits for its own account (${method}, ${status})`, async (t) => {
        const h = await reopen(t, live, status);
        await h.visitOther(method);
        await h.signIn(method, 'saved');
        await h.finish();
      });
    }
  }

  test(`${kind} resumes after signing in again while the recorder is running`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
    const h = await reopen(t, live, 'invalid');
    await h.signIn('key', 'saved');
    assert.equal(h.state().account.status, 'signed-in');
    const first = h.client();
    const oldWait = h.waits.get(h.job.recordingId);
    first.emit('processing-progress', { ...h.job, percent: 20 });
    for (const method of ['browser', 'key']) {
      await h.signIn(method, 'other');
      assert.equal(h.state().problem.kind, 'busy');
    }
    h.engine.command('signOut');
    await h.engine.whenIdle();
    assert.equal(h.state().account.status, 'signed-in');
    first.emit('recording-token-error', { ...h.job, retryable: true });
    await h.signIn('key', 'refused');
    assert.equal(h.state().account.status, 'invalid');
    first.emit('processing-progress', { ...h.job, percent: 30 });
    assert.equal(h.state().pending[0].status, 'processing');
    const closing = deferred();
    const closed = deferred();
    first.shutdown = () => {
      closing.resolve();
      return closed.promise;
    };
    const visit = h.visitOther('browser');
    await closing.promise;
    assert.equal(h.state().account.status, 'checking');
    assert.equal(await first.getRecorderToken(h.job), null);
    first.emit('processing-progress', { ...h.job, percent: 80 });
    first.emit('processing-complete', { ...h.job, result: { videoId: 'done' } });
    await flush();
    assert.deepEqual(h.state().recordings, []);
    assert.equal(h.client(), first);
    closed.resolve();
    await visit;
    const calls = h.calls.length;
    t.mock.timers.tick(61000);
    await flush();
    assert.equal(h.calls.length, calls);
    await h.signIn('key', 'saved');
    assert.equal(await first.getRecorderToken(h.job), null);
    if (!live) {
      assert.notEqual(h.waits.get(h.job.recordingId), oldWait);
      oldWait.resolve({ ...h.job, result: { videoId: 'earlier' } });
      await flush();
      assert.equal(h.state().pending[0].id, 'draft');
      const lists = h.named('list').length;
      t.mock.timers.tick(3000);
      await flush();
      assert.ok(h.named('list').length > lists);
    }
    await h.finish();
  });
}

for (const action of ['wait', 'relay']) {
  test(`recovery carries on after signing in again (${action})`, async () => {
    const f = fixture({ jobs: [{ recordingId: 'rec', owner: OWNER, stage: 'ready' }] });
    const answer = deferred();
    f.service.recorderAuthorization = () => answer.promise;
    const task = action === 'wait' ? f.recorder.wait({ recordingId: 'rec' }) : f.recorder.relay('rec');
    await flush();
    f.service.scopeId = 'b'.repeat(64);
    f.recorder.restore([]);
    answer.resolve({ token: 'approved' });
    await flush();
    assert.deepEqual(f.named('relay'), []);
    assert.deepEqual(f.named('wait'), []);
    await task;
  });
}

const minute = 60 * 1000;
const day = 24 * 60 * minute;

async function waitingTake(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  const h = await reopen(t, true, 'invalid');
  await h.signIn('key', 'saved');
  async function tick(ms) {
    t.mock.timers.tick(ms);
    await flush();
  }
  return { ...h, tick, take: () => h.state().recordings[0] };
}

test('a waiting take keeps its deadline and the recorder is ready when sign-out is refused', async (t) => {
  const { ServiceError } = require('../engine/videodb/errors');
  const h = await waitingTake(t);
  const first = h.client();
  const deadline = h.take().liveWaitUntil;
  await h.tick(day / 2);
  const message = 'Finish or reconcile pending work before signing out.';
  let stopped;
  h.service.signOut = () => {
    stopped = h.named('shutdown').length;
    throw new ServiceError('busy', message);
  };
  const order = [];
  for (const name of ['restore', 'channels', 'recover']) {
    const work = h.recorder[name].bind(h.recorder);
    h.recorder[name] = (...args) => {
      order.push(name);
      return work(...args);
    };
  }
  h.engine.command('signOut');
  await h.engine.whenIdle();
  await flush();
  assert.equal(stopped, 1);
  assert.equal(h.state().account.status, 'signed-in');
  assert.equal(h.state().problem.message, message);
  assert.deepEqual(order, ['restore', 'channels', 'recover']);
  assert.notEqual(h.client(), first);
  assert.equal(h.state().recorder.status, 'ready');
  assert.ok(await h.client().getRecorderToken(h.job));
  assert.equal(h.take().liveWaitUntil, deadline);
  await h.tick(day / 2 - 1);
  assert.equal(h.take().jobStage, 'waiting-connection');
  await h.tick(2);
  assert.equal(h.take().jobStage, 'failed');
});

async function refusedSignOut(t, held) {
  const { ServiceError } = require('../engine/videodb/errors');
  const h = await waitingTake(t);
  const message = 'Finish or reconcile pending work before signing out.';
  h.service.signOut = () => { throw new ServiceError('busy', message); };
  const list = deferred();
  const original = h.recorder[held].bind(h.recorder);
  let asked = false;
  h.recorder[held] = () => {
    asked = true;
    h.recorder[held] = original;
    return list.promise;
  };
  h.engine.command('signOut');
  await flush();
  assert.equal(asked, true);
  assert.equal(h.state().problem?.message, message);
  await h.engine.whenIdle();
  return { ...h, list, message };
}

test('a refused sign-out stays visible while the recorder checks saved recordings', async (t) => {
  const h = await refusedSignOut(t, 'recover');
  h.list.reject(new Error('Offline'));
  await flush();
  assert.equal(h.state().problem.message, h.message);
  assert.equal(h.state().recorder.status, 'ready');
  await h.finish();
});

test('a refused sign-out stays visible when a display is unavailable', async (t) => {
  const h = await refusedSignOut(t, 'channels');
  h.list.resolve({ displays: [], mics: [], systemAudio: [] });
  await flush();
  assert.equal(h.state().recorder.status, 'failed');
  assert.equal(h.state().problem.message, h.message);
});

test('a refused sign-out lets the same account reconnect with its current displays', async (t) => {
  const h = await refusedSignOut(t, 'channels');
  await h.signIn('key', 'saved');
  assert.equal(h.state().recorder.status, 'ready');
  h.list.resolve({ displays: [], mics: [], systemAudio: [] });
  await flush();
  assert.equal(h.state().recorder.status, 'ready');
  assert.equal(h.state().problem, null);
  await h.finish();
});

for (const action of ['changing accounts', 'quitting']) {
  for (const held of ['channels', 'recover']) {
    const what = held === 'channels' ? 'displays' : 'recordings';
    test(`a refused sign-out leaves the old ${what} behind when ${action}`, async (t) => {
      const h = await refusedSignOut(t, held);
      if (action === 'changing accounts') await h.signIn('key', 'other');
      else await h.engine.shutdown();
      const before = h.state();
      const lists = h.named('list').length;
      h.list.resolve(held === 'channels'
        ? { displays: [], mics: [], systemAudio: [] }
        : [{ recordingId: 'old', stage: 'processing' }]);
      await flush();
      assert.deepEqual(h.state(), before);
      assert.equal(h.named('list').length, lists);
    });
  }
}

// Let a change of account continue between the engine's last stop and the
// lifecycle receiving its answer. Both channel discovery and recovery can
// start the recorder in that interval.
for (const step of ['shutdown', 'listRecordings']) {
  for (const system of [false, true]) {
    test(`a late recorder after ${step} ends before ${system ? 'system exit' : 'usage and update on quiet quit'}`, async (t) => {
      const { createLifecycle } = require('../main/lifecycle');
      const h = await waitingTake(t);
      const gate = deferred();
      const target = step === 'shutdown' ? h.recorder : h.service;
      const work = target[step].bind(target);
      target[step] = async (...args) => {
        target[step] = work;
        const result = await work(...args);
        await gate.promise;
        return result;
      };
      const signIn = h.signIn('key', 'other');
      await flush();
      assert.equal(target[step], work);
      const earlier = h.client();
      const order = [];
      const stop = h.engine.shutdown;
      h.engine.shutdown = async (options) => {
        const result = await stop(options);
        gate.resolve();
        await signIn;
        h.client().binaryManager = { kill: () => order.push('kill') };
        return result;
      };
      const updater = {
        hasUpdate: () => true,
        applyOnQuit: async () => { order.push('update'); },
        stop() {},
      };
      const lifecycle = createLifecycle({
        app: { quit() {}, exit: () => order.push('exit') },
        getEngine: () => h.engine,
        getUpdater: () => updater,
        flushUsage: () => { order.push('usage'); },
        dispose: () => { order.push('dispose'); h.engine.dispose(); },
      });
      if (system) await lifecycle.signal('SIGTERM');
      else {
        lifecycle.beforeQuit({ preventDefault() {} });
        await signIn;
        await flush();
        assert.ok(lifecycle.isQuitting());
        lifecycle.willQuit({ preventDefault() {} });
      }
      assert.notEqual(h.client(), earlier, 'a recorder started after shutdown');
      assert.deepEqual(order, system ? ['kill', 'dispose', 'exit'] : ['kill', 'usage', 'update']);
      assert.equal(h.service.activeScope(), 'b'.repeat(64));
      assert.equal(await h.client().getRecorderToken(h.job), null);
      await assert.rejects(h.recorder.channels(), { code: 'cancelled' });
    });
  }
}

test('a normal quit never stops the same recorder twice', async (t) => {
  const { createLifecycle } = require('../main/lifecycle');
  const h = await waitingTake(t);
  let kills = 0;
  h.client().binaryManager = { kill: () => kills++ };
  const lifecycle = createLifecycle({ app: { quit() {} }, getEngine: () => h.engine });
  lifecycle.beforeQuit({ preventDefault() {} });
  await flush();
  assert.ok(lifecycle.isQuitting());
  lifecycle.willQuit();
  assert.equal(h.named('shutdown').length, 1);
  assert.equal(kills, 0);
});

test('a second shutdown shares the first stop and the hung recorder can still be ended', async () => {
  const h = fixture();
  await h.recorder.channels();
  const gate = deferred();
  let stops = 0;
  let kills = 0;
  h.client().shutdown = () => ++stops === 1 ? gate.promise : Promise.reject(new Error('already stopping'));
  h.client().binaryManager = { kill: () => kills++ };
  const first = h.recorder.shutdown();
  const second = h.recorder.shutdown();
  const done = Promise.allSettled([first, second]);
  await flush();
  h.recorder.abandon();
  gate.resolve();
  await done;
  assert.equal(kills, 1);
  assert.equal(stops, 1);
  assert.equal(first, second);
  await assert.rejects(h.recorder.channels(), { code: 'cancelled' });
});
