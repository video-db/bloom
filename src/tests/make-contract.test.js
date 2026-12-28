// Make's window and the engine work some things out each on their own side: the window is ES
// modules in a sandbox, the engine CommonJS, so they cannot share a file. These tests hold
// each pair to the same answers: the smallest hidden part, what counts as a change, the
// version's length and moments, when Start is offered, and a joined take's transcript.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validCommand } = require('../engine/videodb/validate');
const focus = require('../engine/videodb/focus');
const { checkPlan, checkCurrent } = require('../engine/videodb/agent');
const { plan, remap, chaptersFor, storedVersions, CARD_SECONDS } = require('../engine/videodb/make');
const { changesSomething, before, REFUSED } = require('../engine/videodb/make-commands');
const editing = require('../engine/videodb/editing');
const model = require('../engine/videodb/model');
const { createTakes } = require('../engine/videodb/takes');
const { createFixture, flush } = require('./helpers/fixture');

const ui = {
  crop: () => import('../ui/workspace/crop-drag.js'),
  make: () => import('../ui/workspace/make.js'),
  versions: () => import('../ui/workspace/versions.js'),
  tray: () => import('../ui/panel/tray-states.js'),
};
const fresh = { silences: false, subtitles: false, title: false, chapters: false };
const hideArgs = (box) => ({ id: 'r-1', ...fresh, hides: [{ from: 1, to: 3, box }] });
// A box from its left and top edges and its size, as the window stores one.
const boxOf = (left, top, w, h) => ({ left, top, right: 1 - left - w, bottom: 1 - top - h });

async function recorded(t) {
  const f = createFixture();
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('start');
  f.advance(10000);
  await f.command('stop');
  f.recorder.finish();
  await flush();
  await f.engine.whenIdle();
  await flush();
  const record = () => f.engine.getState().recordings[0];
  await f.command('openRecording', { id: record().id });
  return { ...f, record };
}
const asked = (f) => f.calls.filter(([n]) => n === 'makeVersion');

// ---- the smallest hidden part ----

test('the window, the Agent and the engine take the same smallest hidden part', async () => {
  const { MIN_HIDE } = await ui.crop();
  assert.equal(MIN_HIDE, focus.MIN_HIDE);
  // A 6 %-wide email field: refused before, when a hidden part had to be a tenth.
  assert.equal(validCommand('makeVersion', hideArgs(boxOf(0.4, 0.2, 0.06, 0.04))), true);
  // Exactly the smallest, worked out in floating point as the window and the Agent do.
  assert.equal(validCommand('makeVersion', hideArgs(boxOf(0.37, 0.61, MIN_HIDE, MIN_HIDE))), true);
  assert.equal(validCommand('makeVersion', hideArgs(boxOf(0.4, 0.2, 0.02, 0.1))), false);
  assert.equal(validCommand('makeVersion', hideArgs(boxOf(0.4, 0.2, 0.1, 0.02))), false);
  // Look's crop still leaves at least a tenth.
  assert.equal(
    validCommand('makeVersion', { id: 'r-1', ...fresh, crop: boxOf(0.4, 0.2, 0.06, 0.5) }),
    false,
  );
  // The Agent offers nothing smaller and nothing larger is dropped.
  const current = checkCurrent({}, 'Demo');
  const planned = checkPlan(
    {
      hides: [
        { from: 1, to: 3, box: [0.4, 0.2, 0.4 + MIN_HIDE, 0.2 + MIN_HIDE] },
        { from: 1, to: 3, box: [0.4, 0.2, 0.42, 0.3] },
      ],
    },
    10,
    current,
  );
  assert.equal(planned.hides.length, 1);
  const [x0, y0, x1, y1] = planned.hides[0].box;
  assert.equal(
    validCommand('makeVersion', hideArgs({ top: y0, left: x0, right: 1 - x1, bottom: 1 - y1 })),
    true,
    'the box the Agent offers is one the engine takes',
  );
});

test('a hidden part resized as small as it goes is still one the engine takes', async () => {
  const { reshape, keptBox, MIN_HIDE } = await ui.crop();
  const start = boxOf(0.3, 0.3, 0.2, 0.2);
  for (const kind of ['nw', 'ne', 'sw', 'se'])
    for (let step = 0; step < 50; step++) {
      // Pulled past the opposite side by an odd amount, so the sides do not round evenly.
      const d = 0.2 + step * 0.00037;
      const box = keptBox(
        reshape(start, kind, kind.includes('w') ? d : -d, kind.includes('n') ? d : -d, MIN_HIDE),
      );
      assert.ok(1 - box.left - box.right >= MIN_HIDE - 1e-9, `${kind} ${d}`);
      assert.equal(validCommand('makeVersion', hideArgs(box)), true, `${kind} ${d}`);
    }
  // A crop keeps its tenth.
  const crop = keptBox(reshape(start, 'se', -0.5, -0.5));
  assert.ok(1 - crop.left - crop.right >= 0.1 - 1e-9);
});

test('a hidden part drawn to the right or bottom edge is one the engine takes', async () => {
  const { kept, MIN_HIDE } = await ui.crop();
  const { addDrawn } = await import('../ui/workspace/make-focus.js');
  // As crop-drag.js draws: from a pixel of a 1920 × 1080 area to past an edge, where the
  // pointer is held at 1, then the rect tidied and handed to addDrawn.
  const drawn = (from, to) => {
    const page = { tool: 'hide', zooms: [], hides: [] };
    const rect = {
      left: Math.min(from.x, to.x),
      top: Math.min(from.y, to.y),
      w: Math.abs(to.x - from.x),
      h: Math.abs(to.y - from.y),
    };
    if (rect.w < MIN_HIDE || rect.h < MIN_HIDE) return null;
    addDrawn(page, kept(rect), 1, 10);
    return page.hides[0].box;
  };
  let boxes = 0;
  for (let px = 1720; px < 1920; px++)
    for (const [from, to] of [
      [{ x: px / 1920, y: 0.2 }, { x: 1, y: 0.3 }], // to the right edge
      [{ x: 0.2, y: (px - 840) / 1080 }, { x: 0.3, y: 1 }], // to the bottom edge
      [{ x: px / 1920, y: (px - 840) / 1080 }, { x: 1, y: 1 }], // into the corner
    ]) {
      const box = drawn(from, to);
      if (!box) continue;
      boxes++;
      for (const side of ['top', 'right', 'bottom', 'left']) assert.ok(box[side] >= 0, `${px} ${side}`);
      assert.ok(1 - box.left - box.right >= MIN_HIDE - 1e-9, `${px} wide enough`);
      assert.equal(validCommand('makeVersion', hideArgs(box)), true, `${px}: ${JSON.stringify(box)}`);
    }
  assert.ok(boxes > 300, 'the edge was really tried');
  // A side a hair below 0, worked out elsewhere, is taken as 0 rather than refused.
  assert.equal(validCommand('makeVersion', hideArgs({ ...boxOf(0.9, 0.2, 0.1, 0.1), right: -1e-17 })), true);
});

test('a version the engine refuses says so on its page instead of nothing happening', async (t) => {
  const f = await recorded(t);
  const id = f.record().id;
  const warned = [];
  t.mock.method(console, 'warn', (line) => warned.push(line));
  await f.command('makeVersion', { ...hideArgs(boxOf(0.4, 0.2, 0.01, 0.01)), id });
  assert.equal(asked(f).length, 0, 'nothing is asked of VideoDB');
  assert.deepEqual(f.record().making, { status: 'error', message: REFUSED });
  assert.equal(REFUSED, 'Record.md could not make this version with these choices. Change one and try again.');
  assert.ok(warned.some((line) => /refused makeVersion/.test(line)));
  // A version being made is left alone; an unknown name is logged without what it was.
  await f.command('nothing-like-this', {});
  assert.ok(warned.some((line) => /refused an unknown command/.test(line)));
});

// ---- what counts as a change ----

test('a version that only hides, crops, frames or zooms can be made', async (t) => {
  const f = await recorded(t);
  const id = f.record().id;
  const only = {
    hide: { hides: [{ from: 1, to: 3, box: boxOf(0.4, 0.2, 0.06, 0.04) }] },
    crop: { crop: { top: 0.1, right: 0, bottom: 0, left: 0.2 } },
    frame: { frame: true },
    zoom: { zooms: [{ from: 1, to: 4, amount: 2, speed: 'smooth', x: 0.5, y: 0.5 }] },
  };
  for (const [name, args] of Object.entries(only)) {
    const count = asked(f).length;
    await f.command('makeVersion', { id, ...fresh, ...args });
    assert.equal(asked(f).length, count + 1, `${name} alone is a version`);
    assert.equal(f.record().making.status, 'ready', name);
  }
  // A box a hair past the edge reaches VideoDB inside the frame.
  await f.command('makeVersion', {
    id,
    ...fresh,
    hides: [{ from: 1, to: 3, box: { top: 0.2, left: 0.95, right: -1e-17, bottom: 0.7 } }],
  });
  assert.equal(asked(f).at(-1)[1].hides[0].box.right, 0);
  // A crop of nothing is not a change.
  await f.command('makeVersion', { id, ...fresh, crop: { top: 0, right: 0, bottom: 0, left: 0 } });
  assert.equal(f.record().making.message, 'Choose at least one change to make.');
});

test('Make video is offered exactly when the engine would make the version', async () => {
  const { changesSomething: offered, chosen } = await ui.make();
  const r = { title: 'Demo', duration: 10, quiet: [{ from: 2, to: 4 }] };
  const page = (more = {}) => ({
    choices: { silences: false, subtitles: false, title: false, chapters: false, end: false },
    titleStyle: 'over',
    manual: [],
    trim: null,
    look: { frame: false, padding: 'M', background: 'graphite', crop: null },
    zooms: [],
    hides: [],
    ...more,
  });
  const cases = {
    nothing: page(),
    silences: page({ choices: { ...page().choices, silences: true } }),
    subtitles: page({ choices: { ...page().choices, subtitles: true } }),
    title: page({ choices: { ...page().choices, title: true } }),
    end: page({ choices: { ...page().choices, end: true }, endText: 'Bye' }),
    'end, no words': page({ choices: { ...page().choices, end: true }, endText: '  ' }),
    manual: page({ manual: [{ id: 'cut-1', from: 1, to: 2 }] }),
    trim: page({ trim: { from: 1, to: 9 } }),
    frame: page({ look: { ...page().look, frame: true } }),
    crop: page({ look: { ...page().look, crop: { top: 0.1, right: 0, bottom: 0, left: 0 } } }),
    'crop of nothing': page({ look: { ...page().look, crop: { top: 0, right: 0, bottom: 0, left: 0 } } }),
    zoom: page({ zooms: [{ id: 'zoom-1', from: 1, to: 3, amount: 2, speed: 'smooth', x: 0.5, y: 0.5 }] }),
    hide: page({ hides: [{ id: 'hide-1', from: 1, to: 3, box: boxOf(0.4, 0.2, 0.06, 0.04) }] }),
  };
  for (const [name, p] of Object.entries(cases)) {
    const on = chosen(r, p);
    // What actions.js sends for Make video.
    const sent = {
      silences: on.silences,
      manual: p.manual,
      trim: p.trim,
      subtitles: on.subtitles,
      title: on.title,
      end: on.end,
      frame: p.look.frame,
      crop: p.look.crop || undefined,
      zooms: p.zooms,
      hides: p.hides,
    };
    assert.equal(offered(on, p), changesSomething(sent), name);
  }
  assert.equal(offered(chosen(r, cases.nothing), cases.nothing), false);
  assert.equal(offered(chosen(r, cases.hide), cases.hide), true);
});

// ---- the version's length and its moments ----

test('the window and the engine time titles and cards the same', async () => {
  const m = await ui.make();
  assert.equal(m.TITLE_SECONDS, editing.TITLE_SECONDS);
  assert.equal(m.THIRD_SECONDS, editing.THIRD_SECONDS);
  assert.equal(m.CARD_SECONDS, CARD_SECONDS);
});

test('the length Make shows is the length of the version, at the silence limit and past it', async () => {
  const { cutsFor, keptLength, silences, MAX_SILENCES } = await ui.make();
  const page = (more = {}) => ({
    choices: { silences: true, subtitles: false, title: false, chapters: false, end: false },
    titleStyle: 'over',
    kept: [],
    manual: [],
    trim: null,
    ...more,
  });
  // n silences of slightly different lengths, so the longest are a real choice.
  const record = (n, duration) => ({
    title: 'Demo',
    duration,
    quiet: Array.from({ length: n }, (_, i) => ({
      from: Math.round((i * 3 + 1) * 100) / 100,
      to: Math.round((i * 3 + 1 + 0.9 + ((i * 7) % 11) / 100) * 100) / 100,
    })),
  });
  for (const n of [599, 600, 601]) {
    const r = record(n, n * 3 + 2.347);
    const made = plan(r, { silences: true });
    assert.equal(silences(r).list.length, Math.min(n, MAX_SILENCES), `${n}`);
    assert.deepEqual(
      silences(r).list.map((q) => q.from),
      made.cuts.map((q) => q.from),
      `${n}: the same silences are cut`,
    );
    assert.equal(keptLength(r, cutsFor(r, page()).list), made.length, `${n}: the same length`);
  }
  // Kept silences, the person's cuts overlapping a silence, a trim, a silence past the end and
  // a length with more than two decimals.
  const r = {
    title: 'Demo',
    duration: 20.4567,
    quiet: [
      { from: 2.15, to: 4.85 },
      { from: 6.35, to: 8.1 },
      { from: 18.2, to: 22 },
    ],
  };
  const p = page({
    kept: [6.350000001],
    manual: [{ id: 'cut-1', from: 4.1, to: 5.333 }],
    trim: { from: 0.777, to: 19.5 },
  });
  const made = plan(r, {
    silences: true,
    keep: p.kept,
    manual: p.manual.map(({ from, to }) => ({ from, to })),
    trim: p.trim,
  });
  assert.equal(keptLength(r, cutsFor(r, p).list), made.length);
  assert.equal(keptLength(r, []), plan(r, { silences: false }).length);
});

test('a moment of the original lands on the same moment of the version on both sides', async () => {
  const { remap: shown } = await ui.versions();
  const cuts = [
    { from: 1.234, to: 2.5 },
    { from: 4, to: 4.333 },
  ];
  for (const at of [0, 0.5, 1.234, 2, 2.5, 3.14159, 4.2, 9.999])
    for (const lead of [0, CARD_SECONDS]) assert.equal(shown(at, cuts, lead), remap(at, cuts, lead));
});

test('marks after the point a take starts are left out of its version, on both sides', async (t) => {
  // A 10:00 recording with marks at 2:00 and 8:00, re-recorded from 5:00 with a 2:00 take.
  const original = {
    id: 'r-1',
    duration: 600,
    marks: [
      { at: 120, text: 'Early' },
      { at: 480, text: 'Replaced' },
    ],
    summary: null,
  };
  const cuts = [{ from: 30, to: 40 }];
  const chapters = chaptersFor(before(original, 300), cuts, 0);
  const version = storedVersions([
    {
      id: 'v-1',
      name: 'Walkthrough',
      duration: 410,
      streamUrl: 'https://stream.example/v.m3u8',
      cuts,
      chapters,
      takeFrom: 300,
    },
  ])[0];
  assert.equal(version.takeFrom, 300, 'kept on this Mac');
  const { timed } = await ui.versions();
  const drawn = timed(original, version);
  assert.deepEqual(
    drawn.marks.map((m) => [m.text, m.at]),
    chapters.map((c) => [c.title, c.at]),
  );
  assert.deepEqual(drawn.marks.map((m) => m.text), ['Early']);
  // A version of the recording itself keeps every mark.
  assert.equal(timed(original, { ...version, takeFrom: undefined }).marks.length, 2);

  // The engine stores where the take starts when it makes the version.
  const f = await recorded(t);
  const id = f.record().id;
  f.record = () => f.engine.getState().recordings.find((r) => r.id === id);
  await f.command('recordTake', { id, from: 4 });
  f.advance(6000);
  await f.command('stop');
  f.recorder.finish();
  for (let i = 0; i < 5; i++) await flush();
  await f.engine.whenIdle();
  for (let i = 0; i < 5; i++) await flush();
  assert.equal(f.record().take.status, 'ready');
  await f.command('makeVersion', { id, ...fresh, chapters: true, onTake: true, frame: true });
  const made = f.record().versions.at(-1);
  assert.equal(made.takeFrom, 4);
});

// ---- when Start is offered ----

test('the tray panel offers Start exactly when the engine would start', async () => {
  const { canStart: offered } = await ui.tray();
  const phases = [
    'idle',
    'starting',
    'recording',
    'paused',
    'stopping',
    'stopped',
    'saving',
    'finished',
    'processing-error',
  ];
  const accounts = ['signed-out', 'checking', 'signed-in', 'invalid', 'offline'];
  const permissions = [
    { screen: false, mic: false, camera: false },
    { screen: true, mic: false, camera: false },
    { screen: true, mic: true, camera: true },
  ];
  // The last recording: none, still being written, or its file safely on this Mac.
  const lasts = [null, { recordingId: null }, { recordingId: 'rec-1' }];
  let rows = 0;
  for (const phase of phases)
    for (const status of accounts)
      for (const granted of permissions)
        for (const last of lasts) {
          const state = {
            ...model.initialState(),
            phase,
            account: { status, label: '' },
            permissions: granted,
            sessionId: 's-1',
            recordings: last ? [{ id: 'r-1', sessionId: 's-1', ...last }] : [],
          };
          assert.equal(
            offered(state),
            model.canStart(state),
            `${phase} · ${status} · ${JSON.stringify(granted)} · ${JSON.stringify(last)}`,
          );
          rows++;
        }
  assert.equal(rows, phases.length * accounts.length * permissions.length * lasts.length);
});

// ---- a joined take's transcript ----

function takesOn(service, take) {
  const records = new Map([['r-1', { id: 'r-1', take }]]);
  const ctx = {
    find: (id) => records.get(id),
    update: (id, change) => records.set(id, { ...records.get(id), ...change }),
    run: (fn) => fn(),
    scope: () => 'scope',
  };
  return { takes: createTakes(ctx, service, { start: async () => {}, wait: 0 }), records };
}

test('a joined take whose transcript never comes says so, and opening it asks again', async (t) => {
  const warned = [];
  t.mock.method(console, 'warn', (line) => warned.push(line));
  const requested = [];
  const service = {
    transcript: async () => {
      throw Object.assign(new Error('not ready'), { status: 404 });
    },
    requestTranscript: async (videoId) => requested.push(videoId),
  };
  const take = { status: 'ready', from: 4, videoId: 'joined-1', duration: 10, indexed: false };
  const { takes, records } = takesOn(service, take);
  const seen = [];
  const watch = records.set.bind(records);
  records.set = (id, value) => {
    seen.push(value.take?.transcriptStatus);
    return watch(id, value);
  };
  // Until the wait has given up this many times.
  const settled = async (times) => {
    for (let i = 0; i < 1000 && seen.filter((s) => s === 'error').length < times; i++)
      await new Promise((done) => setTimeout(done, 0));
  };
  takes.onOpen('r-1');
  await settled(1);
  assert.equal(seen[0], 'processing', 'waiting is said while it waits');
  assert.equal(records.get('r-1').take.transcriptStatus, 'error');
  assert.deepEqual(requested, [], 'the first wait does not ask again');
  assert.ok(warned.some((line) => /no transcript for the joined take after 36 tries/.test(line)));
  // Try again: VideoDB never took the first request, so it is asked once more.
  takes.onOpen('r-1');
  await settled(2);
  assert.deepEqual(requested, ['joined-1']);
  assert.equal(records.get('r-1').take.indexed, true);

  // Make shows the take's own status, never the recording's.
  const { working } = await ui.versions();
  const { withoutTranscript } = await import('../ui/workspace/transcript.js');
  const r = { id: 'r-1', transcript: 'words', transcriptStatus: 'ready', transcriptRequested: true };
  const shown = (status) =>
    withoutTranscript(working({ ...r, take: { ...take, transcriptStatus: status } }), true);
  assert.match(shown('processing'), /Preparing the transcript/);
  assert.match(shown(undefined), /Preparing the transcript/);
  assert.match(shown('error'), /could not be loaded/);
  assert.doesNotMatch(shown('processing'), /requestTranscript/, 'never asks for the recording’s');
});

test('a joined take whose transcript was not requested is logged, and the take still joins', async (t) => {
  const warned = [];
  t.mock.method(console, 'warn', (line) => warned.push(line));
  const made = {
    id: 'joined-1',
    length: 10,
    streamUrl: 'https://stream.example/j.m3u8',
    playerUrl: 'https://player.example/j',
    indexSpokenWords: async () => {
      throw Object.assign(new Error('no'), { status: 500 });
    },
  };
  class Track {
    addClip() {}
  }
  class Timeline {
    addTrack() {}
    async generateStream() {
      return 'https://stream.example/t.m3u8';
    }
    async downloadStream() {
      return { download_url: 'https://stream.example/t.mp4' };
    }
  }
  const join = editing.createEditing({
    account: () => ({
      conn: { getCollection: async () => ({ uploadURL: async () => made }) },
    }),
    assertCurrent: () => {},
    editor: { EditorTimeline: Timeline, Track, Clip: class {}, EditorVideoAsset: class {} },
    ensureCollection: async () => 'c-1',
  });
  const result = await join.joinTake({ videoId: 'v-1', from: 4, takeVideoId: 'v-2', takeDuration: 6, title: 'Demo' });
  assert.equal(result.videoId, 'joined-1');
  assert.equal(result.indexed, false);
  assert.ok(warned.some((line) => /transcript was not requested/.test(line)));
  made.indexSpokenWords = async () => ({ success: true });
  assert.equal((await join.joinTake({ videoId: 'v-1', from: 4, takeVideoId: 'v-2', takeDuration: 6, title: 'Demo' })).indexed, true);
});
