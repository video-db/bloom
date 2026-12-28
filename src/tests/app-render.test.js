// The renderer's side of the clock and of AI Assist's readings: app.js itself, loaded as the tray
// panel on a small stand-in page. A tick moves the clocks without drawing the page again, and new
// readings take the old ones' place without drawing it again either.
const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

// Anything the page asks for that this test does not look at: callable, readable, settable.
function anything() {
  const fn = function () {
    return proxy;
  };
  const proxy = new Proxy(fn, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : proxy),
    set: () => true,
    apply: () => proxy,
  });
  return proxy;
}

// The page's #root, as markup: what app.js writes, found again by the few selectors it reads.
function stagePage() {
  const page = { html: '', redraws: 0, swaps: 0 };
  // The element whose opening tag starts at `from`, to its matching end tag.
  function span(from) {
    const tag = /^<([a-z]+)/.exec(page.html.slice(from))[1];
    const pattern = new RegExp(`<${tag}\\b|</${tag}>`, 'g');
    pattern.lastIndex = from;
    let depth = 0;
    for (let m; (m = pattern.exec(page.html)); ) {
      depth += m[0].startsWith('</') ? -1 : 1;
      if (!depth) return [from, m.index + m[0].length];
    }
    throw new Error('unbalanced markup');
  }
  const found = (selector) => {
    const pattern =
      selector === '[data-clock]'
        ? /<[a-z]+[^>]*\sdata-clock[\s>]/g
        : selector === '.coach-metrics'
          ? /<[a-z]+ class="coach-metrics"/g
          : null;
    if (!pattern) return [];
    const list = [];
    for (let m; (m = pattern.exec(page.html)); ) {
      const at = m.index;
      list.push({
        get textContent() {
          const [from, to] = span(at);
          return page.html.slice(from, to).replace(/<[^>]*>/g, '');
        },
        set textContent(text) {
          const [from, to] = span(at);
          const open = page.html.slice(from, page.html.indexOf('>', from) + 1);
          const tag = /^<([a-z]+)/.exec(open)[1];
          page.html = page.html.slice(0, from) + open + text + `</${tag}>` + page.html.slice(to);
        },
        set outerHTML(markup) {
          const [from, to] = span(at);
          page.html = page.html.slice(0, from) + markup + page.html.slice(to);
          page.swaps++;
        },
      });
    }
    return list;
  };
  const root = new Proxy(anything(), {
    get: (target, key) => {
      if (key === 'innerHTML') return page.html;
      if (key === 'querySelectorAll') return (selector) => found(selector);
      if (key === 'querySelector') return (selector) => found(selector)[0] || null;
      if (key === 'contains') return () => false;
      return target[key];
    },
    set: (_t, key, value) => {
      if (key === 'innerHTML') {
        page.html = value;
        page.redraws++;
      }
      return true;
    },
  });
  return { page, root };
}

test('the tray panel: a tick moves its clocks and new readings take their place, without a redraw', async () => {
  const { page, root } = stagePage();
  const listeners = {};
  const sent = [];
  const document = new Proxy(anything(), {
    get: (target, key) => {
      if (key === 'querySelector') return (selector) => (selector === '#root' ? root : anything());
      if (key === 'getElementById') return () => null;
      if (key === 'fullscreenElement') return null;
      if (key === 'activeElement') return null;
      return target[key];
    },
  });
  let delivered;
  const state = {
    sample: false,
    phase: 'recording',
    elapsed: 61,
    sessionId: 's1',
    account: { status: 'signed-in', label: 'me' },
    permissions: { screen: true, mic: true },
    recorder: { status: 'ready' },
    sources: { screen: 'display:1', window: '', mic: true, systemAudio: false, camera: false },
    channels: { displays: [{ id: 'display:1', name: 'Display' }], mics: [], systemAudio: [] },
    muted: { mic: false, systemAudio: false },
    windows: { supported: false, list: [] },
    recordings: [],
    recent: [],
    pending: [],
    marks: [],
    practice: { on: true, goal: 'Pitch' },
    coach: {
      status: 'live',
      goal: 'Pitch',
      muted: false,
      tip: null,
      tips: [],
      checks: [],
      readings: { pace: 120, fillers: { total: 0, top: [] }, longestPause: 1, target: null, range: null },
    },
    prefs: { practiceTips: 'panel', onboardingComplete: true },
    capabilities: {},
  };
  Object.assign(globalThis, {
    document,
    location: { search: '?surface=panel', hash: '' },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    window: {
      addEventListener() {},
      bloom: {
        getState: () => new Promise((resolve) => (delivered = resolve)),
        onState: (fn) => (listeners.state = fn),
        onElapsed: (fn) => (listeners.elapsed = fn),
        onView() {},
        onBar() {},
        onCollectionAction() {},
        command: (name) => sent.push(name),
        ui: (name, args) => sent.push([name, args]),
      },
    },
  });
  globalThis.window.document = document;
  await import(pathToFileURL(path.join(__dirname, '..', 'ui', 'app.js')).href);
  delivered(state);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.redraws, 1, 'drawn once when it opens');
  assert.match(page.html, /class="coach-metrics"/, 'with the live readings');
  const clocks = () => root.querySelectorAll('[data-clock]').map((node) => node.textContent);
  assert.ok(clocks().length >= 2, 'the recording’s time and the take’s length');
  assert.ok(clocks().every((text) => text === '1:01'));
  const heights = () => sent.filter((item) => item[0] === 'panel-height').length;
  const reported = heights();

  // A tick: the clocks move; nothing is drawn again.
  listeners.elapsed(75);
  assert.ok(clocks().every((text) => text === '1:15'), 'the clocks show the new time');
  assert.equal(page.redraws, 1, 'no redraw for the time');

  // New readings: they take the old ones' place, and the panel's height is said again.
  listeners.state({ ...state, elapsed: 75, coach: { ...state.coach, readings: { ...state.coach.readings, pace: 182 } } });
  assert.equal(page.redraws, 1, 'no redraw for a reading');
  assert.equal(page.swaps, 1, 'the readings were put in place');
  assert.match(page.html, />182</, 'the new pace shows');
  assert.doesNotMatch(page.html, />120</, 'the old pace has gone');
  assert.ok(clocks().every((text) => text === '1:15'), 'the swapped readings show the time too');
  assert.equal(heights(), reported + 1);

  // A tip is more than a reading: the panel is drawn again.
  listeners.state({ ...state, elapsed: 75, coach: { ...state.coach, tip: { id: 't1', text: 'Slow down', reason: 'Fast' } } });
  assert.equal(page.redraws, 2);
});
