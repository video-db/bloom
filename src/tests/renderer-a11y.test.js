// Keyboard and screen-reader behaviour of the redrawn windows: what is announced, the menus,
// the tabs, moving Make's blocks and boxes with the keys, and what is not redrawn.
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');

// Just enough of an element for these handlers: attributes, dataset, class, children by query.
function element({ tag = 'div', attrs = {}, text = '', parent = null } = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    attrs: { ...attrs },
    textContent: text,
    style: {},
    parent,
    children: [],
    open: true,
    focused: 0,
    clicked: 0,
    get id() {
      return el.attrs.id;
    },
    set id(value) {
      el.attrs.id = value;
    },
    get className() {
      return el.attrs.class || '';
    },
    set className(value) {
      el.attrs.class = value;
    },
    getAttribute: (name) => (name in el.attrs ? el.attrs[name] : null),
    setAttribute: (name, value) => {
      el.attrs[name] = String(value);
    },
    hasAttribute: (name) => name in el.attrs,
    get dataset() {
      return Object.fromEntries(
        Object.entries(el.attrs)
          .filter(([name]) => name.startsWith('data-'))
          .map(([name, value]) => [
            name.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase()),
            value,
          ]),
      );
    },
    classList: {
      toggle: (name, on) => {
        const list = new Set((el.attrs.class || '').split(' ').filter(Boolean));
        if (on) list.add(name);
        else list.delete(name);
        el.attrs.class = [...list].join(' ');
      },
    },
    matches: (selector) => matches(el, selector),
    closest: (selector) => {
      for (let at = el; at; at = at.parent) if (matches(at, selector)) return at;
      return null;
    },
    contains: (other) => {
      for (let at = other; at; at = at.parent) if (at === el) return true;
      return false;
    },
    append(...kids) {
      for (const kid of kids) {
        kid.parent = el;
        el.children.push(kid);
      }
      return el;
    },
    all: () => el.children.flatMap((kid) => [kid, ...kid.all()]),
    querySelectorAll: (selector) => el.all().filter((kid) => matches(kid, selector)),
    querySelector: (selector) => el.querySelectorAll(selector)[0] || null,
    focus() {
      el.focused++;
      globalThis.document.activeElement = el;
    },
    click() {
      el.clicked++;
    },
  };
  return el;
}
// Selectors as these tests use them: a list of tag.class[attr="value"][attr] parts.
function matches(el, selector) {
  return selector.split(',').some((one) => {
    const s = one.trim();
    const tag = /^[a-z][a-z0-9]*/i.exec(s)?.[0];
    if (tag && el.tagName !== tag.toUpperCase()) return false;
    for (const [, cls] of s.matchAll(/\.([\w-]+)/g))
      if (!(el.attrs.class || '').split(' ').includes(cls)) return false;
    for (const [, name, value] of s.matchAll(/\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]/g)) {
      if (name === 'open') {
        if (!el.open) return false;
        continue;
      }
      if (!(name in el.attrs)) return false;
      if (value !== undefined && el.attrs[name] !== value) return false;
    }
    return true;
  });
}
// A root that keeps its listeners, so a test can send it events.
function rootWith(...kids) {
  const root = element({ attrs: { id: 'root' } });
  root.append(...kids);
  const listeners = {};
  root.addEventListener = (type, fn) => (listeners[type] ||= []).push(fn);
  root.send = (type, event) => {
    for (const fn of listeners[type] || []) fn(event);
  };
  root.ownerDocument = globalThis.document;
  return root;
}
const key = (target, name, extra = {}) => ({
  key: name,
  target,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  prevented: false,
  preventDefault() {
    this.prevented = true;
  },
  ...extra,
});
// A page document whose body keeps the announcer regions, as app.html has them.
function fakeDocument() {
  const body = element({ tag: 'body' });
  body.append(
    element({ attrs: { id: 'announcer', 'aria-live': 'polite' } }),
    element({ attrs: { id: 'alerter', 'aria-live': 'assertive' } }),
  );
  const listeners = {};
  const doc = {
    body,
    activeElement: body,
    getElementById: (id) => body.all().find((el) => el.attrs.id === id) || null,
    createElement: (tag) => element({ tag }),
    addEventListener: (type, fn) => (listeners[type] ||= []).push(fn),
    send: (type, event) => {
      for (const fn of listeners[type] || []) fn(event);
    },
  };
  return doc;
}
function withDom(fn) {
  return async () => {
    globalThis.document = fakeDocument();
    globalThis.window = {
      bloom: { command() {}, ui() {}, onCollectionAction() {} },
      addEventListener() {},
    };
    try {
      await fn();
    } finally {
      delete globalThis.document;
      delete globalThis.window;
    }
  };
}

test(
  'status text is said from a region outside the page, once, even though the page is redrawn',
  withDom(async () => {
    const { watchStatus } = await import('../ui/shared/announce.js');
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const say = watchStatus();
      const page = (...regions) => rootWith(...regions);
      const status = (text) => element({ attrs: { role: 'status' }, text });
      // The first drawing is only taken note of, as a page's own regions are on load.
      say(page(status('Processing 40%')));
      mock.timers.tick(100);
      const polite = document.getElementById('announcer');
      assert.ok(polite && !polite.parent?.attrs?.id, 'the region is outside the page');
      assert.equal(polite.attrs['aria-live'], 'polite');
      assert.equal(polite.textContent, '');
      // Redrawn: a new root with new elements; what is new is said from the same region.
      const first = status('Ready to play');
      say(page(first));
      assert.equal(first.attrs['aria-live'], 'off', "the page's own region is quiet");
      mock.timers.tick(100);
      assert.equal(polite.textContent, 'Ready to play');
      assert.equal(document.getElementById('announcer'), polite, 'the same element, kept');
      // Drawn again with the same words: nothing new is said.
      polite.textContent = '';
      say(page(status('Ready to play')));
      mock.timers.tick(100);
      assert.equal(polite.textContent, '');
      // An alert goes to the assertive region; hidden regions are not read.
      const hidden = element({ attrs: { hidden: '' } });
      hidden.append(element({ attrs: { role: 'status' }, text: 'Not shown' }));
      say(page(element({ attrs: { role: 'alert' }, text: 'Upload failed' }), hidden));
      mock.timers.tick(100);
      assert.equal(document.getElementById('alerter').textContent, 'Upload failed');
      assert.equal(document.getElementById('alerter').attrs['aria-live'], 'assertive');
      assert.equal(polite.textContent, '');
    } finally {
      mock.timers.reset();
    }
  }),
);

test(
  'a toast is announced from the region, and a newer toast takes the older one’s timers',
  withDom(async () => {
    const { toast } = await import('../ui/shared/toast.js');
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      toast('Copied for AI', 'paste into any assistant');
      const first = document.body.querySelector('.toast');
      assert.equal(first.getAttribute('role'), null, 'not a region filled as it is made');
      first.remove = () => {
        first.gone = true;
      };
      mock.timers.tick(100);
      assert.equal(
        document.getElementById('announcer').textContent,
        'Copied for AI · paste into any assistant',
      );
      mock.timers.tick(1000);
      toast('Request copied');
      assert.ok(first.gone);
      // The first toast's timers would have faded it at 3.2 s; they were cleared.
      first.attrs.class = 'toast';
      mock.timers.tick(2500);
      assert.equal(first.attrs.class, 'toast');
    } finally {
      mock.timers.reset();
    }
  }),
);

test(
  'Esc closes an open menu and gives the keyboard back to its button, with no redraw',
  withDom(async () => {
    const { bindActions } = await import('../ui/actions.js');
    const summary = element({ tag: 'summary' });
    const item = element({ tag: 'button', attrs: { 'data-ask': 'claude' } });
    const ask = element({ tag: 'details', attrs: { class: 'ask-ai' } }).append(summary, item);
    const filter = element({ tag: 'details', attrs: { class: 'record-menu browse-menu' } });
    const filterSummary = element({ tag: 'summary' });
    filter.append(filterSummary);
    const more = element({ tag: 'details', attrs: { class: 'cc-more' } });
    more.open = false;
    const root = rootWith(ask, filter, more);
    const page = { tool: null, zooms: [], hides: [], manual: [], trim: null };
    let renders = 0;
    bindActions(root, {
      state: () => null,
      browse: {},
      go() {},
      setTab() {},
      page,
      activeId: () => null,
      onRecording: () => false,
      render: () => renders++,
    });
    item.focus();
    document.send('keydown', key(item, 'Escape'));
    assert.equal(ask.open, false);
    assert.equal(filter.open, false);
    assert.equal(summary.focused, 1, 'back on Ask AI');
    assert.equal(renders, 0);
    // Nothing open: Esc draws nothing.
    document.send('keydown', key(document.body, 'Escape'));
    assert.equal(renders, 0);
    // A Zoom tool in hand: Esc puts it down, which is drawn.
    page.tool = 'zoom';
    document.send('keydown', key(document.body, 'Escape'));
    assert.equal(page.tool, null);
    assert.equal(renders, 1);
    // A click elsewhere closes a menu too; a click inside it does not.
    filter.open = true;
    document.send('click', { target: filterSummary });
    assert.equal(filter.open, true);
    document.send('click', { target: root });
    assert.equal(filter.open, false);
  }),
);

test(
  'in the tray panel, Esc with nothing open closes the panel; an open menu closes first',
  withDom(async () => {
    const { bindActions } = await import('../ui/actions.js');
    const sent = [];
    window.bloom.ui = (name) => sent.push(name);
    const summary = element({ tag: 'summary' });
    const menu = element({ tag: 'details', attrs: { class: 'record-menu' } }).append(summary);
    menu.open = true;
    const root = rootWith(menu);
    const page = { tool: null, zooms: [], hides: [], manual: [], trim: null };
    bindActions(root, {
      state: () => null,
      browse: {},
      go() {},
      setTab() {},
      page,
      activeId: () => null,
      onRecording: () => false,
      render() {},
      closeOnEscape: true,
    });
    document.send('keydown', key(document.body, 'Escape'));
    assert.equal(menu.open, false);
    assert.deepEqual(sent, [], 'the menu, not the panel');
    document.send('keydown', { ...key(document.body, 'Escape'), isComposing: true });
    assert.deepEqual(sent, [], 'an input method keeps its Esc');
    document.send('keydown', key(document.body, 'Escape'));
    assert.deepEqual(sent, ['close-panel']);
  }),
);

test('the menus are disclosures with pressed choices, not ARIA menus', async () => {
  const { recording } = await import('../ui/workspace/recording.js');
  const { recordings } = await import('../ui/workspace/recordings.js');
  const { cornerCard } = await import('../ui/card/card.js');
  const record = {
    id: 'r1',
    title: 'T',
    status: 'ready',
    videoId: 'v1',
    duration: 10,
    marks: [],
    createdAt: Date.now(),
  };
  const s = { recordings: [record], account: { status: 'signed-in' }, prefs: {} };
  const page = {
    mode: 'watch',
    playing: 'original',
    choices: {},
    caption: {},
    look: {},
    zooms: [],
    hides: [],
    manual: [],
  };
  const html = [
    recording(s, 'r1', 'summary', page),
    recordings(s, { filter: 'all', order: 'newest' }),
    cornerCard({ card: { ...record, ready: true } }),
  ].join('');
  assert.doesNotMatch(html, /role="menu|menuitem/);
  assert.match(html, /aria-pressed="true"\s+data-browse="filter"\s+data-value="all"/);
  // Ready to play is a status now, so it is said when it comes.
  assert.match(cornerCard({ card: { ...record, ready: true } }), /class="cc-status" role="status"/);
});

test('the recording’s tabs are one Tab stop with a panel, and the arrow keys choose', async () => {
  const { recording } = await import('../ui/workspace/recording.js');
  const record = { id: 'r1', title: 'T', status: 'ready', videoId: 'v1', duration: 10, marks: [] };
  const s = { recordings: [record], account: { status: 'signed-in' }, prefs: {} };
  const page = { mode: 'watch', playing: 'original', choices: {}, caption: {}, look: {}, zooms: [], hides: [], manual: [] };
  const html = recording(s, 'r1', 'transcript', page);
  assert.match(html, /aria-selected="true" id="tab-transcript" aria-controls="tab-panel" tabindex="0"/);
  assert.match(html, /aria-selected="false" id="tab-summary" aria-controls="tab-panel" tabindex="-1"/);
  assert.match(html, /role="tabpanel" id="tab-panel" aria-labelledby="tab-transcript"/);

  const { tabKey } = await import('../ui/shared/tabs.js');
  globalThis.document = fakeDocument();
  try {
    const list = element({ attrs: { role: 'tablist' } });
    const tabs = ['summary', 'transcript', 'marks'].map((id) =>
      element({ tag: 'button', attrs: { role: 'tab', 'data-tab': id } }),
    );
    list.append(...tabs);
    const right = key(tabs[2], 'ArrowRight');
    assert.equal(tabKey(right), true);
    assert.ok(right.prevented);
    assert.deepEqual([tabs[0].focused, tabs[0].clicked], [1, 1], 'round to the first');
    assert.equal(tabKey(key(tabs[0], 'End')), true);
    assert.equal(tabs[2].clicked, 1);
    assert.equal(tabKey(key(tabs[0], 'ArrowDown')), false);
    assert.equal(tabKey(key(element(), 'ArrowRight')), false);
  } finally {
    delete globalThis.document;
  }
});

test('a lane block moves a second with the arrows, its end with Shift, and Delete removes it', async () => {
  const { nudgeSpan } = await import('../ui/workspace/lane-drag.js');
  const span = { from: 2, to: 5 };
  assert.deepEqual(nudgeSpan(span, 'ArrowRight', false, 10), { from: 3, to: 6 });
  assert.deepEqual(nudgeSpan(span, 'ArrowLeft', false, 10), { from: 1, to: 4 });
  assert.deepEqual(nudgeSpan({ from: 0, to: 3 }, 'ArrowLeft', false, 10), { from: 0, to: 3 });
  assert.deepEqual(nudgeSpan({ from: 8, to: 10 }, 'ArrowRight', false, 10), { from: 8, to: 10 });
  assert.deepEqual(nudgeSpan(span, 'ArrowRight', true, 10), { from: 2, to: 6 });
  assert.deepEqual(nudgeSpan({ from: 2, to: 2.6 }, 'ArrowLeft', true, 10), { from: 2, to: 2.5 });
  assert.equal(nudgeSpan(span, 'ArrowUp', false, 10), undefined);
});

test(
  'nudges move a block and a trim handle in place, and draw the page once the keys stop',
  withDom(async () => {
    const { bindLaneDrag } = await import('../ui/workspace/lane-drag.js');
    const zoom = { id: 'zoom-1', from: 2, to: 5 };
    const block = element({
      tag: 'span',
      attrs: { 'data-span': 'zoom-1', 'aria-label': 'Zoom 1 · 2×, 0:02 to 0:05' },
    });
    const lanes = element({ attrs: { class: 'lanes', 'data-total': '20' } }).append(block);
    const handle = element({ tag: 'span', attrs: { 'data-trim': 'r' } });
    const outs = [0, 1].map(() => element({ tag: 'span', attrs: { class: 'tl-trim-out' } }));
    const line = element({ attrs: { 'data-timeline': '' } }).append(...outs, handle);
    const root = rootWith(lanes, line);
    let trim = null;
    const removed = [];
    let renders = 0;
    bindLaneDrag(root, {
      find: (id) => (id === zoom.id ? zoom : null),
      add() {},
      pick() {},
      remove: (id) => removed.push(id),
      trim: () => trim,
      setTrim: (next) => {
        trim = next;
      },
      render: () => renders++,
    });
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      for (let i = 0; i < 3; i++) root.send('keydown', key(block, 'ArrowRight'));
      assert.deepEqual([zoom.from, zoom.to], [5, 8]);
      assert.equal(block.style.left, '25%');
      assert.equal(block.style.width, '15%');
      assert.equal(block.attrs['aria-label'], 'Zoom 1 · 2×, 0:05 to 0:08');
      root.send('keydown', key(block, 'ArrowRight', { shiftKey: true }));
      assert.deepEqual([zoom.from, zoom.to], [5, 9]);
      assert.equal(renders, 0, 'not drawn while the keys go on');
      mock.timers.tick(300);
      assert.equal(renders, 1, 'drawn once when they stop');
      // A trim handle: the same, in place first.
      root.send('keydown', key(handle, 'ArrowLeft'));
      root.send('keydown', key(handle, 'ArrowLeft'));
      assert.deepEqual(trim, { from: 0, to: 18 });
      assert.equal(handle.style.left, '90%');
      assert.equal(outs[1].style.left, '90%');
      assert.equal(handle.attrs['aria-valuenow'], '18');
      assert.equal(renders, 1);
      mock.timers.tick(300);
      assert.equal(renders, 2);
      // Delete takes the block off its lane, and that is drawn at once.
      const del = key(block, 'Delete');
      root.send('keydown', del);
      assert.deepEqual(removed, ['zoom-1']);
      assert.ok(del.prevented);
      assert.equal(renders, 3);
    } finally {
      mock.timers.reset();
    }
  }),
);

test('a zoom’s frame and a hidden part’s box move and resize from the keyboard', async () => {
  const { zoomKey, boxKey } = await import('../ui/workspace/focus-keys.js');
  const zoom = { id: 'zoom-1', x: 0.5, y: 0.5, amount: 2 };
  assert.equal(zoomKey(zoom, 'ArrowRight', false), 'moved');
  assert.deepEqual([zoom.x, zoom.y], [0.52, 0.5]);
  assert.equal(zoomKey(zoom, 'ArrowUp', false), 'moved');
  assert.deepEqual([zoom.x, zoom.y], [0.52, 0.48]);
  // Closer and farther: + and −, or Shift with ←/↑ (a smaller frame) and →/↓ (a bigger one).
  assert.equal(zoomKey(zoom, '+', false), 'resized');
  assert.equal(zoom.amount, 2.5);
  assert.equal(zoomKey(zoom, '+', false), 'same', 'as close as it goes');
  assert.equal(zoomKey(zoom, 'ArrowRight', true), 'resized');
  assert.equal(zoom.amount, 2);
  assert.equal(zoomKey(zoom, '-', false), 'resized');
  assert.equal(zoom.amount, 1.5);
  assert.equal(zoomKey(zoom, 'Enter', false), null);
  // The frame stays inside the picture.
  const edge = { id: 'zoom-2', x: 0.75, y: 0.5, amount: 2 };
  zoomKey(edge, 'ArrowRight', false);
  assert.equal(edge.x, 0.75);

  const box = { top: 0.4, right: 0.35, bottom: 0.4, left: 0.35 };
  assert.deepEqual(boxKey(box, 'ArrowRight', false), { top: 0.4, right: 0.33, bottom: 0.4, left: 0.37 });
  assert.deepEqual(boxKey(box, 'ArrowRight', true), { top: 0.4, right: 0.33, bottom: 0.4, left: 0.35 });
  assert.deepEqual(boxKey(box, 'ArrowUp', true), { top: 0.4, right: 0.35, bottom: 0.42, left: 0.35 });
  assert.deepEqual(boxKey({ top: 0, right: 0.35, bottom: 0.8, left: 0.35 }, 'ArrowUp', false), {
    top: 0,
    right: 0.35,
    bottom: 0.8,
    left: 0.35,
  });
  assert.equal(boxKey(box, 'x', false), null);

  // On the video, the open one's frame or box takes the keyboard.
  const { focusOverlay } = await import('../ui/workspace/make-focus.js');
  const look = { frame: false, padding: 'M', crop: null };
  const z = focusOverlay({ look, hides: [], zooms: [{ ...zoom, id: 'zoom-1', from: 0, to: 5 }], focus: 'zoom-1' });
  assert.match(z, /class="zoom-frame"\s+data-drag="zoom"\s+role="group"\s+tabindex="0"\s+aria-label="Zoom 1 · 1.5×"/);
  const h = focusOverlay({ look, zooms: [], hides: [{ id: 'hide-1', from: 0, to: 5, box }], focus: 'hide-1' });
  assert.match(h, /class="hide-box"\s+data-drag="hide"\s+role="group"\s+tabindex="0"\s+aria-label="Hidden 1"/);
});

test(
  'typing the goal brings the presets up to date in place instead of redrawing',
  withDom(async () => {
    const { typedGoal } = await import('../ui/shared/typed-goal.js');
    const { PRESETS } = await import('../ui/panel/practice.js');
    const field = element({ tag: 'input', attrs: { 'data-practice-goal': '' } });
    const chips = PRESETS.map((_, i) =>
      element({ tag: 'button', attrs: { class: 'chip', 'data-preset': String(i), 'aria-pressed': 'false' } }),
    );
    const root = rootWith(field, ...chips);
    field.value = PRESETS[1][1];
    // The field does not have the keyboard: a redraw is needed.
    assert.equal(typedGoal(root, field.value), false);
    field.focus();
    assert.equal(typedGoal(root, 'something else'), false, 'the field shows another goal');
    assert.equal(typedGoal(root, field.value), true);
    assert.equal(chips[1].attrs['aria-pressed'], 'true');
    assert.equal(chips[1].attrs.class, 'chip on');
    assert.equal(chips[0].attrs['aria-pressed'], 'false');
    assert.equal(field.attrs.value, PRESETS[1][1]);
    field.value = 'My own goal';
    assert.equal(typedGoal(root, 'My own goal'), true);
    assert.equal(chips[1].attrs['aria-pressed'], 'false');
    assert.equal(chips[1].attrs.class, 'chip');
  }),
);

test(
  'a switch pressed again and again checks the truth once, after the last press',
  withDom(async () => {
    const { bindActions } = await import('../ui/actions.js');
    const toggle = element({
      tag: 'button',
      attrs: { class: 'tgl', 'data-optimistic': '', 'aria-pressed': 'false' },
    });
    const root = rootWith(toggle);
    let renders = 0;
    bindActions(root, {
      state: () => null,
      browse: {},
      go() {},
      setTab() {},
      page: { zooms: [], hides: [], manual: [] },
      activeId: () => null,
      onRecording: () => false,
      render: () => renders++,
    });
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const press = () => root.send('click', { target: toggle });
      press();
      mock.timers.tick(400);
      press();
      mock.timers.tick(400);
      press();
      assert.equal(renders, 0);
      mock.timers.tick(600);
      assert.equal(renders, 1);
      assert.equal(toggle.attrs['aria-pressed'], 'true');
      // An Ask AI that is not ready yet is reached by the keyboard but does nothing.
      const off = element({ tag: 'button', attrs: { 'aria-disabled': 'true', 'data-optimistic': '' } });
      root.append(off);
      root.send('click', { target: off });
      assert.equal(off.attrs['aria-pressed'], undefined);
    } finally {
      mock.timers.reset();
    }
  }),
);

test(
  'setup looks for the microphone’s answer only while macOS is asking',
  withDom(async () => {
    const sent = [];
    window.bloom.command = (name) => sent.push(name);
    document.hasFocus = () => false;
    const { createOnboarding } = await import('../ui/onboarding/index.js');
    mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
    // The intervals running: one while macOS asks, none otherwise.
    const running = new Set();
    const [every, stop] = [globalThis.setInterval, globalThis.clearInterval];
    globalThis.setInterval = (fn, ms) => {
      const id = every(fn, ms);
      running.add(id);
      return id;
    };
    globalThis.clearInterval = (id) => {
      running.delete(id);
      stop(id);
    };
    try {
      const root = rootWith();
      root.innerHTML = '';
      const flow = createOnboarding(root);
      const state = (mic) => ({
        account: { status: 'signed-in', method: 'browser' },
        recorder: { status: 'ready' },
        problem: null,
        loginSupported: true,
        permissions: { screen: true, mic, micDecided: mic ? true : false },
        prefs: {},
        livePreviews: false,
      });
      flow.receive(state(false));
      mock.timers.tick(10); // on to Permissions
      mock.timers.tick(5000);
      assert.equal(sent.filter((n) => n === 'checkPermission').length, 0, 'nothing asked yet');
      assert.equal(running.size, 0);
      // Allow microphone: looked for once a second.
      const mic = element({ tag: 'button', attrs: { 'data-act': 'mic' } });
      root.send('click', { target: mic });
      mock.timers.tick(3000);
      assert.equal(sent.filter((n) => n === 'checkPermission').length, 3);
      assert.equal(running.size, 1);
      // The answer came: no more looking, and the timer is gone.
      flow.receive(state(true));
      mock.timers.tick(5000);
      assert.equal(sent.filter((n) => n === 'checkPermission').length, 3);
      assert.equal(running.size, 0);
    } finally {
      globalThis.setInterval = every;
      globalThis.clearInterval = stop;
      mock.timers.reset();
    }
  }),
);

test('every switch in Settings is described by its hint; Home has a heading for screen readers', async () => {
  const { settings } = await import('../ui/settings/settings.js');
  const { DEFAULTS } = require('../main/prefs');
  const html = settings({
    prefs: { ...DEFAULTS },
    permissions: { screen: true, mic: true },
    phase: 'idle',
    pending: [],
    practice: null,
    version: '',
  });
  const described = [...html.matchAll(/aria-describedby="([\w-]+)"/g)].map((m) => m[1]);
  assert.ok(described.length >= 6);
  for (const id of described) assert.match(html, new RegExp(`<small id="${id}">`), id);
  const { home } = await import('../ui/workspace/home.js');
  assert.match(home({ recordings: [] }), /<h1 class="sr-only">Home<\/h1>/);
  const { progressBar } = await import('../ui/shared/stage.js');
  assert.match(progressBar(0.43), /role="progressbar" aria-label="Processing"[^>]*aria-valuetext="43%"/);
});

test('markup made with html`` escapes every value unless it is markup already', async () => {
  const { html, raw } = await import('../ui/shared/dom.js');
  const title = '<img src=x onerror="alert(1)">';
  const row = html`<b>${title}</b>${html`<i>${'a & b'}</i>`}${raw('<svg></svg>')}${[html`<u>${'<'}</u>`, '>']}${null}`;
  assert.equal(
    String(row),
    '<b>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</b><i>a &amp; b</i><svg></svg><u>&lt;</u>&gt;',
  );
  // The Agent's plan: a title VideoDB wrote is shown as text.
  const { agentPanel } = await import('../ui/workspace/make-agent.js');
  const { freshCaption, freshLook } = await import('../ui/workspace/make-look.js');
  const page = {
    caption: freshCaption(),
    look: freshLook(),
    choices: { silences: true, subtitles: true, title: false, chapters: true, end: false },
    titleText: null,
    titleStyle: 'over',
    endText: '',
    trim: null,
    panel: 'agent',
    agentSkip: [],
    zooms: [],
    hides: [],
    manual: [],
  };
  const plan = {
    cut: { silences: true, trim: null, stretches: [] },
    captions: { on: true, style: page.caption.style, size: page.caption.size, position: page.caption.position, highlight: page.caption.colour },
    text: { title: title, titleStyle: 'card', endCard: null },
    look: { frame: false, background: page.look.background },
    zooms: [],
    hides: [],
    notes: [],
    summary: '',
  };
  const out = agentPanel(
    { id: 'r1', title: 'T', duration: 10, agent: { status: 'ready', plan, request: 'x', seconds: 2 } },
    page,
    { length: 10, from: 10, playheadText: '0:00' },
  );
  assert.match(out, /Title: “&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;”/);
  assert.doesNotMatch(out, /<img src=x/);
});

test(
  'a playback error filled in after the redraw is still said, assertively',
  withDom(async () => {
    const { playbackFailed } = await import('../ui/workspace/player.js');
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const region = element({ attrs: { role: 'status', 'data-player-error': '', 'aria-live': 'off' } });
      playbackFailed({ querySelector: (s) => (s === '[data-player-error]' ? region : null) });
      assert.match(region.textContent, /^Playback could not load/);
      mock.timers.tick(100);
      assert.match(document.getElementById('alerter').textContent, /^Playback could not load/);
    } finally {
      mock.timers.reset();
    }
  }),
);

test(
  'the card says its stage when it changes, not every percent',
  withDom(async () => {
    const { watchStatus } = await import('../ui/shared/announce.js');
    const { cornerCard } = await import('../ui/card/card.js');
    const card = { title: 'T', jobStage: 'sending', progress: 0.43, status: 'processing' };
    assert.match(cornerCard({ card }), /role="status" data-say="Processing"[\s\S]*Processing 43%/);
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const say = watchStatus();
      const at = (words, text) => rootWith(element({ attrs: { role: 'status', 'data-say': words }, text }));
      const polite = document.getElementById('announcer');
      say(at('Making it playable', 'Making it playable'));
      say(at('Processing', 'Processing 43%'));
      mock.timers.tick(100);
      assert.equal(polite.textContent, 'Processing');
      polite.textContent = '';
      say(at('Processing', 'Processing 44%'));
      mock.timers.tick(100);
      assert.equal(polite.textContent, '', 'a new percent is not said');
    } finally {
      mock.timers.reset();
    }
  }),
);

test(
  'alerts drawn whole are data-alert, said once from the alert region; the bar keeps role="alert"',
  withDom(async () => {
    const { problems } = await import('../ui/shared/dom.js');
    const s = { problem: { message: 'No connection' }, prefError: 'Not saved' };
    assert.doesNotMatch(problems(s), /role="alert"/);
    assert.equal(problems(s).match(/data-alert/g).length, 2);
    assert.equal(problems(s, { inPlace: true }).match(/role="alert"/g).length, 2);
    const { summary } = await import('../ui/workspace/summary.js');
    const failed = summary({ id: 'r1', status: 'ready', summaryStatus: 'error', summary: null }, true);
    assert.match(failed, /data-alert>\s*The summary could not be made/);
    assert.doesNotMatch(failed, /role="alert"/);
    const { watchStatus } = await import('../ui/shared/announce.js');
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const say = watchStatus();
      say(rootWith());
      say(rootWith(element({ attrs: { 'data-alert': '' }, text: 'No connection' })));
      mock.timers.tick(100);
      assert.equal(document.getElementById('alerter').textContent, 'No connection');
    } finally {
      mock.timers.reset();
    }
  }),
);

test(
  'two things said within moments are both said',
  withDom(async () => {
    const { announce } = await import('../ui/shared/announce.js');
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      announce('Copied for AI');
      mock.timers.tick(10);
      announce('Ready to play');
      mock.timers.tick(100);
      assert.equal(document.getElementById('announcer').textContent, 'Copied for AI. Ready to play');
      announce('Later');
      mock.timers.tick(100);
      assert.equal(document.getElementById('announcer').textContent, 'Later');
    } finally {
      mock.timers.reset();
    }
  }),
);

test('the names on the zoom frame and the hidden box are escaped', async () => {
  const { focusOverlay } = await import('../ui/workspace/make-focus.js');
  const look = { frame: false, padding: 'M', crop: null };
  const zoom = { id: 'zoom-1', from: 0, to: 5, x: 0.5, y: 0.5, amount: '"<b>' };
  const html = focusOverlay({ look, hides: [], zooms: [zoom], focus: 'zoom-1' });
  assert.match(html, /aria-label="Zoom 1 · &quot;&lt;b&gt;×"/);
});

test('a small hidden box resized from the keyboard stays at least 3% and never snaps to 10%', async () => {
  const { boxKey } = await import('../ui/workspace/focus-keys.js');
  const { MIN_HIDE } = await import('../ui/workspace/crop-drag.js');
  const width = (b) => 1 - b.left - b.right;
  const height = (b) => 1 - b.top - b.bottom;
  // 4% each way, as a drawn box may be.
  let box = { top: 0.48, right: 0.48, bottom: 0.48, left: 0.48 };
  for (const key of ['ArrowLeft', 'ArrowLeft', 'ArrowUp', 'ArrowUp']) {
    box = boxKey(box, key, true);
    assert.ok(width(box) >= MIN_HIDE - 1e-9 && width(box) < 0.05, `width ${width(box)}`);
    assert.ok(height(box) >= MIN_HIDE - 1e-9 && height(box) < 0.05, `height ${height(box)}`);
  }
  assert.ok(Math.abs(width(box) - MIN_HIDE) < 1e-9);
  assert.ok(Math.abs(height(box) - MIN_HIDE) < 1e-9);
  // Grown again, it grows from there, not from a tenth.
  box = boxKey(box, 'ArrowRight', true);
  assert.ok(Math.abs(width(box) - 0.05) < 1e-9, `width ${width(box)}`);
  // Moving keeps its size.
  const moved = boxKey(box, 'ArrowDown', false);
  assert.ok(Math.abs(height(moved) - height(box)) < 1e-9);
});

// ---- the running time is never a live region -------------------------------------------------

// The elements of some markup, each with its open ancestors: enough to ask what is inside what.
function tagsOf(html) {
  const out = [];
  const open = [];
  const VOID = new Set(['img', 'input', 'br', 'hr', 'meta', 'link', 'source', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'use', 'stop']);
  for (const [, close, name, rest, self] of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g)) {
    const tag = name.toLowerCase();
    if (close) {
      const at = open.map((el) => el.tag).lastIndexOf(tag);
      if (at >= 0) open.length = at;
      continue;
    }
    const attrs = Object.fromEntries(
      [...rest.matchAll(/([\w:-]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g)].map(([, k, v]) => [k, v ? v.replace(/^["']|["']$/g, '') : '']),
    );
    const el = { tag, attrs, ancestors: [...open] };
    out.push(el);
    if (!self && !VOID.has(tag)) open.push(el);
  }
  return out;
}
// Read out by a screen reader as it changes: a live role, aria-live other than off, or an alert
// the page's announcer says (shared/announce.js).
const live = (el) =>
  ['status', 'alert', 'log', 'marquee'].includes(el.attrs.role) ||
  (el.attrs['aria-live'] !== undefined && el.attrs['aria-live'] !== 'off') ||
  el.attrs['data-alert'] !== undefined;

test('the recording’s running time is in no live region of the bar, the docked controls, the panel, the card or the coach', async () => {
  const { recorderBar } = await import('../ui/bar/bar.js');
  const { panel } = await import('../ui/panel/panel.js');
  const { cornerCard } = await import('../ui/card/card.js');
  const { coachCard } = await import('../ui/control/coach.js');
  const base = {
    elapsed: 75,
    account: { status: 'signed-in' },
    permissions: { screen: true, mic: true },
    sources: { screen: 'display:1', window: '', mic: true, camera: false },
    channels: { displays: [{ id: 'display:1', name: 'Built-in' }], mics: [], systemAudio: [] },
    windows: { supported: true, list: [] },
    muted: {},
    recordings: [{ id: 'r1', sessionId: 's1', title: 'A recording', duration: 75, status: 'processing', jobStage: 'sending' }],
    sessionId: 's1',
    practice: { on: true, goal: '' },
    coach: { status: 'live', tip: { id: 't1', kind: 'pace', text: 'Slow down', reason: 'Fast', at: 30 }, readings: {} },
    marks: [],
    recent: [],
    pending: [],
    collections: [],
  };
  const pages = [];
  for (const phase of ['recording', 'paused', 'saving']) {
    const s = { ...base, phase };
    pages.push([`bar, ${phase}`, recorderBar(s)], [`docked, ${phase}`, recorderBar(s, { docked: true })], [`panel, ${phase}`, panel(s)], [`coach, ${phase}`, coachCard(s)]);
  }
  pages.push(['card', cornerCard({ card: { id: 'r1', title: 'A recording', duration: 75, ready: false, status: 'processing', jobStage: 'sending' } })]);
  let clocks = 0;
  for (const [name, html] of pages) {
    for (const el of tagsOf(html)) {
      const timer = el.attrs['data-clock'] !== undefined || /\b(?:cc-dur|rb-time|timer)\b/.test(el.attrs.class || '');
      if (!timer) continue;
      clocks++;
      assert(!live(el) && !el.ancestors.some(live), `${name}: the time is inside a live region`);
      // Inside a button, the button is named for what it does, not by the time.
      const button = el.ancestors.findLast((a) => a.tag === 'button');
      if (button) assert(button.attrs['aria-label'], `${name}: a button named by the time`);
    }
  }
  assert(clocks >= 7, `the times were found (${clocks})`);
});

// ---- where the keyboard lands ----------------------------------------------------------------

test(
  'opening a recording or going back puts the keyboard on the page’s heading or the recording it came from',
  withDom(async () => {
    const { land } = await import('../ui/shared/landing.js');
    const page = (...kids) => element({ tag: 'main', attrs: { class: 'view' } }).append(...kids);
    // What had the keyboard: a tile in the list just replaced.
    const oldTile = element({ tag: 'button', attrs: { 'data-record': 'r1' } });
    page(oldTile);
    // Opened: the recording's page, with the sidebar beside it.
    const heading = element({ tag: 'h1', text: 'A recording' });
    const opened = rootWith(element({ tag: 'nav' }).append(element({ tag: 'button', attrs: { 'data-place': 'home' } })), page(heading));
    assert.equal(land(opened, { landing: {}, focused: oldTile }), heading);
    assert.equal(document.activeElement, heading);
    assert.equal(heading.getAttribute('tabindex'), '-1', 'it takes the focus without being a Tab stop');
    // Back from it: the recording it came from, even when a like button in the page was found.
    const crumb = element({ tag: 'button', attrs: { class: 'crumb', 'data-view': 'recordings' } });
    page(crumb);
    const link = element({ tag: 'button', attrs: { 'data-view': 'recordings' } });
    const tiles = ['r0', 'r1', 'r2'].map((id) => element({ tag: 'button', attrs: { 'data-record': id } }));
    const list = rootWith(page(element({ tag: 'h1', text: 'Recordings' }), link, ...tiles));
    link.focus();
    assert.equal(land(list, { landing: { record: 'r1' }, focused: crumb }), tiles[1]);
    assert.equal(document.activeElement, tiles[1]);
    // Gone to from the sidebar: the sidebar keeps the keyboard.
    const place = element({ tag: 'button', attrs: { 'data-place': 'recordings' } });
    const oldPlace = element({ tag: 'button', attrs: { 'data-place': 'recordings' } });
    const sided = rootWith(element({ tag: 'nav' }).append(place), page(element({ tag: 'h1' })));
    place.focus();
    assert.equal(land(sided, { landing: {}, focused: oldPlace }), null);
    assert.equal(document.activeElement, place);
    // A field being typed in keeps it.
    const field = element({ tag: 'input', attrs: { 'data-focus': 'search' } });
    const oldField = element({ tag: 'input', attrs: { 'data-focus': 'search' } });
    page(oldField);
    const typing = rootWith(page(element({ tag: 'h1' }), field));
    field.focus();
    assert.equal(land(typing, { landing: {}, focused: oldField }), null);
    assert.equal(document.activeElement, field);
  }),
);

test(
  'a menu choice that redraws the page gives the keyboard back to that menu’s button; a redraw nobody asked for moves nothing',
  withDom(async () => {
    const { land, menuOf } = await import('../ui/shared/landing.js');
    const menu = () => {
      const details = element({ tag: 'details', attrs: { class: 'record-menu' } });
      details.append(element({ tag: 'summary' }), element({ tag: 'button', attrs: { 'data-dialog': 'rename' } }));
      return details;
    };
    const before = [menu(), menu()];
    const old = rootWith(element({ tag: 'main' }).append(element({ tag: 'h1' }), ...before));
    const choice = before[1].children[1];
    const place = menuOf(old, choice);
    assert.equal(place.at, 1);
    const after = [menu(), menu()];
    const redrawn = rootWith(element({ tag: 'main' }).append(element({ tag: 'h1' }), ...after));
    document.activeElement = document.body; // the choice was redrawn away, inside a closed menu
    assert.equal(land(redrawn, { focused: choice, menu: place }), after[1].children[0]);
    assert.equal(document.activeElement, after[1].children[0]);
    // A state that changed by itself: whatever has the keyboard, nothing is moved.
    document.activeElement = document.body;
    const button = element({ tag: 'button', attrs: { 'data-command': 'refresh' } });
    assert.equal(land(rootWith(element({ tag: 'main' }).append(element({ tag: 'h1' }))), { focused: button }), null);
    assert.equal(document.activeElement, document.body);
  }),
);
