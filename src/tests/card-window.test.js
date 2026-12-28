// The corner card after Stop: where it goes, what it says, and when it goes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCardWindow, cardBounds, CARD, PAD } = require('../main/card-window');

const flush = () => new Promise((resolve) => setImmediate(resolve));

function fakeWindow() {
  const w = {
    destroyed: false,
    shown: false,
    sent: [],
    calls: [],
    isDestroyed: () => w.destroyed,
    destroy() {
      w.destroyed = true;
    },
    setBounds: (b) => (w.bounds = b),
    showInactive: () => (w.shown = true),
    setAlwaysOnTop: (...a) => w.calls.push(['alwaysOnTop', ...a]),
    setVisibleOnAllWorkspaces: () => {},
    setContentProtection: (on) => w.calls.push(['protected', on]),
    webContents: { send: (channel, payload) => w.sent.push([channel, payload]) },
  };
  return w;
}

function setup({ recordings, phase = 'saving', camera = null, still = async () => null, confirmDelete = async () => true, sayCopied = false, copyLink } = {}) {
  let state = {
    phase,
    account: { status: 'signed-in' },
    sources: { screen: 'display:2', window: '' },
    recordings,
  };
  const windows = [];
  const did = [];
  const timers = [];
  const displays = [
    { id: 1, workArea: { x: 0, y: 0, width: 1440, height: 900 } },
    { id: 2, workArea: { x: 1440, y: 25, width: 1920, height: 1055 } },
  ];
  const card = createCardWindow({
    screen: {
      getAllDisplays: () => displays,
      getDisplayNearestPoint: () => displays[0],
      getCursorScreenPoint: () => ({ x: 10, y: 10 }),
    },
    surface: (name, options) => {
      const w = fakeWindow();
      w.name = name;
      w.options = options;
      windows.push(w);
      return w;
    },
    getState: () => state,
    isQuitting: () => false,
    camera: () => camera,
    still,
    copyLink: copyLink || (async (id) => {
      const r = state.recordings.find((x) => x.id === id);
      if (r?.status !== 'ready') return false;
      did.push(['copy', id]);
      // The app says the link was copied, and that state reaches the card at once.
      if (sayCopied) card.sync(state);
      return true;
    }),
    openRecording: (id, mode) => did.push(['open', id, mode]),
    confirmDelete,
    deleteRecording: (id) => did.push(['delete', id]),
    timers: {
      setTimeout: (fn, ms) => timers.push({ fn, ms }) && timers.length,
      clearTimeout: () => {},
    },
  });
  return {
    card,
    windows,
    did,
    timers,
    set(patch) {
      state = { ...state, ...patch };
      card.sync(state);
    },
  };
}

const processing = { id: 'r1', title: 'Coupon code', duration: 102, status: 'processing', jobStage: 'sending', progress: 0.43 };
const ready = { ...processing, status: 'ready', jobStage: 'complete', progress: null, videoId: 'v1', playerUrl: 'https://p/1' };

test('the card sits bottom-left of the screen that was recorded, out of recordings, never focused', async () => {
  const pic = 'data:image/png;base64,AAAA';
  const { card, windows } = setup({ recordings: [processing], still: async () => pic });
  card.show('r1');
  const [w] = windows;
  assert.equal(w.name, 'card');
  assert.equal(w.options.focusable, false);
  assert.equal(w.options.alwaysOnTop, true);
  assert.deepEqual(w.calls.find(([k]) => k === 'protected'), ['protected', true]);
  assert.equal(w.shown, true);
  assert.deepEqual(w.bounds, {
    x: 1440 + 18 - PAD,
    y: 25 + 1055 - 18 - CARD.height - PAD,
    width: CARD.width + PAD * 2,
    height: CARD.height + PAD * 2,
  });
  await flush();
  const last = w.sent.at(-1)[1].card;
  assert.equal(last.picture, pic);
  assert.equal(last.ready, false);
  assert.equal(last.progress, 0.43);
});

test('it keeps clear of the camera picture', () => {
  const area = { x: 0, y: 0, width: 1440, height: 900 };
  const camera = { x: 24, y: 676, width: 200, height: 200 };
  assert.equal(cardBounds(area, camera).x, 24 + 200 + 12 - PAD);
  assert.equal(cardBounds(area, { x: 1000, y: 20, width: 200, height: 200 }).x, 18 - PAD);
});

test('Copy when ready copies the moment the recording is ready; it goes two minutes later', async () => {
  const { card, windows, did, timers, set } = setup({ recordings: [processing] });
  card.show('r1');
  card.act('copy');
  assert.equal(windows[0].sent.at(-1)[1].card.armed, true);
  assert.deepEqual(did, []);
  set({ phase: 'finished', recordings: [ready] });
  assert.deepEqual(did, [['copy', 'r1']]);
  await flush();
  const shown = windows[0].sent.at(-1)[1].card;
  assert.equal(shown.copied, true);
  assert.equal(shown.ready, true);
  const gone = timers.find((t) => t.ms === 120000);
  assert.ok(gone, 'a two-minute timer once ready');
  gone.fn();
  assert.equal(windows[0].destroyed, true);
  assert.equal(card.showingFor('r1'), false);
});

test('Open and Make open the recording and the card goes; Make waits for ready', () => {
  let s = setup({ recordings: [processing] });
  s.card.show('r1');
  s.card.act('make');
  assert.deepEqual(s.did, []);
  s.card.act('open');
  assert.deepEqual(s.did, [['open', 'r1', 'watch']]);
  assert.equal(s.windows[0].destroyed, true);
  s = setup({ recordings: [ready], phase: 'finished' });
  s.card.show('r1');
  s.card.act('make');
  assert.deepEqual(s.did, [['open', 'r1', 'make']]);
});

test('Delete asks, then deletes; close, a new recording or a deleted recording take the card away', async () => {
  let s = setup({ recordings: [ready], phase: 'finished' });
  s.card.show('r1');
  await s.card.act('delete');
  assert.deepEqual(s.did, [['delete', 'r1']]);
  assert.equal(s.windows[0].destroyed, true);
  for (const change of [
    (x) => x.card.act('close'),
    (x) => x.set({ phase: 'recording' }),
    // A Stop the recorder did not confirm: capture may still be running (CAPTURING_PHASES).
    (x) => x.set({ phase: 'stopped' }),
    (x) => x.set({ recordings: [] }),
    (x) => x.set({ account: { status: 'signed-out' } }),
  ]) {
    s = setup({ recordings: [processing] });
    s.card.show('r1');
    change(s);
    assert.equal(s.windows[0].destroyed, true);
    assert.deepEqual(s.card.view(), { card: null });
  }
});

test('the card draws its recording and nothing else of the account', async () => {
  const { card } = setup({ recordings: [{ ...ready, transcript: 'secret words', summary: {} }] });
  card.show('r1');
  const { card: shown } = card.view();
  assert.deepEqual(Object.keys(shown).sort(), [
    'armed', 'copied', 'duration', 'id', 'jobStage', 'picture', 'progress', 'ready', 'status', 'title', 'videoId',
  ]);
  const { cornerCard } = await import('../ui/card/card.js');
  const html = cornerCard({ card: shown });
  for (const text of ['Copy link', 'Open', 'Make', 'Delete…', 'Ready to play', '1:42'])
    assert.ok(html.includes(text), text);
  const busy = cornerCard({ card: { ...shown, ready: false, status: 'processing', jobStage: 'sending', progress: 0.43, videoId: null } });
  assert.match(busy, /Copy when ready/);
  assert.match(busy, /Processing 43%/);
  assert.match(busy, /data-card="make" disabled/);
  assert.match(busy, /data-card="delete" disabled/);
  assert.doesNotMatch(busy, /upload|retry/i);
});

test('the corner card never shows a discarded recording', () => {

  let state = {
    phase: 'finished',
    account: { status: 'signed-in' },
    recordings: [{ id: 'r1', title: 'Take', status: 'processing', discardedAt: Date.now() }],
  };
  let made = 0;
  const card = createCardWindow({
    screen: { getAllDisplays: () => [], getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }), getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    surface: () => { made += 1; throw new Error('no window for a discarded recording'); },
    getState: () => state,
    isQuitting: () => false,
  });
  card.show('r1');
  assert.equal(made, 0);
  assert.equal(card.view().card, null);
});

test('Delete pressed twice asks once; answered after another card shows, it leaves that card up', async () => {
  let answer;
  let asked = 0;
  const confirmDelete = () => {
    asked++;
    return new Promise((resolve) => (answer = resolve));
  };
  const other = { ...ready, id: 'r2', videoId: 'v2' };
  const s = setup({ recordings: [ready, other], phase: 'finished', confirmDelete });
  s.card.show('r1');
  const first = s.card.act('delete');
  s.card.act('delete');
  assert.equal(asked, 1);
  s.card.show('r2');
  answer(true);
  await first;
  assert.deepEqual(s.did, [['delete', 'r1']]);
  assert.equal(s.card.showingFor('r2'), true);
});

test('the card goes two minutes after processing ends, whether or not there is a link to copy yet', () => {
  // VideoDB has a stream but no player link yet: the card has nothing to wait for.
  const noLink = { ...ready, playerUrl: null };
  let s = setup({ recordings: [processing], sayCopied: true });
  s.card.show('r1');
  s.card.act('copy'); // Copy when ready
  s.set({ phase: 'finished', recordings: [noLink] });
  const gone = s.timers.find((t) => t.ms === 120000);
  assert.ok(gone, 'the card goes by itself');
  assert.deepEqual(s.did, [], 'nothing to copy yet');
  // The link arrives: it is copied then, and the card keeps its time.
  s.set({ recordings: [ready] });
  assert.deepEqual(s.did, [['copy', 'r1']], 'once');
  assert.equal(s.timers.filter((t) => t.ms === 120000).length, 1);
  gone.fn();
  assert.equal(s.windows[0].destroyed, true);
  // A recording that could not be processed: the card goes too; the library keeps it.
  s = setup({ recordings: [processing] });
  s.card.show('r1');
  s.set({ phase: 'idle', recordings: [{ ...processing, status: 'error', jobStage: 'failed' }] });
  s.timers.find((t) => t.ms === 120000).fn();
  assert.equal(s.windows[0].destroyed, true);
  assert.equal(s.card.showingFor('r1'), false);
});

test('a pending or failed clipboard write cannot mark a replacement card copied', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const { card } = setup({ recordings: [ready], copyLink: () => promise });
  card.show('r1');
  const pending = card.act('copy');
  assert.equal(card.view().card.copied, false);
  card.show('r1');
  resolve(true);
  await pending;
  assert.equal(card.view().card.copied, false);

  const failed = setup({ recordings: [ready], copyLink: async () => false });
  failed.card.show('r1');
  await failed.card.act('copy');
  assert.equal(failed.card.view().card.copied, false);
});
