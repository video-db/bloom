// Making a version of a recording: what is cut, what is asked of VideoDB's editor, and what
// is kept with the recording afterwards.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { quiet, plan, remap, chaptersFor } = require('../engine/videodb/make');
const { createEditing } = require('../engine/videodb/editing');
const { createFixture, flush } = require('./helpers/fixture');

const word = (start, end) => ({ word: 'w', start, end });

test('silences are the stretches of 0.8 s or more without a word, less a margin', () => {
  const words = [word(1, 1.5), word(1.6, 2), word(5, 5.4), word(5.9, 6.2)];
  assert.deepEqual(quiet(words, 10), [
    { from: 0, to: 0.85 }, // before the first word
    { from: 2.15, to: 4.85 }, // the pause
    { from: 6.35, to: 10 }, // after the last word
  ]);
  assert.deepEqual(
    quiet([word(0.2, 1), word(1.5, 2)], 2.3),
    [],
    'short gaps stay',
  );
  // A long word overlapping the ones after it, and words out of order: what counts is the
  // latest end heard so far.
  assert.deepEqual(
    quiet([word(2, 2.2), word(0, 3), word(2.5, 2.7), word(6, 6.5)], 6.5),
    [{ from: 3.15, to: 5.85 }],
  );
  assert.deepEqual(quiet([], 10), []);
  assert.deepEqual(quiet(undefined, 10), []);
});

test('the plan keeps everything between the cuts, in order', () => {
  const record = {
    duration: 10,
    quiet: [
      { from: 2.15, to: 4.85 },
      { from: 6.35, to: 12 }, // runs past the end of the recording
    ],
  };
  assert.deepEqual(plan(record, { silences: true }), {
    ranges: [
      { start: 0, end: 2.15 },
      { start: 4.85, end: 6.35 },
    ],
    cuts: [
      { from: 2.15, to: 4.85 },
      { from: 6.35, to: 10 },
    ],
    length: 3.65,
  });
  assert.deepEqual(plan(record, { silences: false }), {
    ranges: [{ start: 0, end: 10 }],
    cuts: [],
    length: 10,
  });
  assert.deepEqual(plan({ duration: 0 }).ranges, []);
});

test('a moment of the original is found again in the version', () => {
  const cuts = [
    { from: 2, to: 5 },
    { from: 8, to: 9 },
  ];
  assert.equal(remap(1, cuts), 1);
  assert.equal(remap(3, cuts), 2, 'inside a cut: where the cut was');
  assert.equal(remap(6, cuts), 3);
  assert.equal(remap(10, cuts), 6);
  assert.deepEqual(
    chaptersFor(
      {
        summary: {
          chapters: [
            { title: 'One', at: 0 },
            { title: 'Two', at: 6 },
          ],
        },
        marks: [{ at: 1, text: 'ignored when there are chapters' }],
      },
      cuts,
    ),
    [
      { title: 'One', at: 0 },
      { title: 'Two', at: 3 },
    ],
  );
  assert.deepEqual(
    chaptersFor(
      {
        marks: [
          { at: 6, text: '' },
          { at: 1, text: 'Start' },
        ],
      },
      cuts,
    ),
    [
      { title: 'Start', at: 1 },
      { title: 'Marked moment', at: 3 },
    ],
    'without chapters, the marks',
  );
});

test('the editor is asked for the kept ranges joined up, with subtitles and a title', async () => {
  const made = [];
  class Track {
    constructor() {
      this.clips = [];
    }
    addClip(start, clip) {
      this.clips.push([
        start,
        clip.asset.kind,
        clip.duration,
        clip.asset.config,
        clip.position,
      ]);
    }
  }
  const asset = (kind) =>
    class {
      constructor(config) {
        this.kind = kind;
        this.config = config;
      }
    };
  const editor = {
    Track,
    Clip: class {
      constructor(config) {
        Object.assign(this, config);
      }
    },
    EditorVideoAsset: asset('video'),
    CaptionAsset: asset('caption'),
    EditorTextAsset: asset('text'),
    Font: asset('font'),
    Background: asset('background'),
    Position: { bottomLeft: 'bottom_left' },
    Offset: asset('offset'),
    EditorTimeline: class {
      constructor(conn) {
        this.conn = conn;
        this.tracks = [];
      }
      addTrack(track) {
        this.tracks.push(track);
      }
      async generateStream() {
        made.push(this);
        this.playerUrl = 'https://player.example/v';
        return 'https://stream.example/v.m3u8';
      }
    },
  };
  const scope = { conn: { marker: true } };
  const editing = createEditing({
    account: () => scope,
    assertCurrent() {},
    editor,
  });
  const result = await editing.makeVersion({
    videoId: 'm-1',
    ranges: [
      { start: 0, end: 2.15 },
      { start: 4.85, end: 6.35 },
    ],
    subtitles: true,
    title: 'Billing walkthrough',
  });
  assert.deepEqual(result, {
    streamUrl: 'https://stream.example/v.m3u8',
    playerUrl: 'https://player.example/v',
  });
  const [video, captions, title] = made[0].tracks.map((t) => t.clips);
  assert.equal(made[0].conn, scope.conn);
  assert.deepEqual(
    video.map(([start, kind, duration, config]) => [
      start,
      kind,
      duration,
      config,
    ]),
    [
      [0, 'video', 2.15, { id: 'm-1', start: 0 }],
      [2.15, 'video', 1.5, { id: 'm-1', start: 4.85 }],
    ],
  );
  assert.deepEqual(
    captions.map((c) => c.slice(0, 3)),
    [[0, 'caption', 3.65]],
  );
  assert.deepEqual(
    title.map((c) => c.slice(0, 3)),
    [[0, 'text', 2.5]],
  );
  assert.equal(title[0][3].text, 'Billing walkthrough');

  // Plain: no subtitles, no title. And nothing is asked for an empty or unreadable plan.
  await editing.makeVersion({
    videoId: 'm-1',
    ranges: [{ start: 0, end: 5 }],
    subtitles: false,
    title: '',
  });
  assert.equal(made[1].tracks.length, 1);
  await assert.rejects(
    editing.makeVersion({
      videoId: 'm-1',
      ranges: [],
      subtitles: true,
      title: '',
    }),
    { code: 'invalid-input' },
  );
  await assert.rejects(
    editing.makeVersion({
      videoId: 'm-1',
      ranges: [{ start: 3, end: 1 }],
      subtitles: true,
      title: '',
    }),
    { code: 'invalid-input' },
  );
  assert.equal(made.length, 2);
  // An opening card: the words alone for three seconds, then everything else after it.
  // An end card follows the recording. Both sit on the timeline's own background.
  await editing.makeVersion({
    videoId: 'm-1',
    ranges: [{ start: 0, end: 5 }],
    subtitles: true,
    title: 'Opening',
    titleStyle: 'card',
    endText: 'Thanks',
  });
  const carded = made.at(-1);
  assert.equal(carded.background, '#17171C');
  const [cardVideo, cardCaptions, cardTitles] = carded.tracks.map(
    (t) => t.clips,
  );
  assert.deepEqual(
    cardVideo.map((c) => c.slice(0, 3)),
    [[3, 'video', 5]],
  );
  assert.deepEqual(
    cardCaptions.map((c) => c.slice(0, 3)),
    [[3, 'caption', 5]],
  );
  assert.deepEqual(
    cardTitles.map(([start, kind, duration, config]) => [
      start,
      kind,
      duration,
      config.text,
      !!config.background,
    ]),
    [
      [0, 'text', 3, 'Opening', false],
      [8, 'text', 3, 'Thanks', false],
    ],
  );
  // A lower third: a small boxed label, anchored bottom-left, for four seconds.
  await editing.makeVersion({
    videoId: 'm-1',
    ranges: [{ start: 0, end: 5 }],
    subtitles: false,
    title: 'Corner',
    titleStyle: 'third',
  });
  const [, thirdTitles] = made.at(-1).tracks.map((t) => t.clips);
  assert.deepEqual(
    thirdTitles.map(([start, , duration, config, position]) => [
      start,
      duration,
      config.text,
      config.font.config.size,
      !!config.background,
      position,
    ]),
    [[0, 4, 'Corner', 28, true, 'bottom_left']],
  );
  assert.equal(made.at(-1).background, undefined, 'no card, no background set');
  // A clip is never longer than its source: lengths are cut, not rounded up.
  await editing.makeVersion({
    videoId: 'm-1',
    ranges: [{ start: 0, end: 4.999 }],
    subtitles: false,
    title: '',
  });
  assert.equal(made.at(-1).tracks[0].clips[0][2], 4.99);

  // A stream that is not a link is not a version.
  editor.EditorTimeline.prototype.generateStream = async () => 'not a link';
  await assert.rejects(
    editing.makeVersion({
      videoId: 'm-1',
      ranges: [{ start: 0, end: 5 }],
      subtitles: false,
      title: '',
    }),
    { code: 'invalid-response' },
  );
});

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
const all = { silences: true, subtitles: true, title: true, chapters: true };

test('a version is made from the recording and kept with it; the original is untouched', async (t) => {
  const f = await recorded(t);
  const before = f.record();
  assert.ok(
    before.quiet.length,
    'the silences are known once the transcript is',
  );
  await f.command('makeVersion', { id: before.id, ...all, text: 'My title' });
  const asked = f.calls.find(([name]) => name === 'makeVersion')[1];
  assert.equal(asked.videoId, before.videoId);
  assert.equal(asked.subtitles, true);
  assert.equal(asked.title, 'My title');
  assert.ok(asked.ranges.length > 1, 'the silence is cut out');
  const after = f.record();
  assert.equal(after.versions.length, 1);
  const [version] = after.versions;
  assert.equal(version.name, 'Walkthrough');
  assert.match(version.streamUrl, /^https:\/\/stream\.example\/version-/);
  assert.ok(version.duration < before.duration);
  assert.deepEqual(after.making, { status: 'ready', version: version.id });
  assert.ok(version.chapters.length > 1);
  assert.equal(after.streamUrl, before.streamUrl);
  assert.equal(after.duration, before.duration);

  // A second one gets its own name; removing one leaves the other.
  await f.command('makeVersion', {
    id: before.id,
    silences: false,
    subtitles: true,
    title: false,
    chapters: false,
  });
  const second = f.record().versions[1];
  assert.equal(second.name, 'Walkthrough 2');
  assert.equal(second.duration, before.duration, 'nothing cut');
  assert.equal(f.calls.filter(([n]) => n === 'makeVersion')[1][1].title, '');
  assert.deepEqual(second.chapters, []);
  await f.command('removeVersion', { id: before.id, version: version.id });
  assert.deepEqual(
    f.record().versions.map((v) => v.name),
    ['Walkthrough 2'],
  );
});

test('a version that cannot be made says so and leaves nothing behind', async (t) => {
  const f = await recorded(t);
  const id = f.record().id;
  f.service.failNextVersion = true;
  await f.command('makeVersion', { id, ...all });
  assert.equal(f.record().making.status, 'error');
  assert.equal((f.record().versions || []).length, 0);
  assert.match(f.record().making.message, /This recording is unchanged/);
  assert.equal(f.engine.getState().problem, null, 'said once, on the page');
  // Nothing chosen is not a version, and nothing is asked of VideoDB for it.
  const asked = f.calls.filter(([n]) => n === 'makeVersion').length;
  await f.command('makeVersion', {
    id,
    silences: false,
    subtitles: false,
    title: false,
    chapters: true,
  });
  assert.equal(f.record().making.status, 'error');
  assert.equal(f.calls.filter(([n]) => n === 'makeVersion').length, asked);
  // Unreadable choices are refused before they reach the engine's work.
  await f.command('makeVersion', { id, silences: 'yes' });
  assert.equal(f.calls.filter(([n]) => n === 'makeVersion').length, asked);
});

test('versions are kept with the recording across a restart', async (t) => {
  const { createRecordingCache } = require('../engine/videodb/cache');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-versions-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'library.json');
  const scope = 'a'.repeat(64);
  createRecordingCache(file).save(scope, [
    {
      id: 'r',
      title: 'Demo',
      marks: [],
      quiet: [{ from: 1, to: 2 }],
      versions: [
        {
          id: 'v-1',
          name: 'Walkthrough',
          duration: 9,
          streamUrl: 'https://stream.example/v.m3u8',
        },
      ],
      making: { status: 'working' },
    },
  ]);
  const [kept] = createRecordingCache(file).load(scope);
  assert.equal(kept.versions.length, 1);
  assert.equal(kept.versions[0].name, 'Walkthrough');
  assert.equal(kept.versions[0].streamUrl, 'https://stream.example/v.m3u8');
  assert.deepEqual(kept.quiet, [{ from: 1, to: 2 }]);
  assert.equal(
    kept.making,
    undefined,
    'work under way is not something to restore',
  );
});

test('removing a version while another is being made does not let a second one start', async (t) => {
  const { deferred } = require('./helpers/fixture');
  const f = await recorded(t);
  const id = f.record().id;
  await f.command('makeVersion', { id, ...all });
  const first = f.record().versions[0];
  const gate = deferred();
  const render = f.service.makeVersion;
  f.service.makeVersion = async (args) => {
    await gate.promise;
    return render(args);
  };
  // Straight to the engine: the fixture's command waits for everything under way.
  f.engine.command('makeVersion', { id, ...all });
  await flush();
  assert.equal(f.record().making.status, 'working');
  f.engine.command('removeVersion', { id, version: first.id });
  await flush();
  assert.equal(f.record().making.status, 'working', 'still in hand');
  const before = f.calls.filter(([n]) => n === 'makeVersion').length;
  f.engine.command('makeVersion', { id, ...all });
  await flush();
  assert.equal(f.calls.filter(([n]) => n === 'makeVersion').length, before);
  gate.resolve();
  await f.engine.whenIdle();
  assert.deepEqual(
    f.record().versions.map((v) => v.name),
    ['Walkthrough'],
  );
});

test('what is read back from disk is checked before it reaches the window', () => {
  const { storedVersions, spans } = require('../engine/videodb/make');
  assert.deepEqual(spans([{ from: 1, to: 2 }, { from: 3, to: 3 }, 'x', null]), [
    { from: 1, to: 2 },
  ]);
  assert.deepEqual(spans('nonsense'), []);
  const good = {
    id: 'v-1',
    name: 'Walkthrough',
    streamUrl: 'https://stream.example/v.m3u8',
    playerUrl: 'javascript:alert(1)',
    duration: 9,
    cuts: 'not a list',
    chapters: [{ title: 'One', at: 0 }, { title: 4 }],
  };
  assert.deepEqual(
    storedVersions([
      good,
      { ...good, id: 'v-2', streamUrl: 'http://insecure.example/v.m3u8' },
      { ...good, id: 'v-3', duration: 'long' },
      null,
    ]),
    [
      {
        id: 'v-1',
        recipe: 'walkthrough',
        name: 'Walkthrough',
        streamUrl: 'https://stream.example/v.m3u8',
        playerUrl: null,
        duration: 9,
        createdAt: 0,
        cuts: [],
        subtitles: false,
        titled: false,
        lead: 0,
        chapters: [{ title: 'One', at: 0 }],
      },
    ],
  );
  assert.deepEqual(storedVersions({ not: 'a list' }), []);
});

test('an opening card and an end card add their seconds, and the version is re-timed', async (t) => {
  const f = await recorded(t);
  const before = f.record();
  await f.command('makeVersion', {
    id: before.id,
    ...all,
    text: 'Opening',
    titleStyle: 'card',
    end: true,
    endText: 'Thanks for watching',
  });
  const asked = f.calls.filter(([n]) => n === 'makeVersion').at(-1)[1];
  assert.equal(asked.titleStyle, 'card');
  assert.equal(asked.endText, 'Thanks for watching');
  const [version] = f.record().versions;
  assert.equal(version.lead, 3);
  const cut = remap(before.duration, version.cuts); // the recording, less its silences
  assert.ok(
    Math.abs(version.duration - (cut + 6)) < 0.05,
    'both cards counted',
  );
  assert.equal(
    version.chapters[0].at,
    0,
    'the first chapter includes the card',
  );
  assert.ok(version.chapters[1].at >= 3, 'later chapters come after the card');
  // An end card with no words is not one; a style nobody offers is refused.
  await f.command('makeVersion', {
    id: before.id,
    ...all,
    end: true,
    endText: '   ',
  });
  assert.equal(
    f.calls.filter(([n]) => n === 'makeVersion').at(-1)[1].endText,
    '',
  );
  const made = f.calls.filter(([n]) => n === 'makeVersion').length;
  await f.command('makeVersion', {
    id: before.id,
    ...all,
    titleStyle: 'banner',
  });
  assert.equal(f.calls.filter(([n]) => n === 'makeVersion').length, made);
});

test('a recipe names its version, and an unknown recipe is refused', async (t) => {
  const f = await recorded(t);
  const id = f.record().id;
  await f.command('makeVersion', {
    id,
    recipe: 'tidy',
    silences: true,
    subtitles: false,
    title: false,
    chapters: false,
  });
  assert.equal(f.record().versions[0].name, 'Just tidy');
  assert.equal(f.record().versions[0].recipe, 'tidy');
  const asked = f.calls.filter(([n]) => n === 'makeVersion').length;
  await f.command('makeVersion', { id, ...all, recipe: 'highlights' });
  assert.equal(f.calls.filter(([n]) => n === 'makeVersion').length, asked);
});

test('the Make panel starts from a recipe and says when it has been changed', async () => {
  const { RECIPES, edited, makePanel } = await import('../ui/workspace/make.js');
  const { freshCaption, freshLook } = await import(
    '../ui/workspace/make-look.js'
  );
  const page = {
    caption: freshCaption(),
    look: freshLook(),
    zooms: [],
    hides: [],
    recipe: 'walkthrough',
    open: 'cut',
    choices: { ...RECIPES.walkthrough.choices },
    titleText: null,
    titleStyle: 'over',
    endText: '',
  };
  assert.equal(edited(page), false);
  const r = {
    id: 'r1',
    videoId: 'v1',
    status: 'ready',
    title: 'Demo',
    duration: 10,
    transcript: 'words',
    quiet: [{ from: 2, to: 4 }],
    marks: [],
  };
  const html = makePanel(r, page, true);
  assert.match(html, /data-section="cut"\s+aria-expanded="true"/);
  assert.match(html, /1 silence · saves 0:02/);
  // Closed sections still say what they will do.
  assert.match(html, /<b>Captions<\/b><span class="caption">Clean · bottom</);
  assert.match(html, /<b>Look<\/b><span class="caption">Off</);
  assert.match(html, /<b>Text<\/b><span class="caption">Title</);
  assert.doesNotMatch(html, /data-choice="title"/, 'Text is closed');
  page.choices.subtitles = false;
  assert.equal(edited(page), true);
  assert.match(makePanel(r, page, true), /Walkthrough · edited/);
  // Just tidy: cuts only.
  assert.deepEqual(
    Object.entries(RECIPES.tidy.choices)
      .filter(([, on]) => on)
      .map(([k]) => k),
    ['silences', 'fillers'],
  );
});

test('filler sounds are found in the word timings; meant words stay', () => {
  const { fillers } = require('../engine/videodb/make');
  const w = (text, start) => ({ word: text, start, end: start + 0.3 });
  assert.deepEqual(
    fillers([
      w('So,', 0),
      w('um,', 1),
      w('Uhh', 2),
      w('like', 3),
      w('erm', 4),
      w('you', 5),
      w('know', 5.3),
      w('Ah.', 6),
      w('hmm', 7),
      w('umbrella', 8),
    ]),
    [
      { from: 1, to: 1.3 },
      { from: 2, to: 2.3 },
      { from: 4, to: 4.3 },
      { from: 6, to: 6.3 },
      { from: 7, to: 7.3 },
    ],
  );
  assert.deepEqual(fillers(undefined), []);
});

test('silences are found down to half a second; Natural keeps those of 0.8 s', () => {
  const { quiet, natural, TIGHT } = require('../engine/videodb/make');
  const words = [word(0, 1), word(1.6, 2), word(3, 3.5)];
  const tight = quiet(words, 3.5, TIGHT);
  assert.deepEqual(tight, [
    { from: 1.15, to: 1.45 }, // a 0.6 s pause
    { from: 2.15, to: 2.85 }, // a 1 s pause
  ]);
  assert.deepEqual(
    tight.filter((q) => natural(q, 3.5)),
    quiet(words, 3.5),
    'Natural is what 0.8 s finds',
  );
  // At either end only one margin was kept.
  assert.equal(natural({ from: 0, to: 0.65 }, 10), true);
  assert.equal(natural({ from: 0, to: 0.6 }, 10), false);
  assert.equal(natural({ from: 9.35, to: 10 }, 10), true);
});

test('the plan cuts filler sounds too, and a moment cut twice is one cut', () => {
  const record = {
    duration: 10,
    quiet: [
      { from: 2, to: 4 },
      { from: 6, to: 6.3 }, // only at Tight
    ],
    fillers: [
      { from: 3.9, to: 4.2 }, // runs on from the silence
      { from: 8, to: 8.4 },
    ],
  };
  assert.deepEqual(plan(record, { silences: true, fillers: true }).cuts, [
    { from: 2, to: 4.2 },
    { from: 8, to: 8.4 },
  ]);
  assert.deepEqual(
    plan(record, { silences: true, strength: 'tight' }).cuts,
    [
      { from: 2, to: 4 },
      { from: 6, to: 6.3 },
    ],
  );
  assert.equal(plan(record, { silences: true, fillers: true }).length, 7.4);
});

test('the Cut section counts fillers and offers Tight only when it finds more', async () => {
  const { makePanel, cutsFor } = await import('../ui/workspace/make.js');
  const { freshCaption, freshLook } = await import(
    '../ui/workspace/make-look.js'
  );
  const page = {
    caption: freshCaption(),
    look: freshLook(),
    zooms: [],
    hides: [],
    recipe: 'walkthrough',
    open: 'cut',
    strength: 'natural',
    choices: { silences: true, fillers: true, subtitles: true },
    titleStyle: 'over',
    endText: '',
  };
  const r = {
    id: 'r1',
    videoId: 'v1',
    status: 'ready',
    title: 'Demo',
    duration: 10,
    transcript: 'words',
    quiet: [
      { from: 2, to: 4 },
      { from: 6, to: 6.3 },
    ],
    fillers: [{ from: 3.9, to: 4.2 }],
    marks: [],
  };
  let html = makePanel(r, page, true);
  assert.match(html, /1 silence · 1 filler · saves 0:02/);
  assert.match(html, /Remove 1 filler word/);
  assert.match(html, /data-strength="tight"/);
  assert.equal(cutsFor(r, page).saves.toFixed(2), '2.20');
  page.strength = 'tight';
  html = makePanel(r, page, true);
  assert.match(html, /Remove 2 silences/);
  assert.doesNotMatch(
    makePanel({ ...r, quiet: [{ from: 2, to: 4 }] }, page, true),
    /data-strength/,
  );
});

test('filler sounds are kept with the recording, checked as they are read', (t) => {
  const { createRecordingCache } = require('../engine/videodb/cache');
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-fillers-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'library.json');
  const scope = 'b'.repeat(64);
  createRecordingCache(file).save(scope, [
    {
      id: 'r1',
      title: 'Demo',
      marks: [],
      fillers: [
        { from: 1, to: 1.3 },
        { from: 5, to: 4 }, // not a stretch
        { from: 'x', to: 2 },
      ],
    },
  ]);
  assert.deepEqual(createRecordingCache(file).load(scope)[0].fillers, [
    { from: 1, to: 1.3 },
  ]);
});

test('a cut the person keeps stays in the version', async (t) => {
  const record = {
    duration: 10,
    quiet: [
      { from: 2, to: 4 },
      { from: 6, to: 7 },
    ],
  };
  assert.deepEqual(plan(record, { silences: true, keep: [2] }).cuts, [
    { from: 6, to: 7 },
  ]);
  const { cutsFor } = await import('../ui/workspace/make.js');
  const page = { choices: { silences: true }, kept: [6], titleStyle: 'over' };
  const r = { title: 'x', duration: 10, quiet: record.quiet };
  const cuts = cutsFor(r, page);
  assert.deepEqual(
    cuts.all.map((q) => q.kept),
    [false, true],
  );
  assert.equal(cuts.list.length, 1);
  assert.equal(cuts.saves, 2);
  // The engine is told where the kept cuts start, and refuses anything else.
  const f = await recorded(t);
  const id = f.record().id;
  const at = f.record().quiet[0].from;
  await f.command('makeVersion', { id, ...all, keep: [at] });
  const asked = f.calls.filter(([n]) => n === 'makeVersion');
  assert.equal(asked.length, 1);
  assert.ok(
    asked[0][1].ranges.some((r) => r.start <= at && r.end > at),
    'the kept stretch is in the version',
  );
  await f.command('makeVersion', { id, ...all, keep: ['2'] });
  assert.equal(f.calls.filter(([n]) => n === 'makeVersion').length, 1);
});

test('caption styles and the look become VideoDB editor settings', async () => {
  const SDK = require('videodb-capture');
  let made;
  const editor = {
    ...SDK,
    EditorTimeline: class extends SDK.EditorTimeline {
      async generateStream() {
        made = this.toJSON().timeline;
        return 'https://stream.example/v.m3u8';
      }
    },
  };
  const editing = createEditing({
    account: () => ({ conn: {} }),
    assertCurrent: () => {},
    editor,
  });
  const warn = console.warn;
  console.warn = () => {}; // the SDK's note about indexed videos
  try {
    await editing.makeVersion({
      videoId: 'm-1',
      ranges: [{ start: 0, end: 10 }],
      subtitles: true,
      title: 'Hello',
      titleStyle: 'card',
      endText: '',
      captions: { style: 'pop', size: 'L', position: 'middle', colour: 'blue' },
      look: {
        frame: true,
        padding: 'L',
        background: 'cream',
        crop: { top: 0.1, right: 0, bottom: 0.1, left: 0.2 },
        colour: 'mono',
      },
    });
  } finally {
    console.warn = warn;
  }
  const [video, said, titles] = made.tracks;
  const clip = video.clips[0].clip;
  assert.equal(made.background, '#F2EFE9', 'the frame’s backdrop');
  assert.equal(clip.scale, 0.8);
  assert.equal(clip.filter, 'greyscale');
  assert.equal(clip.fit, 'contain', 'a crop is shown whole');
  assert.deepEqual(clip.asset.crop, { top: 0.1, right: 0, bottom: 0.1, left: 0.2 });
  const caption = said.clips[0].clip.asset;
  assert.equal(caption.animation, 'impact');
  assert.equal(caption.font.font_size, Math.round(72 * 1.6));
  assert.equal(caption.position.alignment, 'middle_center');
  assert.equal(caption.secondary_color, '&H00FF8D4D', 'blue as &HAABBGGRR');
  assert.ok(Number.isInteger(caption.border.outline), 'VideoDB refuses 1.5');
  // An opening card on a light backdrop has dark words.
  assert.equal(titles.clips[0].clip.asset.font.color, '#17171C');
});

test('a crop must leave at least a tenth of the picture', async (t) => {
  const f = await recorded(t);
  const id = f.record().id;
  const asked = () => f.calls.filter(([n]) => n === 'makeVersion').length;
  await f.command('makeVersion', {
    id,
    ...all,
    crop: { top: 0.5, right: 0, bottom: 0.45, left: 0 },
  });
  assert.equal(asked(), 0);
  await f.command('makeVersion', { id, ...all, background: 'gold' });
  assert.equal(asked(), 0);
  await f.command('makeVersion', {
    id,
    ...all,
    captionStyle: 'karaoke',
    frame: true,
    crop: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 },
  });
  assert.equal(asked(), 1);
});

test('the player shows the look the version will have', async () => {
  const { playerLook, lookSummary, captionPreview, freshLook, freshCaption } =
    await import('../ui/workspace/make-look.js');
  const page = { look: freshLook(), caption: freshCaption(), cropping: null };
  assert.equal(lookSummary(page.look), 'Off');
  page.look = {
    frame: true,
    padding: 'M',
    background: 'navy',
    crop: { top: 0.1, right: 0, bottom: 0, left: 0.25 },
    colour: 'contrast',
  };
  assert.equal(lookSummary(page.look), 'Framed · Navy · Cropped · Contrast');
  const look = playerLook(page);
  assert.equal(look.cls, 'framed');
  assert.match(look.player, /--backdrop:#1e3a5f/);
  assert.match(look.video, /object-view-box:inset\(10\.00% 0\.00% 0\.00% 25\.00%\)/);
  assert.match(look.video, /scale\(0\.86\)/);
  // While the crop is drawn the whole picture shows.
  assert.equal(playerLook({ ...page, cropping: page.look.crop }).video, '');
  page.caption.style = 'pop';
  assert.match(
    captionPreview({ transcript: 'One two three four' }, page, true),
    /<span class="w">three<\/span>/,
  );
  assert.equal(captionPreview({}, page, false), '');
});

test('a zoom cuts the kept ranges where it starts and ends, and moves in and out', () => {
  const { pieces, zoomKeyframes, picture, hiddenClips } = require('../engine/videodb/focus');
  const zoom = { from: 3, to: 8, amount: 2, speed: 'smooth', x: 0.75, y: 0.25 };
  const list = pieces(
    [
      { start: 0, end: 5 },
      { start: 6, end: 10 },
    ],
    [zoom],
  );
  assert.deepEqual(
    list.map((p) => [p.start, p.end, !!p.zoom]),
    [
      [0, 3, false],
      [3, 5, true],
      [6, 8, true],
      [8, 10, false],
    ],
  );
  const pic = picture(null, 1);
  const first = zoomKeyframes(list[1], 1, pic);
  assert.deepEqual(first.scale, [
    { time: 0, value: 1 },
    { time: 0.6, value: 2, easing: 'ease_in_out' },
    { time: 2, value: 2 },
  ]);
  // To bring the point (0.75, 0.25) to the middle: left and down by a quarter, twice.
  assert.equal(first['offset.x'][1].value, -0.5);
  assert.equal(first['offset.y'][1].value, 0.5);
  const last = zoomKeyframes(list[2], 1, pic);
  assert.deepEqual(last.scale.at(-1), { time: 2, value: 1, easing: 'ease_in_out' });
  // A framed recording zooms from its own scale.
  assert.equal(zoomKeyframes(list[1], 0.86, picture(null, 0.86)).scale[1].value, 1.72);
  // A hidden part: the box cut from the recording, blurred and put back in its place.
  const [h] = hiddenClips(
    [{ start: 0, end: 10 }],
    [{ from: 2, to: 4, box: { left: 0.8, top: 0.1, right: 0.1, bottom: 0.7 } }],
    null,
    1,
    3,
  );
  assert.equal(h.at, 5, 'after the opening card');
  assert.equal(h.duration, 2);
  assert.deepEqual(h.crop, { top: 0.1, left: 0.8, right: 0.1, bottom: 0.7 });
  assert.equal(h.scale, 0.2);
  assert.deepEqual(h.offset, { x: 0.35, y: -0.3 });
  // Under a crop, the box is found in the recording's own picture.
  const [c] = hiddenClips(
    [{ start: 0, end: 10 }],
    [{ from: 0, to: 1, box: { left: 0.5, top: 0, right: 0, bottom: 0.5 } }],
    { top: 0, right: 0, bottom: 0, left: 0.5 },
  );
  assert.deepEqual(c.crop, { top: 0, left: 0.75, right: 0, bottom: 0.5 });
});

test('zooms and hidden parts are checked before they reach VideoDB', async (t) => {
  const f = await recorded(t);
  const id = f.record().id;
  const asked = () => f.calls.filter(([n]) => n === 'makeVersion');
  const z = { from: 1, to: 3, amount: 2, speed: 'smooth', x: 0.5, y: 0.5 };
  await f.command('makeVersion', { id, ...all, zooms: [{ ...z, amount: 3 }] });
  await f.command('makeVersion', {
    id,
    ...all,
    hides: [{ from: 1, to: 2, box: { top: 0, left: 0, right: 0.95, bottom: 0 } }],
  });
  assert.equal(asked().length, 0);
  await f.command('makeVersion', {
    id,
    ...all,
    zooms: [{ ...z, extra: 'dropped' }],
    hides: [{ from: 1, to: 2, box: { top: 0.1, left: 0.1, right: 0.5, bottom: 0.5 } }],
  });
  assert.equal(asked().length, 1);
  assert.deepEqual(asked()[0][1].zooms, [z]);
  assert.equal(asked()[0][1].hides.length, 1);
});

test('while the original plays, a zoom moves in and out as the version will', async () => {
  const { zoomAt, focusPreview, RAMP, addDrawn } = await import(
    '../ui/workspace/make-focus.js'
  );
  const { freshLook } = await import('../ui/workspace/make-look.js');
  const page = { zooms: [], hides: [], look: freshLook(), tool: 'zoom' };
  // A box a quarter wide in the top-left: 2.5× is the nearest step to 4×, centred on it.
  addDrawn(page, { left: 0.1, top: 0.1, w: 0.25, h: 0.25 }, 3, 60);
  const [zoom] = page.zooms;
  assert.deepEqual([zoom.from, zoom.to, zoom.amount], [3, 8, 2.5]);
  assert.deepEqual([zoom.x, zoom.y], [0.225, 0.225]);
  assert.equal(page.tool, null, 'the tool is put down');
  const preview = { ...focusPreview(page), ramp: RAMP };
  assert.equal(zoomAt(preview, 2), null);
  assert.equal(zoomAt(preview, 3).transform, 'translate(0%, 0%) scale(1)');
  // Fully in: the box's middle is brought to the middle of the frame.
  assert.equal(
    zoomAt(preview, 5).transform,
    'translate(68.75%, 68.75%) scale(2.5)',
  );
  // Back out by the end.
  assert.match(zoomAt(preview, 7.999).transform, /scale\(1(\.00\d)?\)$/);
  // Framed, it zooms from the frame's own size.
  page.look.frame = true;
  const framed = { ...focusPreview(page), ramp: RAMP };
  assert.match(zoomAt(framed, 5).transform, /scale\(2\.15\)$/);
});

test('a trim and the person’s own cuts are cut too', async (t) => {
  const record = { duration: 20, quiet: [{ from: 5, to: 7 }] };
  const made = plan(record, {
    silences: true,
    manual: [{ from: 10, to: 12 }],
    trim: { from: 1, to: 18 },
  });
  assert.deepEqual(made.cuts, [
    { from: 0, to: 1 },
    { from: 5, to: 7 },
    { from: 10, to: 12 },
    { from: 18, to: 20 },
  ]);
  assert.equal(made.length, 13);
  // A trim and a cut are changes of their own; nonsense is refused.
  const f = await recorded(t);
  const id = f.record().id;
  const none = { silences: false, subtitles: false, title: false, chapters: false };
  await f.command('makeVersion', { id, ...none, trim: { from: 5, to: 2 } });
  await f.command('makeVersion', { id, ...none, manual: [{ from: 1 }] });
  assert.equal(f.calls.filter(([n]) => n === 'makeVersion').length, 0);
  await f.command('makeVersion', { id, ...none, manual: [{ from: 1, to: 2 }] });
  assert.equal(f.calls.filter(([n]) => n === 'makeVersion').length, 1);
});
