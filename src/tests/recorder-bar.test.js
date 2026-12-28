// The recorder bar without a window: its count-in, its markup in each state, the chooser's
// pictures and the place it remembers.
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { createSourcePreviews } = require('../main/source-previews');
const { createPrefs } = require('../main/prefs');

// A state with what the bar reads; `over` replaces parts of it.
const state = (over = {}) => ({
  phase: 'idle',
  elapsed: 0,
  account: { status: 'signed-in' },
  permissions: { screen: true, mic: true },
  sources: { screen: 'display:1', window: '', mic: true, camera: false },
  channels: { displays: [{ id: 'display:1', name: 'Built-in' }] },
  windows: { supported: true, list: [] },
  muted: {},
  recordings: [],
  ...over,
});
const count = (html, text) => html.split(text).length - 1;

test('the count goes 3, 2, 1, chimes, then starts; it can be stopped until the start is sent', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { countIn, counting, cancelCount, endCount, STARTING } = await import(
      '../ui/bar/countdown.js'
    );
    const went = [];
    // Time passes in small steps, so a timer set by a timer is run in its turn.
    const pass = (ms) => {
      for (let t = 0; t < ms; t += 100) mock.timers.tick(100);
    };
    const begin = (chimeMs) =>
      countIn(() => {}, { chime: () => (went.push('chime'), chimeMs), start: () => went.push('start') });
    begin(560);
    assert.equal(counting(), 3);
    pass(800);
    assert.equal(counting(), 2);
    assert.equal(cancelCount(() => {}), true, 'stopped while counting');
    assert.equal(counting(), 0);
    pass(5000);
    assert.deepEqual(went, [], 'a stopped count starts nothing');

    begin(560);
    pass(2400);
    assert.equal(counting(), STARTING);
    assert.deepEqual(went, ['chime']);
    assert.equal(cancelCount(() => {}), true, 'stopped during the chime');
    pass(5000);
    assert.deepEqual(went, ['chime'], 'nothing was sent');

    begin(0); // the chime is off: the start follows the count at once
    pass(2500);
        assert.deepEqual(went, ['chime', 'chime', 'start']);
    assert.equal(cancelCount(() => {}), false, 'too late once the start is sent');
    assert.equal(counting(), STARTING);
    pass(3000);
    assert.equal(counting(), 0, 'a start that is refused gives the button back');
    endCount();
  } finally {
    mock.timers.reset();
  }
});

test('a problem already showing does not end the count; one after the start was sent does', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { countIn, counting, sawProblem, endCount, STARTING } = await import(
      '../ui/bar/countdown.js'
    );
    const pass = (ms) => {
      for (let t = 0; t < ms; t += 100) mock.timers.tick(100);
    };
    // The last recording's stop needs attention: Record is still allowed.
    let problem = { kind: 'stop', message: 'The last recording needs attention.' };
    const went = [];
    countIn(() => {}, {
      chime: () => 560,
      start: () => went.push('start'),
      problem: () => problem,
    });
    pass(2400);
    assert.equal(counting(), STARTING, 'in the chime');
    assert.equal(sawProblem(problem), false, 'a state broadcast during the chime');
    pass(600);
    assert.deepEqual(went, ['start'], 'the chime is followed by the start');
    assert.equal(sawProblem({ ...problem }), false, 'the same problem, after the start');
    assert.equal(counting(), STARTING);
    problem = { kind: 'permission', message: 'Allow the screen first.' };
    assert.equal(sawProblem(problem), true, 'the start was refused');
    assert.equal(counting(), 0);

    // Cleared after the start, then the same words again: a new refusal.
    problem = { kind: 'source', message: 'Choose it again.' };
    countIn(() => {}, { chime: () => 0, start() {}, problem: () => problem });
    pass(2500);
    assert.equal(sawProblem(null), false);
    assert.equal(sawProblem(problem), true);
    endCount();
  } finally {
    mock.timers.reset();
  }
});

test('a second click within 0.3 s of Record does not stop its own count', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const { countIn, counting, cancelCount, endCount } = await import('../ui/bar/countdown.js');
    countIn(() => {}, { chime: () => 0, start() {} });
    mock.timers.tick(150);
    assert.equal(cancelCount(() => {}, { notWithin: 300 }), true, 'the press is taken');
    assert.equal(counting(), 3, 'and the count goes on');
    mock.timers.tick(200);
    assert.equal(cancelCount(() => {}, { notWithin: 300 }), true);
    assert.equal(counting(), 0, 'a press after that stops it');
    // The shortcut and Esc stop it at once.
    countIn(() => {}, { chime: () => 0, start() {} });
    assert.equal(cancelCount(() => {}), true);
    assert.equal(counting(), 0);
    endCount();
  } finally {
    mock.timers.reset();
  }
});

test('the bar has the same buttons in every state, and the unused ones do nothing', async () => {
  const { recorderBar } = await import('../ui/bar/bar.js');
  const idle = recorderBar(state());
  const live = recorderBar(state({ phase: 'recording', elapsed: 5 }));
  const starting = recorderBar(state({ phase: 'starting' }));
  for (const html of [idle, live, starting])
    assert.equal(count(html, '<button'), 10, 'close, seven in the section, ⋮, the main button');
  // Before a recording: the chooser, the microphone, the camera; the rest collapsed, and the
  // rule before Discard with them.
  assert.equal(count(idle, 'gone'), 5);
  assert.doesNotMatch(idle, /data-chooser="(discard|restart)"/);
  assert.match(idle, /data-chooser="display"/);
  assert.match(idle, /data-bar="start"/);
  // A collapsed button carries no command and is out of the tab order.
  for (const gone of idle.match(/<button[^>]*gone[^>]*>/g))
    assert.ok(!/data-command|data-ui/.test(gone) && /tabindex="-1"/.test(gone), gone);
  // Recording: Pause in the first place, Stop with the time; Mark is in the ⋮ menu.
  assert.match(live, /data-command="pause"/);
  assert.doesNotMatch(live, /data-command="mark"/);
  assert.match(live, /data-chooser="menu"/);
  assert.match(live, /data-command="stop"[\s\S]*0:05/);
  assert.equal(count(live, 'gone'), 2, 'the coach and Hide window, with neither in use');
  // Start over and Discard close the section, after a rule, and ask first.
  assert.match(
    live,
    /class="rb-div "[\s\S]*data-chooser="restart" aria-haspopup="dialog" aria-expanded="false"[\s\S]*aria-label="Start over"[\s\S]*data-chooser="discard" aria-haspopup="dialog" aria-expanded="false"[\s\S]*aria-label="Discard"/,
  );
  // While the recorder opens nothing can be pressed.
  assert.match(starting, /class="rb-go counting" disabled/);
  assert.match(starting, /inert/);
  // Stopped: back to the choosing layout, saying so until the recording is handed over.
  const stopping = recorderBar(state({ phase: 'stopping' }));
  assert.match(stopping, /disabled aria-label="Stopping…"/);
  assert.equal(count(stopping, 'gone'), 5);
});

test('Discard and Start over ask in a card drawn by the bar, only while recording', async () => {
  const { recorderBar } = await import('../ui/bar/bar.js');
  const { chooser } = await import('../ui/panel/sources.js');
  chooser.toggle('discard');
  try {
    for (const phase of ['recording', 'paused']) {
      const html = recorderBar(state({ phase }));
      assert.match(html, /role="alertdialog"/);
      assert.match(html, /Discard this recording\?[\s\S]*You can bring it back from Recordings for 7 days\./);
      assert.match(html, /data-confirm="keep">Keep recording[\s\S]*data-confirm="discard">Discard/, 'Keep recording first');
      assert.match(html, /data-chooser="discard" aria-haspopup="dialog" aria-expanded="true"/);
    }
    assert.doesNotMatch(recorderBar(state()), /alertdialog/, 'nothing to discard between recordings');
    chooser.close();
    chooser.toggle('restart');
    const html = recorderBar(state({ phase: 'recording' }));
    assert.match(html, /Start over\?[\s\S]*This recording is discarded and a new one starts\./);
    assert.match(html, /data-confirm="keep">Keep recording[\s\S]*data-confirm="restart">Start over/);
    // Docked in the main window, data-ask is the recording page's Ask AI (actions.js).
    assert.doesNotMatch(html, /data-ask=/);
  } finally {
    chooser.close();
  }
});

test('sources are switched only when the engine will take it, and names are escaped', async () => {
  const { recorderBar } = await import('../ui/bar/bar.js');
  const stuck = recorderBar(state({ phase: 'stopping' }));
  assert.doesNotMatch(stuck, /data-chooser="display"/);
  assert.doesNotMatch(stuck, /data-command="setSource"/);
  // The last recording still being processed does not stand in the way of the next one.
  const processing = recorderBar(
    state({ phase: 'saving', sessionId: 's1', recordings: [{ sessionId: 's1', recordingId: 'r1' }] }),
  );
  assert.match(processing, /data-chooser="display"/);
  assert.match(processing, /data-command="setSource"/);
  assert.match(processing, /data-bar="start"/);
  const named = recorderBar(
    state({ channels: { displays: [{ id: 'display:1', name: '<b>"x"</b>' }] } }),
  );
  assert.doesNotMatch(named, /<b>"x"<\/b>/);
  // What needs saying goes under the bar when there is no room above.
  const blocked = state({ permissions: { screen: false, mic: true } });
  assert.match(recorderBar(blocked), /rb-above">\s*<p class="rb-tip warn"/);
  assert.match(recorderBar(blocked, { below: true }), /rb-below"><p class="rb-tip warn"/);
});

test("the chooser's pictures: none unless allowed, kept a few seconds, none for a shared title", async () => {
  let asked = 0;
  const shot = { isEmpty: () => false, toDataURL: () => 'data:image/png;base64,AA' };
  const capturer = {
    async getSources() {
      asked += 1;
      return [
        { id: 'screen:1:0', display_id: '1', name: 'Screen', thumbnail: shot },
        { id: 'window:1:0', name: 'Notes', thumbnail: shot },
        { id: 'window:2:0', name: 'New Tab', thumbnail: shot },
        { id: 'window:3:0', name: 'New Tab', thumbnail: shot },
      ];
    },
  };
  const screen = {
    getAllDisplays: () => [{ id: 1, size: { width: 1440, height: 900 }, scaleFactor: 2 }],
  };
  const list = (...titles) => ({
    channels: { displays: [{ id: 'display:1' }] },
    windows: { list: titles.map((title, i) => ({ id: `w${i}`, title })) },
  });
  let allowed = false;
  const previews = createSourcePreviews({ capturer, screen, allowed: () => allowed });
  assert.deepEqual(await previews.capture(list('Notes')), { screens: {}, windows: {} });
  allowed = true;
  previews.clear();
  const first = await previews.capture(list('Notes', 'New Tab'));
  assert.equal(first.screens['display:1'].size, '2880 × 1800');
  assert.deepEqual(Object.keys(first.windows), ['w0'], 'two windows share "New Tab"');
  const before = asked;
  await previews.capture(list('Notes', 'New Tab'));
  assert.equal(asked, before, 'the same list within a few seconds is not taken again');
  await previews.capture(list('Notes'));
  assert.equal(asked, before + 1, 'a new list is');
});

test("the bar's place is a point or nothing", () => {
  const prefs = createPrefs(null);
  assert.equal(prefs.all().barAt, null);
  assert.equal(prefs.set('barAt', { x: 700.4, y: 820, extra: 1 }), true);
  assert.deepEqual(prefs.all().barAt, { x: 700.4, y: 820 });
  for (const bad of ['left', { x: 'a', y: 1 }, { x: NaN, y: 1 }, 7])
    assert.equal(prefs.set('barAt', bad), false, JSON.stringify(bad));
  assert.equal(prefs.set('barAt', null), true);
});

test('the camera button opens a list of cameras and "Camera off", during a recording too', async () => {
  const { recorderBar } = await import('../ui/bar/bar.js');
  const { chooser } = await import('../ui/panel/sources.js');
  chooser.toggle('camera');
  try {
    const off = recorderBar(state());
    assert.match(off, /class="rb-pop cams"/);
    assert.match(off, /No camera found\./); // none listed in this test
    assert.match(off, /class="rbp-row on" data-camera-off/, 'off is ticked while the camera is off');
    const live = recorderBar(
      state({ phase: 'recording', sources: { screen: 'display:1', window: '', mic: true, camera: true } }),
    );
    assert.match(live, /class="rb-pop cams"/);
    assert.match(live, /class="rbp-row " data-camera-off/);
    // It opens a list: not a switch for a screen reader.
    const button = /<button[^>]*data-chooser="camera"[^>]*>/.exec(live)[0];
    assert.match(button, /aria-haspopup="dialog"/);
    assert.match(button, /aria-expanded="true"/);
    assert.doesNotMatch(button, /aria-pressed/);
  } finally {
    chooser.close();
  }
});

test('the ⋮ menu is drawn by the bar: a note while recording, AI Assist for the next recording', async () => {
  const { recorderBar } = await import('../ui/bar/bar.js');
  const { chooser } = await import('../ui/panel/sources.js');
  const rows = (html) =>
    [...html.matchAll(/<button\s+class="rbp-row"[^>]*>\s*<span class="rbp-meta"><b>([^<]*)<\/b>/g)].map((m) => m[1]);
  chooser.toggle('menu');
  try {
    const idle = recorderBar(state({ practice: { on: true } }));
    assert.deepEqual(rows(idle), ['AI Assist mode…', 'Speaker notes', 'Open Home', 'Settings…', 'Quit Record.md']);
    assert.match(idle, /aria-pressed="true"\s+data-menu="assist"/);
    // A list of buttons, as the app's other menus are: no ARIA menu roles, and ⋮ opens no "menu".
    assert.doesNotMatch(idle, /role="menu|menuitem|aria-haspopup="menu"/);
    assert.match(idle, /class="rb-pop menu" role="group" aria-label="More"/);
    // Without AI Assist in the engine there is no row for it.
    assert.deepEqual(rows(recorderBar(state())), ['Speaker notes', 'Open Home', 'Settings…', 'Quit Record.md']);
    const live = recorderBar(state({ phase: 'recording', practice: { on: true } }));
    assert.equal(rows(live)[0], 'Add a note…');
    assert.match(live, /data-menu="assist"\s+disabled/, 'chosen before a recording, not during one');
    // Open speaker notes are ticked.
    assert.match(recorderBar(state(), { notes: true }), /aria-pressed="true"\s+data-menu="notes"/);
  } finally {
    chooser.close();
  }
});

test("AI Assist's card on the bar: the switch, then the goal and presets once it is on", async () => {
  const { recorderBar } = await import('../ui/bar/bar.js');
  const { chooser } = await import('../ui/panel/sources.js');
  chooser.toggle('assist');
  try {
    const off = recorderBar(state({ practice: { on: false, goal: '' } }));
    assert.match(off, /role="dialog" aria-label="AI Assist mode"/);
    assert.match(off, /data-practice="true"/);
    assert.equal(count(off, 'data-preset='), 0, 'no goal or presets while it is off');
    const on = recorderBar(state({ practice: { on: true, goal: '2-minute pitch: problem, one number, the ask' } }));
    assert.equal(count(on, 'data-preset='), 5);
    assert.match(on, /class="chip on" data-preset="1" aria-pressed="true">Pitch/);
    assert.match(on, /data-practice-goal[^>]*value="2-minute pitch/);
    // The lit button opens it rather than turning AI Assist off.
    assert.match(on, /data-chooser="assist"[^>]*aria-expanded="true"/);
    // Not during a recording: the button works the live tips then.
    assert.doesNotMatch(recorderBar(state({ phase: 'recording', practice: { on: true, goal: '' } })), /aria-label="AI Assist mode" data-enter/);
  } finally {
    chooser.close();
  }
});

test('a chooser opened while the last one folds away is not closed by that fold', async () => {
  const { foldChooser, stopFolding } = await import('../ui/bar/bar.js');
  const { chooser } = await import('../ui/panel/sources.js');
  const classes = new Set();
  // The bar draws every chooser in the one .rb-pop element (morph keeps it).
  const pop = {
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
  };
  const root = { querySelector: (s) => (s === '.rb-pop' ? pop : null) };
  globalThis.matchMedia = () => ({ matches: false });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    chooser.close();
    chooser.toggle('display');
    foldChooser(root, () => {}, 550); // a pick lights, then folds
    mock.timers.tick(600); // the fold has begun: 'closing' is on
    stopFolding(root); // the camera button, before the fold ends
    chooser.close();
    chooser.toggle('camera');
    mock.timers.tick(1000);
    assert.equal(chooser.current(), 'camera');
    assert.ok(!classes.has('closing'));
    // Once called off, a later fold still works.
    foldChooser(root, () => {}, 0);
    mock.timers.tick(10);
    mock.timers.tick(200);
    assert.equal(chooser.current(), null);
  } finally {
    mock.timers.reset();
    delete globalThis.matchMedia;
    chooser.close();
  }
});

test("the chooser's pictures are escaped like every other value put in its markup", async () => {
  const { loadPreviews } = await import('../ui/shared/source-previews.js');
  const { sourceChooser } = await import('../ui/shared/source-chooser.js');
  const bad = 'x" onerror="alert(1)';
  globalThis.window = {
    bloom: {
      sourcePreviews: async () => ({
        screens: { 'display:1': { image: bad, size: '' } },
        windows: { 'w:1': bad },
      }),
    },
  };
  try {
    await new Promise((resolve) => loadPreviews(resolve));
    const s = state({
      windows: { supported: true, list: [{ id: 'w:1', app: 'App', title: 'T' }] },
    });
    for (const tab of ['displays', 'windows']) {
      const html = sourceChooser(s, tab);
      assert.match(html, /<img src="x&quot; onerror=&quot;alert\(1\)"/, tab);
      assert.doesNotMatch(html, /onerror="/, tab);
    }
  } finally {
    delete globalThis.window;
  }
});


// Just enough of the DOM for morph: elements with a class and children, and text.
function fakeDom() {
  class Node_ {
    constructor() {
      this.parentNode = null;
      this.childNodes = [];
    }
    remove() {
      if (!this.parentNode) return;
      const list = this.parentNode.childNodes;
      list.splice(list.indexOf(this), 1);
      this.parentNode = null;
    }
    get lastChild() {
      return this.childNodes.at(-1) || null;
    }
    adopt(node) {
      node.remove();
      node.parentNode = this;
      return node;
    }
    appendChild(node) {
      this.childNodes.push(this.adopt(node));
      return node;
    }
    insertBefore(node, ref) {
      this.adopt(node);
      this.childNodes.splice(this.childNodes.indexOf(ref), 0, node);
      return node;
    }
    replaceChild(node, old) {
      this.adopt(node);
      this.childNodes.splice(this.childNodes.indexOf(old), 1, node);
      old.parentNode = null;
      return old;
    }
  }
  class Element extends Node_ {
    constructor(name, attrs = {}, children = []) {
      super();
      this.nodeType = 1;
      this.nodeName = name.toUpperCase();
      this.attrs = new Map(Object.entries(attrs));
      for (const child of children) this.appendChild(child);
    }
    get attributes() {
      return [...this.attrs].map(([name, value]) => ({ name, value }));
    }
    get classList() {
      return (this.attrs.get('class') || '').split(' ').filter(Boolean);
    }
    hasAttribute(name) {
      return this.attrs.has(name);
    }
    getAttribute(name) {
      return this.attrs.has(name) ? this.attrs.get(name) : null;
    }
    setAttribute(name, value) {
      this.attrs.set(name, value);
    }
    removeAttribute(name) {
      this.attrs.delete(name);
    }
  }
  const el = (name, cls, children = []) => new Element(name, cls ? { class: cls } : {}, children);
  return { el };
}

test('a note being written keeps its field when the ⋮ menu folds away above it, or a notice comes', async () => {
  const { morphChildren } = await import('../ui/shared/morph.js');
  globalThis.Node = { ELEMENT_NODE: 1, TEXT_NODE: 3, COMMENT_NODE: 8 };
  try {
    const { el } = fakeDom();
    const note = () => el('form', 'rb-note', [el('span', 'rb-note-at'), el('input')]);
    // Add a note… from the ⋮ menu: the note opens while the menu is still folding away.
    const field = note();
    const input = field.childNodes[1];
    const above = el('div', 'rb-above', [el('div', 'rb-pop menu'), field]);
    morphChildren(above, el('div', 'rb-above', [note()]));
    assert.equal(above.childNodes.length, 1);
    assert.equal(above.childNodes[0], field, 'the same form');
    assert.equal(field.childNodes[1], input, 'the same field, which has the keyboard');
    // A notice comes above it, then a line saying what happened below it: the field stays.
    morphChildren(above, el('div', 'rb-above', [el('div', 'rb-notes'), note(), el('p', 'rb-tip said')]));
    assert.deepEqual(above.childNodes.map((n) => n.classList[0]), ['rb-notes', 'rb-note', 'rb-tip']);
    assert.equal(above.childNodes[1], field);
    assert.equal(field.childNodes[1], input);
    // Anything else is still brought in line in place.
    const pop = el('div', 'rb-pop');
    const below = el('div', 'rb-below', [pop]);
    morphChildren(below, el('div', 'rb-below', [el('div', 'rb-pop menu')]));
    assert.equal(below.childNodes[0], pop);
    assert.equal(pop.getAttribute('class'), 'rb-pop menu');
    morphChildren(below, el('div', 'rb-below', [el('p', 'rb-tip')]));
    assert.deepEqual(below.childNodes.map((n) => n.nodeName), ['P']);
  } finally {
    delete globalThis.Node;
  }
});

test('a source lost during the chime sends no Start and the remaining display can be chosen', async () => {
  const { countIn, counting } = await import('../ui/bar/countdown.js');
  const { recorderBar } = await import('../ui/bar/bar.js');
  const s = state({ windows: { supported: false, list: [] } });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const begin = () => countIn(() => {}, {
      chime: () => 500,
      start: () => assert.fail('unexpected Start'),
      canRecord: () => !s.reselect,
    });
    begin();
    for (let i = 0; i < 3; i++) mock.timers.tick(800);
    s.reselect = 'A selected recording source is unavailable. Choose it again.';
    mock.timers.tick(500);
    begin();
    assert.equal(counting(), 0);
    const html = recorderBar(s);
    assert.match(html, /data-chooser="display"/);
    assert.match(html, /data-bar="start"[^>]*disabled/);
  } finally {
    mock.timers.reset();
  }
});
