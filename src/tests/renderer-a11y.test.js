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
    get parentElement() { return el.parent; },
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
      add: (name) => el.classList.toggle(name, true),
      remove: (name) => el.classList.toggle(name, false),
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
    addEventListener() {},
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
const composing = [{ isComposing: true }, { keyCode: 229 }];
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
    for (const signal of composing) {
      document.send('keydown', key(document.body, 'Escape', signal));
      assert.equal(menu.open, true, 'an input method keeps the menu open');
    }
    document.send('keydown', key(document.body, 'Escape'));
    assert.equal(menu.open, false);
    assert.deepEqual(sent, [], 'the menu, not the panel');
    for (const signal of composing) {
      document.send('keydown', key(document.body, 'Escape', signal));
      assert.deepEqual(sent, [], 'an input method keeps its Esc');
    }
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
    const leftHandle = element({ tag: 'span', attrs: { 'data-trim': 'l' } });
    const handle = element({ tag: 'span', attrs: { 'data-trim': 'r' } });
    const outs = [0, 1].map(() => element({ tag: 'span', attrs: { class: 'tl-trim-out' } }));
    const line = element({ attrs: { 'data-timeline': '' } }).append(...outs, leftHandle, handle);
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
      mock.timers.tick(100);
      assert.equal(
        document.getElementById('announcer').textContent,
        'Zoom 1 · 2×, 0:05 to 0:09',
        'and its new place is said, once',
      );
      // A trim handle: the same, in place first.
      root.send('keydown', key(handle, 'ArrowLeft'));
      root.send('keydown', key(handle, 'ArrowLeft'));
      assert.deepEqual(trim, { from: 0, to: 18 });
      assert.equal(handle.style.left, '90%');
      assert.equal(outs[1].style.left, '90%');
      assert.equal(handle.attrs['aria-valuenow'], '18');
      assert.equal(handle.attrs['aria-valuetext'], '0:18', 'read as a time, not a number');
      assert.equal(leftHandle.attrs['aria-valuemax'], '17', 'start trim stays 1s before end');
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
  // Nothing on screen names their keys, so a screen reader is told them.
  assert.match(z, /aria-describedby="zoom-keys"/);
  assert.match(z, /<span class="sr-only" id="zoom-keys">Arrows move/);
  assert.match(h, /aria-describedby="hide-keys"/);
  assert.match(h, /<span class="sr-only" id="hide-keys">Arrows move · Shift\+arrows resize<\/span>/);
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

// ---- the keyboard kept through a redraw ---------------------------------------------------------

// A page drawn from markup, as the elements above: every tag becomes an element in its place, so
// keep-focus.js and the views' own code can look for what they look for.
function drawn(html) {
  const root = rootWith();
  const made = new Map();
  for (const tag of tagsOf(html)) {
    const el = element({ tag: tag.tag, attrs: tag.attrs });
    if (tag.attrs.disabled !== undefined) el.disabled = true;
    if (tag.attrs['data-inset']) el.value = tag.attrs.value;
    made.set(tag, el);
    (made.get(tag.ancestors.at(-1)) || root).append(el);
  }
  return root;
}
// A root whose innerHTML is drawn as above each time it is set (setup draws each step whole).
function markupRoot() {
  const root = rootWith();
  Object.defineProperty(root, 'innerHTML', {
    get() {
      return root.html || '';
    },
    set(html) {
      root.html = html;
      for (const kid of root.children) kid.parent = null;
      root.children = [];
      root.append(...drawn(html).children);
    },
  });
  return root;
}
const tray = (over = {}) => ({
  phase: 'idle',
  elapsed: 0,
  account: { status: 'signed-in' },
  permissions: { screen: true, mic: true },
  sources: { screen: 'display:1', window: '', mic: true, systemAudio: false, camera: false },
  channels: { displays: [{ id: 'display:1', name: 'Built-in' }], mics: [], systemAudio: [] },
  windows: { supported: true, list: [] },
  muted: {},
  recordings: [],
  recent: [],
  pending: [],
  collections: [],
  marks: [],
  prefs: {},
  practice: { on: false, goal: '' },
  ...over,
});
// Focus `pick` in the first drawing, then look for it in the second as app.js does: the same
// control must have the keyboard, showing its new state.
async function keepsFocus(before, after, pick, name) {
  const { focusMark, findAgain } = await import('../ui/shared/keep-focus.js');
  const old = drawn(before).all().find(pick);
  assert.ok(old, `${name}: drawn`);
  assert.ok(old.attrs['data-focus'], `${name}: a data-focus that stays`);
  const found = findAgain(drawn(after), focusMark(old));
  assert.ok(found, `${name}: found again after the redraw`);
  assert.equal(found.attrs['data-focus'], old.attrs['data-focus'], name);
  const state = (el) => el.attrs['aria-checked'] ?? el.attrs['aria-pressed'] ?? el.attrs['aria-label'];
  assert.notEqual(state(found), state(old), `${name}: and it shows the new state`);
}

test('a switch pressed from the keyboard keeps it: every Settings switch, Share usage data too', async () => {
  const { settings } = await import('../ui/settings/settings.js');
  const { DEFAULTS } = require('../main/prefs');
  const page = (prefs) =>
    settings({
      prefs,
      permissions: { screen: true, mic: true },
      phase: 'idle',
      pending: [],
      practice: null,
      version: '3.1.0',
      loginSupported: true,
      usageData: true,
    });
  const html = page({ ...DEFAULTS });
  const keys = [...html.matchAll(/role="switch"\s+aria-checked="(?:true|false)"\s+data-pref="(\w+)"/g)].map((m) => m[1]);
  assert.ok(keys.includes('shareUsage') && keys.includes('defaultMic') && keys.length >= 8, keys.join());
  for (const key of keys)
    await keepsFocus(
      html,
      page({ ...DEFAULTS, [key]: !DEFAULTS[key] }),
      (el) => el.attrs['data-pref'] === key && el.attrs.role === 'switch',
      key,
    );
});

test('the tray panel’s microphone, sound, camera and AI Assist keep the keyboard when pressed', async () => {
  const { panel } = await import('../ui/panel/panel.js');
  const flip = (s, key) => ({ ...s, sources: { ...s.sources, [key]: !s.sources[key] } });
  const idle = tray();
  for (const key of ['mic', 'systemAudio', 'camera'])
    await keepsFocus(panel(idle), panel(flip(idle, key)), (el) => el.attrs['data-focus'] === `source-${key}`, key);
  await keepsFocus(
    panel(idle),
    panel({ ...idle, practice: { on: true, goal: '' } }),
    (el) => el.attrs['data-practice'] !== undefined,
    'AI Assist mode',
  );
  // While recording, the microphone mutes and comes back.
  const live = tray({ phase: 'recording', sessionId: 's1' });
  await keepsFocus(
    panel(live),
    panel({ ...live, muted: { mic: true } }),
    (el) => el.attrs['data-command'] === 'setMuted',
    'mute',
  );
});

test('the bar’s microphone, Hide window and AI Assist switch keep the keyboard when pressed', async () => {
  const { recorderBar } = await import('../ui/bar/bar.js');
  const { chooser } = await import('../ui/panel/sources.js');
  const docked = (s) => recorderBar(s, { docked: true });
  const idle = tray();
  await keepsFocus(
    docked(idle),
    docked({ ...idle, sources: { ...idle.sources, mic: false } }),
    (el) => el.attrs['data-key'] === 'mic',
    'microphone',
  );
  const win = tray({
    phase: 'recording',
    sources: { ...idle.sources, window: 'w1' },
    windows: { supported: true, list: [{ id: 'w1', app: 'Notes', title: 'Plan' }] },
  });
  await keepsFocus(
    docked(win),
    docked({ ...win, windowHidden: true }),
    (el) => el.attrs['data-command'] === 'setWindowHidden',
    'Hide window',
  );
  const assist = tray({ practice: { on: true, goal: '' } });
  chooser.toggle('assist');
  try {
    await keepsFocus(
      docked(assist),
      docked({ ...assist, practice: { on: false, goal: '' } }),
      (el) => el.attrs['data-practice'] !== undefined,
      'AI Assist switch',
    );
  } finally {
    chooser.close();
  }
});

test('every switch is a role="switch" with aria-checked, in Settings, the panel, the bar, Make and setup', async () => {
  const { settings } = await import('../ui/settings/settings.js');
  const { panel } = await import('../ui/panel/panel.js');
  const { toggle } = await import('../ui/workspace/make-controls.js');
  const { ready } = await import('../ui/onboarding/views.js');
  const { DEFAULTS } = require('../main/prefs');
  const html = [
    settings({ prefs: { ...DEFAULTS }, permissions: {}, phase: 'idle', pending: [], practice: null, version: '', loginSupported: true, usageData: true }),
    panel(tray()),
    toggle({ key: 'subtitles', on: true, label: 'Subtitles' }),
    ready({ loginSupported: true, prefs: { openAtLogin: true } }, {}),
  ].join('');
  const switches = tagsOf(html).filter((el) => /\b(tgl|opt-row|setup-switch)\b/.test(el.attrs.class || ''));
  assert.ok(switches.length >= 10);
  for (const el of switches) {
    assert.equal(el.attrs.role, 'switch', el.attrs.class);
    assert.equal(el.attrs['aria-pressed'], undefined, el.attrs.class);
    if (el.tag === 'button') assert.match(el.attrs['aria-checked'], /^(true|false)$/);
  }
  // Each describedby names a hint that is there: Open at login, with no hint, describes nothing.
  for (const [, id] of html.matchAll(/aria-describedby="(hint-[\w-]+)"/g)) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.doesNotMatch(html, /aria-describedby="hint-openAtLogin"/);
});

test('Check for updates keeps the keyboard while checking, and its answer is said', async () => {
  const { settings } = await import('../ui/settings/settings.js');
  const { DEFAULTS } = require('../main/prefs');
  const page = (update) =>
    settings({ prefs: { ...DEFAULTS }, permissions: {}, phase: 'idle', pending: [], practice: null, version: '3.1.0', update });
  const button = (html) => tagsOf(html).find((el) => el.attrs['data-ui'] === 'check-update');
  const hint = (html) => tagsOf(html).find((el) => el.tag === 'small' && /Record\.md 3\.1\.0/.test(html) && el.ancestors.some((a) => a.attrs.class === 'srow') && el.attrs.role !== undefined);
  const checking = button(page({ state: 'checking' }));
  assert.equal(checking.attrs.disabled, undefined, 'still focusable');
  assert.equal(checking.attrs['aria-disabled'], 'true');
  assert.equal(hint(page({ state: 'idle' })), undefined, 'the version alone is not a status');
  assert.equal(hint(page({ state: 'checking' })), undefined);
  for (const state of ['current', 'failed'])
    assert.equal(hint(page({ state, checkedAt: Date.now() })).attrs.role, 'status', state);
});

test('a held-back update button is described by the hint that says why', async () => {
  const { settings } = await import('../ui/settings/settings.js');
  const { DEFAULTS } = require('../main/prefs');
  const page = (update, extra = {}) =>
    settings({ prefs: { ...DEFAULTS }, permissions: {}, phase: 'idle', pending: [], practice: null, version: '3.1.0', update, ...extra });
  const button = (html, ui) => tagsOf(html).find((el) => el.attrs['data-ui'] === ui);
  // The hint the button names: one element with that id, in the same row.
  const describes = (html, ui) => {
    const el = button(html, ui);
    const id = el.attrs['aria-describedby'];
    assert.equal(id, 'hint-update', `${ui} is described`);
    const hints = tagsOf(html).filter((t) => t.attrs.id === id);
    assert.equal(hints.length, 1, 'one hint has the id');
    assert.equal(hints[0].tag, 'small');
    return hints[0];
  };
  // Checking…: still focusable, and described.
  const checking = page({ state: 'checking' });
  assert.equal(button(checking, 'check-update').attrs['aria-disabled'], 'true');
  describes(checking, 'check-update');
  // Restart to update waiting for work: off, and the hint saying it restarts is its description.
  const waiting = page({ state: 'ready', version: '3.1.1', waiting: true });
  assert.equal(button(waiting, 'install-update').attrs['aria-disabled'], 'true');
  assert.match(
    waiting,
    /<small id="hint-update" role="status">Record\.md 3\.1\.1 is ready · restarts when current work finishes<\/small>/,
  );
  describes(waiting, 'install-update');
  // Held back by a recording, and ready to press: described all the same.
  describes(page({ state: 'ready', version: '3.1.1' }, { phase: 'recording' }), 'install-update');
  describes(page({ state: 'ready', version: '3.1.1' }), 'install-update');
  // Check for updates that can be pressed needs no description, and the hint has no id then.
  const idle = page({ state: 'idle' });
  assert.equal(button(idle, 'check-update').attrs['aria-describedby'], undefined);
  assert.doesNotMatch(idle, /id="hint-update"/);
  // Nothing visible changes: the same words and the same button label.
  assert.match(checking, />Checking…<\/button>/);
  assert.match(waiting, />Restart to update<\/button>/);
});

test('the tray’s sources are named once: the state is aria-pressed, not words in the name', async () => {
  const { panel } = await import('../ui/panel/panel.js');
  const html = panel(tray({ sources: { screen: 'display:1', window: '', mic: true, systemAudio: false, camera: false } }));
  const byKey = (key) => tagsOf(html).find((el) => el.attrs['data-focus'] === `source-${key}`);
  assert.equal(byKey('mic').attrs['aria-label'], 'Microphone');
  assert.equal(byKey('mic').attrs['aria-pressed'], 'true');
  assert.equal(byKey('camera').attrs['aria-label'], 'Camera');
  assert.equal(byKey('camera').attrs['aria-pressed'], 'false');
  assert.match(byKey('camera').attrs.title, /Camera: Off/, 'the pointer’s tooltip still says it');
  assert.match(html, /<h1 class="sr-only">Record\.md<\/h1>/, 'a heading for screen readers');
});

test(
  'setup keeps the keyboard on the Open at login switch, and a new step puts it on the step’s heading',
  withDom(async () => {
    window.bloom.ui = () => {};
    window.bloom.command = () => {};
    document.hasFocus = () => true;
    const { createOnboarding } = await import('../ui/onboarding/index.js');
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    try {
      const root = markupRoot();
      const flow = createOnboarding(root);
      const state = (openAtLogin) => ({
        account: { status: 'signed-in', method: 'browser' },
        recorder: { status: 'ready' },
        problem: null,
        loginSupported: true,
        permissions: { screen: true, mic: true, micDecided: true },
        prefs: { openAtLogin },
        livePreviews: false,
      });
      flow.receive(state(true));
      mock.timers.tick(10); // on to Permissions, by itself
      const go = root.querySelector('button[data-act="continue"]');
      go.focus();
      root.send('click', { target: go });
      // Ready: the keyboard was on Continue, which has gone; the step's heading has it.
      const heading = root.querySelector('h1');
      assert.equal(document.activeElement, heading);
      assert.equal(heading.getAttribute('tabindex'), '-1');
      // The switch is pressed: the step is drawn again, and the new switch has the keyboard.
      const toggle = root.querySelector('input[data-pref="openAtLogin"]');
      toggle.focus();
      flow.receive(state(false));
      const again = root.querySelector('input[data-pref="openAtLogin"]');
      assert.notEqual(again, toggle, 'drawn again');
      assert.equal(document.activeElement, again);
      assert.equal(again.getAttribute('role'), 'switch');
    } finally {
      mock.timers.reset();
    }
  }),
);

test(
  'the bar’s ⋮ menu takes the arrow keys, and Esc gives the keyboard back to ⋮',
  withDom(async () => {
    globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
    const { createBarController } = await import('../ui/bar/controller.js');
    const { recorderBar } = await import('../ui/bar/bar.js');
    const { chooser } = await import('../ui/panel/sources.js');
    const root = markupRoot();
    const s = tray({ practice: { on: false, goal: '' } });
    const render = () => (root.innerHTML = recorderBar(s, { docked: true }));
    try {
      createBarController(root, { state: () => s, render, docked: true });
      chooser.toggle('menu');
      render();
      const rows = root.querySelectorAll('.rbp-row');
      assert.ok(rows.length >= 4);
      const press = (target, name) => {
        const event = key(target, name);
        root.send('keydown', event);
        return event;
      };
      const more = root.querySelector('[data-chooser="menu"]');
      assert.ok(press(more, 'ArrowDown').prevented);
      assert.equal(document.activeElement, rows[0]);
      press(rows[0], 'ArrowDown');
      assert.equal(document.activeElement, rows[1]);
      press(rows[1], 'End');
      assert.equal(document.activeElement, rows.at(-1));
      press(rows.at(-1), 'ArrowDown');
      assert.equal(document.activeElement, rows[0], 'round to the first');
      press(rows[0], 'ArrowUp');
      assert.equal(document.activeElement, rows.at(-1));
      assert.equal(press(rows[0], 'a').prevented, false, 'other keys are left alone');
      // Esc closes it (no motion here) and ⋮ has the keyboard again.
      press(rows[1], 'Escape');
      assert.equal(chooser.isOpen(), false);
      assert.equal(document.activeElement, root.querySelector('[data-chooser="menu"]'));
    } finally {
      chooser.close();
      delete globalThis.matchMedia;
    }
  }),
);

test('the Agent tab says it is working, and its shortcut is the tab’s, not text inside the tab list', async () => {
  const { makeTabs } = await import('../ui/workspace/make-agent.js');
  const html = makeTabs({ agent: { status: 'working' } }, { panel: 'edit' });
  assert.match(html, /<span class="tab-dot"><\/span><span class="sr-only">\(working\)<\/span>/);
  assert.match(html, /<kbd aria-hidden="true">/);
  assert.match(html, /data-make-panel="agent"\s+aria-keyshortcuts="(Meta|Control)\+K"/);
  assert.doesNotMatch(makeTabs({ agent: { status: 'ready' } }, { panel: 'edit' }), /\(working\)/);
});

test(
  'Copy command says “Command copied”, as the label changed in place is not read out',
  withDom(async () => {
    const { bindActions } = await import('../ui/actions.js');
    window.bloom.ui = async () => true;
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const label = element({ tag: 'span', text: 'Copy command' });
      const button = element({ tag: 'button', attrs: { 'data-ui': 'copy-command', 'data-key': 'codex' } }).append(label);
      const root = rootWith(button);
      bindActions(root, {
        state: () => null,
        browse: {},
        go() {},
        setTab() {},
        page: { tool: null, zooms: [], hides: [], manual: [], trim: null },
        activeId: () => null,
        onRecording: () => false,
        render() {},
      });
      button.closest = (selector) => (selector === 'button' ? button : null);
      root.send('click', { target: button, preventDefault() {}, stopPropagation() {} });
      await new Promise((resolve) => setImmediate(resolve));
      mock.timers.tick(100);
      assert.equal(document.getElementById('announcer').textContent, 'Command copied');
      assert.equal(label.textContent, 'Command copied');
    } finally {
      mock.timers.reset();
    }
  }),
);

test(
  'Esc in the floating bar’s speaker notes gives the keyboard back and leaves them open',
  withDom(async () => {
    globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
    const sent = [];
    window.bloom.ui = (name, args) => sent.push([name, args]);
    const { createBarController } = await import('../ui/bar/controller.js');
    const { recorderBar } = await import('../ui/bar/bar.js');
    const root = markupRoot();
    const s = tray();
    let notes = false;
    const render = () => (root.innerHTML = recorderBar(s, { notes }));
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const bar = createBarController(root, { state: () => s, render });
      bar.message({ type: 'notes' });
      notes = true;
      render();
      const keyboard = () => sent.filter(([name]) => name === 'bar-keyboard').at(-1)?.[1].on;
      assert.equal(keyboard(), true, 'open: the bar has the keyboard');
      const pad = root.querySelector('[data-speaker-notes]');
      assert.ok(pad, 'the notes are drawn');
      let blurred = 0;
      pad.blur = () => blurred++;
      root.send('keydown', key(pad, 'Escape'));
      assert.equal(keyboard(), false, 'Esc gives it back');
      assert.equal(blurred, 1);
      assert.ok(root.querySelector('[data-speaker-notes]'), 'and the notes stay open');
      // A press on them takes it again.
      root.send('pointerdown', { target: pad });
      assert.equal(keyboard(), true);
      mock.timers.tick(10);
      assert.equal(document.activeElement, pad);
    } finally {
      mock.timers.reset();
      delete globalThis.matchMedia;
    }
  }),
);

test(
  'setup says once, in a build that sends usage data, that it does and where to change it',
  withDom(async () => {
    const LINE = 'Record.md shares which features are used, never what you record. Change this in Settings.';
    const { createOnboarding } = await import('../ui/onboarding/index.js');
    document.hasFocus = () => true;
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    try {
      const state = (usageData, prefs = {}) => ({
        account: { status: 'signed-in', method: 'browser' },
        recorder: { status: 'ready' },
        problem: null,
        loginSupported: false,
        permissions: { screen: true, mic: true, micDecided: true },
        prefs: { defaultMic: true, ...prefs },
        livePreviews: false,
        usageData,
      });
      // To Ready, as a person goes through setup. sent: the preferences it saved.
      const through = (s) => {
        const sent = [];
        window.bloom.ui = (name, args) => sent.push([name, args]);
        const root = markupRoot();
        const flow = createOnboarding(root);
        flow.receive(s);
        mock.timers.tick(10);
        root.send('click', { target: root.querySelector('button[data-act="continue"]') });
        return { root, flow, sent };
      };
      const first = through(state(true));
      assert.ok(first.root.innerHTML.includes(LINE), 'shown at the end of setup');
      const saved = first.sent.filter(([name, args]) => name === 'set-pref' && args.key === 'usageNoticeShown');
      assert.deepEqual(saved, [['set-pref', { key: 'usageNoticeShown', value: true }]], 'and remembered');
      // The saved preference comes back: the line stays while this setup is open.
      first.flow.receive(state(true, { usageNoticeShown: true }));
      assert.ok(first.root.innerHTML.includes(LINE));
      // Setup again later: not shown again.
      const again = through(state(true, { usageNoticeShown: true }));
      assert.ok(!again.root.innerHTML.includes(LINE));
      assert.ok(again.root.querySelector('h1'), 'on Ready');
      // A build that cannot send usage data never says it.
      const none = through(state(false));
      assert.ok(!none.root.innerHTML.includes(LINE));
      assert.ok(!none.sent.some(([, args]) => args?.key === 'usageNoticeShown'));
      // Share usage data switched off: nothing is sent, so the line would be untrue.
      const off = through(state(true, { shareUsage: false }));
      assert.ok(!off.root.innerHTML.includes(LINE));
      assert.ok(!off.sent.some(([, args]) => args?.key === 'usageNoticeShown'));
      const offBack = through(state(true, { shareUsage: false, onboardingComplete: true }));
      assert.ok(offBack.sent.some(([name]) => name === 'onboarding-done'), 'and a returning person is not pulled through Ready for it');
      // Someone who has done setup before skips Ready, unless the line is still to be shown.
      const back = through(state(true, { onboardingComplete: true }));
      assert.ok(back.root.innerHTML.includes(LINE));
      const done = through(state(true, { onboardingComplete: true, usageNoticeShown: true }));
      assert.ok(done.sent.some(([name]) => name === 'onboarding-done'));
    } finally {
      mock.timers.reset();
    }
  }),
);

// Build elements with plain textContent from markup so watchStatus() sees what a real DOM sees.
function drawnText(html) {
  const decode = (s) =>
    s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
  const root = rootWith();
  const stack = [root];
  const VOID = new Set(['img', 'input', 'br', 'hr', 'meta', 'link', 'source', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'use', 'stop']);
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g)) {
    if (m[5]) {
      stack.at(-1).textContent += decode(m[5]);
      continue;
    }
    const [, close, name, rest, self] = m;
    const tag = name.toLowerCase();
    if (close) {
      while (stack.length > 1 && stack.at(-1).tagName.toLowerCase() !== tag) stack.pop();
      if (stack.length > 1) {
        const done = stack.pop();
        stack.at(-1).textContent += done.textContent;
      }
      continue;
    }
    const attrs = Object.fromEntries(
      [...rest.matchAll(/([\w:-]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g)].map(([, k, v]) => [k, v ? decode(v.replace(/^["']|["']$/g, '')) : '']),
    );
    const el = element({ tag, attrs });
    stack.at(-1).append(el);
    if (!self && !VOID.has(tag)) stack.push(el);
  }
  return root;
}

test(
  'coach tip keeps a stable escaped data-say across pace changes and only announces a new tip',
  withDom(async () => {
    const { coachCard } = await import('../ui/control/coach.js');
    const { watchStatus } = await import('../ui/shared/announce.js');
    const tip1 = { id: 't1', at: 20, text: 'Slow down "a bit"', reason: 'Pace <180> words' };
    const tip2 = { id: 't2', at: 35, text: 'Pause here', reason: 'Let the point land' };
    const at = (tip, pace) =>
      coachCard({
        coach: {
          status: 'live',
          muted: false,
          tip,
          readings: { pace, range: [130, 170] },
          checks: [],
        },
      });
    const html = at(tip1, 140);
    assert.match(html, /data-say="Slow down &quot;a bit&quot;\. Pace &lt;180&gt; words"/);
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const say = watchStatus();
      const polite = document.getElementById('announcer');
      say(drawnText(coachCard({ coach: { status: 'connecting', message: 'Listening…' } })));
      say(drawnText(html));
      mock.timers.tick(100);
      assert.equal(polite.textContent, 'Slow down "a bit". Pace <180> words');
      polite.textContent = '';
      for (const pace of [180, 195]) {
        say(drawnText(at(tip1, pace)));
        mock.timers.tick(100);
        assert.equal(polite.textContent, '', `pace ${pace} must not re-announce the same tip`);
      }
      say(drawnText(at(tip2, 195)));
      mock.timers.tick(100);
      assert.equal(polite.textContent, 'Pause here. Let the point land');
    } finally {
      mock.timers.reset();
    }
  }),
);

test(
  'search announces only the result count or empty heading, keeping hits outside status',
  withDom(async () => {
    const { search } = await import('../ui/workspace/search.js');
    const { watchStatus } = await import('../ui/shared/announce.js');
    const found = search({
      search: {
        status: 'ready',
        query: 'coupon',
        results: [
          { id: 'r1', title: 'Checkout', start: 12, text: 'Applying SAVE10' },
          { id: 'r2', title: 'Cart', start: 30, text: 'Coupon box' },
        ],
      },
    });
    const empty = search({ search: { status: 'ready', query: 'none', results: [] } });
    const countEl = tagsOf(found).find((el) => el.attrs.class === 'label');
    assert.equal(countEl.attrs.role, 'status');
    const hitsEl = tagsOf(found).find((el) => (el.attrs.class || '').includes('hits'));
    assert.equal(live(hitsEl), false);
    assert.ok(!hitsEl.ancestors.some(live));
    const emptyHeading = tagsOf(empty).find((el) => el.tag === 'b');
    assert.equal(emptyHeading.attrs.role, 'status');
    assert.equal(live(emptyHeading.ancestors.at(-1)), false);

    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const say = watchStatus();
      const polite = document.getElementById('announcer');
      say(drawnText(search({ search: { status: 'idle', query: '' } })));
      say(drawnText(search({ search: { status: 'searching', query: 'coupon' } })));
      mock.timers.tick(100);
      assert.equal(polite.textContent, 'Searching');
      polite.textContent = '';
      say(drawnText(found));
      mock.timers.tick(100);
      assert.equal(polite.textContent, 'Moments · 2');
      polite.textContent = '';
      say(drawnText(empty));
      mock.timers.tick(100);
      assert.equal(polite.textContent, 'No moments found');
    } finally {
      mock.timers.reset();
    }
  }),
);

test(
  'timeline keeps seek slider, marks and trim sliders as siblings with one-second trim bounds',
  withDom(async () => {
    const { timeline } = await import('../ui/workspace/timeline.js');
    const { bindLaneDrag } = await import('../ui/workspace/lane-drag.js');
    const html = timeline(
      { id: 'r1', duration: 20, marks: [{ at: 4, text: 'Intro' }], summary: { chapters: [] } },
      { cuts: [], trim: { from: 2, to: 8 } },
    );
    const tags = tagsOf(html);
    const container = tags.find((el) => el.attrs['data-timeline'] !== undefined);
    assert.equal(container.attrs.role, undefined, 'container is not a slider');
    const seek = tags.find((el) => el.attrs['data-timeline-seek'] !== undefined);
    const mark = tags.find((el) => el.attrs.class === 'tl-mark');
    const startTrim = tags.find((el) => el.attrs['data-trim'] === 'l');
    const endTrim = tags.find((el) => el.attrs['data-trim'] === 'r');
    assert.equal(seek.attrs.role, 'slider');
    for (const sibling of [mark, startTrim, endTrim])
      assert.ok(!sibling.ancestors.some((a) => a.attrs.role === 'slider'), `${sibling.attrs.class} is not nested in a slider`);
    assert.equal(startTrim.attrs['aria-valuemin'], '0');
    assert.equal(startTrim.attrs['aria-valuemax'], '7');
    assert.equal(endTrim.attrs['aria-valuemin'], '3');
    assert.equal(endTrim.attrs['aria-valuemax'], '20');

    const root = drawn(html);
    const leftEl = root.querySelector('[data-trim="l"]');
    const rightEl = root.querySelector('[data-trim="r"]');
    const lanes = element({ attrs: { class: 'lanes', 'data-total': '20' } });
    lanes.style.setProperty = (k, v) => (lanes.style[k] = v);
    root.append(lanes);
    let trim = { from: 2, to: 8 };
    bindLaneDrag(root, {
      find: () => null,
      add() {},
      pick() {},
      remove() {},
      trim: () => trim,
      setTrim: (next) => {
        trim = next;
      },
      render() {},
    });
    root.send('keydown', key(leftEl, 'ArrowRight'));
    assert.deepEqual(trim, { from: 3, to: 8 });
    assert.equal(rightEl.attrs['aria-valuemin'], '4');
  }),
);

test('Make Edit and Agent tabs have ids, aria-controls and a labelled tabpanel outside the tablist', async () => {
  const { makePanel } = await import('../ui/workspace/make.js');
  const record = {
    id: 'r1',
    title: 'T',
    status: 'ready',
    videoId: 'v1',
    duration: 10,
    transcript: 'hello',
    marks: [],
    quiet: [],
  };
  const basePage = {
    mode: 'make',
    recipe: 'walkthrough',
    choices: { silences: false, subtitles: false, title: false, end: false, chapters: false },
    caption: { style: 'clean', size: 'M', position: 'bottom', colour: 'yellow' },
    look: { frame: false, padding: 'M', background: 'graphite', crop: null },
    zooms: [],
    hides: [],
    manual: [],
  };
  for (const [panel, activeId] of [
    ['edit', 'make-tab-edit'],
    ['agent', 'make-tab-agent'],
  ]) {
    const html = makePanel(record, { ...basePage, panel }, true);
    const tags = tagsOf(html);
    const tablist = tags.find((el) => el.attrs.role === 'tablist');
    const tabs = tags.filter((el) => el.attrs.role === 'tab');
    const tabpanel = tags.find((el) => el.attrs.role === 'tabpanel');
    assert.ok(tablist && tabpanel, panel);
    assert.equal(tabs.length, 2);
    assert.equal(tabs[0].attrs.id, 'make-tab-edit');
    assert.equal(tabs[1].attrs.id, 'make-tab-agent');
    for (const t of tabs) assert.equal(t.attrs['aria-controls'], tabpanel.attrs.id);
    assert.ok(tabpanel.attrs.id);
    assert.equal(tabpanel.attrs['aria-labelledby'], activeId);
    assert.ok(!tablist.ancestors.includes(tabpanel), 'tablist stays outside tabpanel');
  }
});

test(
  'playback speed includes the current rate in its accessible name and updates only when rate changes',
  withDom(async () => {
    const { recording } = await import('../ui/workspace/recording.js');
    const { mountPlayer, releasePlayer } = await import('../ui/workspace/player.js');
    const record = {
      id: 'r1',
      title: 'T',
      status: 'ready',
      videoId: 'v1',
      duration: 10,
      streamUrl: 'https://video.example/1.m3u8',
      marks: [],
    };
    const html = recording(
      { recordings: [record], account: { status: 'signed-in' }, prefs: {} },
      'r1',
      'summary',
      { mode: 'watch', playing: 'original', choices: {}, caption: {}, look: {}, zooms: [], hides: [], manual: [] },
    );
    assert.match(html, /data-player-speed aria-label="Playback speed 1×">1×<\/button>/);

    const listeners = (target) => {
      const map = {};
      target.addEventListener = (name, fn) => (map[name] ||= []).push(fn);
      target.emit = (name, event = {}) => {
        for (const fn of map[name] || []) fn(event);
      };
    };
    const video = element({ tag: 'video', attrs: { 'data-player': '' } });
    video.canPlayType = () => 'probably';
    video.paused = true;
    video.currentTime = 0;
    video.duration = 10;
    video.removeAttribute = (name) => delete video.attrs[name];
    video.load = () => {};
    listeners(video);
    const speed = element({
      tag: 'button',
      attrs: { 'data-player-speed': '', 'aria-label': 'Playback speed 1×' },
      text: '1×',
    });
    listeners(speed);
    let labelWrites = 0;
    const origSet = speed.setAttribute;
    speed.setAttribute = (name, value) => {
      if (name === 'aria-label') labelWrites++;
      origSet(name, value);
    };
    const box = element({ attrs: { class: 'player' } }).append(video, speed);
    const root = rootWith(box);
    document.querySelector = (sel) => root.querySelector(sel);
    globalThis.cancelAnimationFrame = () => {};
    try {
      mountPlayer(record);
      assert.equal(labelWrites, 0, 'no redundant aria-label write on initial 1x paint');
      video.emit('timeupdate');
      video.emit('timeupdate');
      assert.equal(labelWrites, 0, 'timeupdate does not rewrite speed aria-label');
      speed.emit('click');
      assert.equal(speed.textContent, '1.25×');
      assert.equal(speed.getAttribute('aria-label'), 'Playback speed 1.25×');
      assert.equal(labelWrites, 1);
      video.emit('timeupdate');
      assert.equal(labelWrites, 1, 'timeupdate after rate change does not rewrite');
      speed.emit('click');
      assert.equal(speed.getAttribute('aria-label'), 'Playback speed 1.5×');
      speed.emit('click');
      assert.equal(speed.getAttribute('aria-label'), 'Playback speed 2×');
      speed.emit('click');
      assert.equal(speed.getAttribute('aria-label'), 'Playback speed 1×');
    } finally {
      releasePlayer();
      mountPlayer(null);
      delete document.querySelector;
      delete globalThis.cancelAnimationFrame;
    }
  }),
);

test('AI Assist switches link their hints, Make switches label only the option name, and the bar mic has a stable name', async () => {
  const { panel } = await import('../ui/panel/panel.js');
  const { recorderBar } = await import('../ui/bar/bar.js');
  const { chooser } = await import('../ui/panel/sources.js');
  const { toggle } = await import('../ui/workspace/make-controls.js');

  const panelHtml = panel(tray());
  const panelSwitch = tagsOf(panelHtml).find((el) => el.attrs['data-focus'] === 'practice');
  assert.equal(panelSwitch.attrs['aria-describedby'], 'hint-practice');
  assert.match(panelHtml, /<small id="hint-practice"\s*>Live tips, only you see them<\/small\s*>/);

  chooser.toggle('assist');
  try {
    const barAssistHtml = recorderBar(tray());
    const barSwitch = tagsOf(barAssistHtml).find((el) => el.attrs['data-focus'] === 'practice');
    assert.equal(barSwitch.attrs['aria-describedby'], 'hint-bar-practice');
    assert.match(barAssistHtml, /<small id="hint-bar-practice">Live tips, only you see them<\/small>/);
  } finally {
    chooser.close();
  }

  const makeSwitch = toggle({
    key: 'silences',
    on: true,
    label: 'Remove 2 silences',
    detail: 'Pauses with nothing said · saves 0:06',
  });
  const makeEl = tagsOf(makeSwitch).find((el) => el.attrs.role === 'switch');
  assert.equal(makeEl.attrs['aria-label'], 'Remove 2 silences');
  assert.equal(makeEl.attrs['aria-describedby'], 'hint-choice-silences');
  assert.match(makeSwitch, /id="hint-choice-silences"/);

  const micButton = (s) => tagsOf(recorderBar(s)).find((el) => el.attrs.class?.includes('mic'));
  const idleOn = micButton(tray());
  const idleOff = micButton(tray({ sources: { screen: 'display:1', window: '', mic: false, camera: false } }));
  const liveUnmuted = micButton(tray({ phase: 'recording', sessionId: 's1', muted: {} }));
  const liveMuted = micButton(tray({ phase: 'recording', sessionId: 's1', muted: { mic: true } }));
  assert.equal(idleOn.attrs['aria-label'], 'Microphone');
  assert.equal(idleOn.attrs['aria-pressed'], 'true');
  assert.equal(idleOff.attrs['aria-label'], 'Microphone');
  assert.equal(idleOff.attrs['aria-pressed'], 'false');
  assert.equal(liveUnmuted.attrs['aria-label'], 'Microphone');
  assert.equal(liveUnmuted.attrs['aria-pressed'], 'true');
  assert.equal(liveUnmuted.attrs['data-tip'], 'Mute');
  assert.equal(liveMuted.attrs['aria-label'], 'Microphone');
  assert.equal(liveMuted.attrs['aria-pressed'], 'false');
  assert.equal(liveMuted.attrs['data-tip'], 'Unmute');
});

test(
  'Turn into copy announces “Copied” once on confirmed success, not when reset or failed',
  withDom(async () => {
    const { bindActions } = await import('../ui/actions.js');
    let result = false;
    window.bloom.ui = async () => result;
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const label = element({ tag: 'span', text: 'Copy' });
      label.isConnected = true;
      const button = element({
        tag: 'button',
        attrs: { 'data-turn-copy': 'bug', 'data-id': 'r1' },
      }).append(label);
      const root = rootWith(button);
      bindActions(root, {
        state: () => null,
        browse: {},
        go() {},
        setTab() {},
        page: { tool: null, zooms: [], hides: [], manual: [], trim: null },
        activeId: () => null,
        onRecording: () => false,
        render() {},
      });
      button.closest = (selector) => (selector === 'button' ? button : null);
      const click = async () => {
        root.send('click', { target: button, preventDefault() {}, stopPropagation() {} });
        await new Promise((resolve) => setImmediate(resolve));
        mock.timers.tick(100);
      };

      await click();
      const announcer = document.getElementById('announcer');
      assert.equal(announcer.textContent, '', 'failed copy announces nothing');
      assert.equal(label.textContent, 'Copy');

      result = true;
      await click();
      assert.equal(announcer.textContent, 'Copied');
      assert.equal(label.textContent, 'Copied');

      announcer.textContent = '';
      mock.timers.tick(2100);
      assert.equal(label.textContent, 'Copy');
      assert.equal(announcer.textContent, '', 'reset timer is not announced');
    } finally {
      mock.timers.reset();
    }
  }),
);

test(
  'trim drag previews the frame on a paused video, mark clicks seek only to their mark, and track clicks hand off to keyboard',
  withDom(async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const { timeline } = await import('../ui/workspace/timeline.js');
    const { mountPlayer, releasePlayer } = await import('../ui/workspace/player.js');
    const { bindLaneDrag } = await import('../ui/workspace/lane-drag.js');

    const css = fs.readFileSync(path.join(__dirname, '../ui/workspace/recording.css'), 'utf8');
    assert.match(css, /\.tl-track\s*\{[^}]*pointer-events:\s*none;/);

    const listen = (target) => {
      const map = {};
      target.addEventListener = (name, fn) => (map[name] ||= []).push(fn);
      target.removeEventListener = (name, fn) => {
        if (map[name]) map[name] = map[name].filter((f) => f !== fn);
      };
      target.emit = (name, event = {}) => {
        for (const fn of map[name] || []) fn(event);
      };
    };
    listen(globalThis.window);
    const html = timeline(
      { id: 'r1', duration: 20, marks: [{ at: 6, text: 'Here' }], summary: { chapters: [] } },
      { cuts: [], trim: true },
    );
    const root = drawn(html);
    const line = root.querySelector('[data-timeline]');
    const seekSlider = root.querySelector('[data-timeline-seek]');
    const track = root.querySelector('.tl-track');
    const mark = root.querySelector('.tl-mark');
    const rightTrim = root.querySelector('[data-trim="r"]');
    listen(line);
    line.getBoundingClientRect = () => ({ left: 0, width: 200 });
    line.setPointerCapture = () => {};
    for (const el of [line, ...line.querySelectorAll('.tl-part')])
      el.style.setProperty = (k, v) => (el.style[k] = v);

    const video = element({ tag: 'video', attrs: { 'data-player': '' } });
    video.canPlayType = () => 'probably';
    video.paused = true;
    video.currentTime = 2;
    video.duration = 20;
    video.removeAttribute = (name) => delete video.attrs[name];
    video.load = () => {};
    listen(video);
    const box = element({ attrs: { class: 'player' } }).append(video);
    const watchVideo = element({ attrs: { class: 'watch-video' } }).append(box, line);
    listen(watchVideo);
    const lanes = element({ attrs: { class: 'lanes', 'data-total': '20' } });
    lanes.style.setProperty = (k, v) => (lanes.style[k] = v);
    root.append(watchVideo, lanes);

    let trim = null;
    bindLaneDrag(root, {
      find: () => null,
      add() {},
      pick() {},
      remove() {},
      trim: () => trim,
      setTrim: (next) => {
        trim = next;
      },
      render() {},
    });

    const prevQuery = document.querySelector;
    const prevQueryAll = document.querySelectorAll;
    document.querySelector = (sel) => root.querySelector(sel);
    document.querySelectorAll = (sel) => root.querySelectorAll(sel);
    globalThis.cancelAnimationFrame = () => {};
    try {
      mountPlayer({ id: 'r1', duration: 20, streamUrl: 'https://video.example/1.m3u8' });
      video.emit('loadedmetadata');
      video.currentTime = 2;

      // 1. Drag end trim handle from 20 s to 12 s: video previews 12 s on paused video.
      line.emit('pointerdown', { button: 0, pointerId: 1, clientX: 200, target: rightTrim, preventDefault() {} });
      root.send('pointerdown', { button: 0, pointerId: 1, clientX: 200, target: rightTrim, preventDefault() {} });
      line.emit('pointermove', { clientX: 120 });
      globalThis.window.emit('pointermove', { clientX: 120 });
      assert.equal(video.currentTime, 12, 'trim drag updates video.currentTime for live preview');
      video.emit('seeked');
      assert.equal(line.style['--at'], '60%');
      line.emit('pointerup', {});
      globalThis.window.emit('pointerup', {});
      assert.deepEqual(trim, { from: 0, to: 12 });

      // 2. Keyboard on trim handle nudges trim without triggering the 5 s seek shortcut.
      const before = video.currentTime;
      const trimKey = key(rightTrim, 'ArrowLeft');
      line.emit('keydown', trimKey);
      root.send('keydown', trimKey);
      assert.deepEqual(trim, { from: 0, to: 11 });
      assert.equal(video.currentTime, before);

      // 3. Clicking a mark does not seek to pointer X; delegated click seeks only to the mark.
      line.emit('pointerdown', { button: 0, pointerId: 2, clientX: 100, target: mark, preventDefault() {} });
      assert.equal(video.currentTime, before, 'pointerdown on mark button does not seek to pointer X');
      watchVideo.emit('click', { target: mark });
      assert.equal(video.currentTime, 6, 'mark click seeks to its mark');

      // 4. Clicking the track strip or seek padding focuses seekSlider so ArrowRight works immediately.
      for (const hit of [track, seekSlider]) {
        document.activeElement = document.body;
        line.emit('pointerdown', { button: 0, pointerId: 3, clientX: 40, target: hit, preventDefault() {} });
        line.emit('pointerup', {});
        assert.equal(document.activeElement, seekSlider, `${hit.attrs.class} focuses seek slider`);
        const seekKey = key(document.activeElement, 'ArrowRight');
        line.emit('keydown', seekKey);
        assert.ok(seekKey.prevented);
        assert.equal(video.currentTime, 9);
        video.currentTime = 4;
      }
    } finally {
      releasePlayer();
      mountPlayer(null);
      document.querySelector = prevQuery;
      document.querySelectorAll = prevQueryAll;
      delete globalThis.cancelAnimationFrame;
      delete globalThis.window.addEventListener;
      delete globalThis.window.removeEventListener;
      delete globalThis.window.emit;
    }
  }),
);

test('Agent tabpanel preserves 16 px margins on thread, composer and plan bar, and timeline trim uses lane duration', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { makePanel } = await import('../ui/workspace/make.js');
  const { timeline } = await import('../ui/workspace/timeline.js');

  const css = fs.readFileSync(path.join(__dirname, '../ui/workspace/recording.css'), 'utf8');
  assert.match(
    css,
    /\.make-tab-panel\s*>\s*:not\(\.make-choices\):not\(\.make-foot\)\s*\{[^}]*margin:\s*16px 16px 0;/,
  );
  const plan = {
    cut: { silences: true, trim: null, stretches: [] },
    captions: { on: false, style: 'clean', size: 'M', position: 'bottom', highlight: 'yellow' },
    text: { title: null, titleStyle: 'over', endCard: null },
    look: { frame: false, background: 'graphite' },
    zooms: [],
    hides: [],
    notes: [],
    summary: 'Shorten',
  };
  const html = makePanel(
    {
      id: 'r1',
      title: 'T',
      status: 'ready',
      videoId: 'v1',
      duration: 10,
      transcript: 'hi',
      marks: [],
      quiet: [],
      agent: { status: 'ready', request: 'shorten', plan, seconds: 1 },
    },
    {
      mode: 'make',
      panel: 'agent',
      recipe: 'walkthrough',
      choices: {},
      caption: { style: 'clean', size: 'M', position: 'bottom', colour: 'yellow' },
      look: { frame: false, padding: 'M', background: 'graphite', crop: null },
      zooms: [],
      hides: [],
      manual: [],
    },
    true,
  );
  const tags = tagsOf(html);
  const tabpanel = tags.find((el) => el.attrs.role === 'tabpanel');
  for (const cls of ['agent-thread', 'plan-bar', 'agent-composer']) {
    const el = tags.find((node) => (node.attrs.class || '').split(' ').includes(cls));
    assert.equal(el.ancestors.at(-1), tabpanel, `${cls} is a direct child of .make-tab-panel`);
  }

  // Timeline extended to 21 by a chapter at 20, while lane duration is 20: trim bounds follow 20.
  const tl = timeline(
    {
      id: 'r1',
      duration: 20,
      marks: [],
      summary: { chapters: [{ title: 'Start', at: 0 }, { title: 'End', at: 20 }] },
    },
    { trim: true },
  );
  const tlTags = tagsOf(tl);
  const seek = tlTags.find((el) => el.attrs['data-timeline-seek'] !== undefined);
  const startTrim = tlTags.find((el) => el.attrs['data-trim'] === 'l');
  const endTrim = tlTags.find((el) => el.attrs['data-trim'] === 'r');
  assert.equal(seek.attrs['aria-valuemax'], '21');
  assert.equal(startTrim.attrs['aria-valuemax'], '19');
  assert.equal(endTrim.attrs['aria-valuemax'], '20');
  assert.equal(endTrim.attrs['aria-valuenow'], '20');
});

test('a late mark keeps trim handles and shading on the recording duration', async () => {
  const { timeline } = await import('../ui/workspace/timeline.js');
  const recording = { duration: 60, marks: [{ at: 60.6 }] };
  for (const [trim, start, end] of [[true, 0, 100], [{ from: 15, to: 45 }, 25, 75]]) {
    const tags = tagsOf(timeline(recording, { trim }));
    const handles = tags.filter((el) => el.attrs['data-trim']);
    const shades = tags.filter((el) => el.attrs.class === 'tl-trim-out');
    assert.equal(handles[1].attrs.style, `left:${end}%`);
    assert.equal(handles[0].attrs.style, `left:${start}%`);
    assert.equal(shades[0].attrs.style, `left:0;width:${start}%`);
    assert.equal(shades[1].attrs.style, `left:${end}%;right:0`);
    assert.equal(handles[1].attrs['aria-valuemax'], '60');
  }
});

// Redraw the dock as the workspace does, replacing the focused button on every tick.
async function dockPage(s) {
  const { createBarController } = await import('../ui/bar/controller.js');
  const { recorderBar } = await import('../ui/bar/bar.js');
  const { focusMark, findAgain } = await import('../ui/shared/keep-focus.js');
  const root = markupRoot();
  const render = () => {
    const mark = focusMark(document.activeElement);
    const words = root.querySelector('.rb-note input')?.value;
    root.innerHTML = recorderBar(s, dock.options()) + '<main><button>Other</button></main>';
    const field = root.querySelector('.rb-note input');
    if (field) field.value = words ?? '';
    dock.drawn();
    document.body.focus();
    findAgain(root, mark)?.focus();
  };
  const dock = createBarController(root, { state: () => s, render, docked: true });
  const query = root.querySelector;
  root.querySelector = (selector) =>
    selector === '.rb-note input' ? query('.rb-note')?.querySelector('input') : query(selector);
  render();
  return { root, render, dock };
}

test('Escape during composition keeps the note and its text until the next Escape', withDom(async () => {
  const { root, dock } = await dockPage(tray({ phase: 'recording' }));
  dock.message({ type: 'note', at: 5 });
  const input = root.querySelector('input[name="note"]');
  input.value = 'メモ';
  for (const signal of composing) {
    root.send('keydown', key(input, 'Escape', signal));
    assert.equal(root.querySelector('input[name="note"]')?.value, 'メモ');
  }
  root.send('keydown', key(input, 'Escape'));
  assert.equal(root.querySelector('.rb-note'), null);
}));

for (const layer of ['menu', 'dialog', 'bar menu']) {
  test('one Escape closes the ' + layer + ' and cancels a docked count without starting', withDom(async () => {
    const { counting, endCount } = await import('../ui/bar/countdown.js');
    const { chooser } = await import('../ui/panel/sources.js');
    const { root } = await dockPage(tray());
    const commands = [];
    window.bloom.command = (name) => commands.push(name);
    globalThis.cancelAnimationFrame = () => {};
    document.querySelectorAll = () => [];
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    try {
      root.send('click', { target: root.querySelector('[data-bar="start"]') });
      assert.equal(counting(), 3);
      const menu = element({ tag: 'details', attrs: { class: 'record-menu' } });
      const dialog = element({ tag: 'dialog' });
      dialog.close = (value) => {
        dialog.returnValue = value;
        dialog.open = false;
      };
      if (layer === 'menu') {
        const item = element({ tag: 'button' });
        root.append(menu.append(element({ tag: 'summary' }), item));
        item.focus();
      } else if (layer === 'dialog') {
        const input = element({ tag: 'input' });
        document.body.append(dialog.append(input));
        input.focus();
      } else {
        root.send('click', { target: root.querySelector('[data-chooser="menu"]'), stopPropagation() {} });
        assert.equal(chooser.current(), 'menu');
      }
      for (const signal of composing) {
        const event = key(document.activeElement, 'Escape', { ...signal, stopImmediatePropagation() {} });
        document.send('keydown', event);
        assert.equal(counting(), 3);
        assert.equal(event.prevented, false);
        if (layer === 'menu') assert.equal(menu.open, true);
        if (layer === 'dialog') assert.equal(dialog.open, true);
        if (layer === 'bar menu') assert.equal(chooser.current(), 'menu');
      }
      if (layer === 'dialog') {
        mock.timers.tick(800);
        assert.equal(counting(), 2);
      }
      document.send('keydown', key(document.activeElement, 'Escape', { stopImmediatePropagation() {} }));
      assert.equal(counting(), 0);
      if (layer === 'menu') assert.equal(menu.open, false);
      if (layer === 'dialog') {
        assert.equal(dialog.open, false);
        assert.equal(dialog.returnValue, 'cancel');
      }
      assert.equal(chooser.isOpen(), false);
      assert.equal(document.activeElement, root.querySelector('[data-bar="start"]'));
      for (let i = 0; i < 5; i++) mock.timers.tick(800);
      assert.deepEqual(commands, []);
    } finally {
      chooser.close();
      endCount();
      delete globalThis.cancelAnimationFrame;
      mock.timers.reset();
    }
  }));
}

for (const motion of ['reduced', 'normal']) {
  test('Escape from the body dismisses a docked confirmation and returns focus with ' + motion + ' motion', withDom(async () => {
    const { chooser } = await import('../ui/panel/sources.js');
    const { root } = await dockPage(tray({ phase: 'recording' }));
    const commands = [];
    window.bloom.command = (name) => commands.push(name);
    globalThis.matchMedia = () => ({ matches: motion === 'reduced' });
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      for (const name of ['discard', 'restart']) {
        const selector = `[data-chooser="${name}"]`;
        root.send('click', { target: root.querySelector(selector), stopPropagation() {} });
        document.body.focus();
        document.send('keydown', key(document.body, 'Escape', { stopImmediatePropagation() {} }));
        if (motion === 'normal') {
          mock.timers.tick(0);
          assert.equal(chooser.current(), name);
          mock.timers.tick(170);
        }
        assert.equal(chooser.isOpen(), false);
        assert.deepEqual(commands, []);
        assert.equal(document.activeElement, root.querySelector(selector));
      }
    } finally {
      chooser.close();
      mock.timers.reset();
      delete globalThis.matchMedia;
    }
  }));
}

function dockPresses(run) {
  return withDom(async () => {
    const { counting, endCount } = await import('../ui/bar/countdown.js');
    const { root, dock } = await dockPage(tray());
    globalThis.cancelAnimationFrame = () => {};
    document.querySelectorAll = () => [];
    const commands = [];
    window.bloom.command = (name) => commands.push(name);
    root.querySelector('[data-bar="start"]').focus();
    const click = (detail) => {
      const target = document.activeElement;
      assert.equal(target.dataset.bar, 'start');
      assert.ok(!target.disabled);
      root.send('click', { target, detail });
    };
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    try {
      run({ root, dock, click, counting, commands });
    } finally {
      endCount();
      delete globalThis.cancelAnimationFrame;
      mock.timers.reset();
    }
  });
}

function pastChime() {
  for (let i = 0; i < 5; i++) mock.timers.tick(800);
}

function secondPress(first, second, ms, cancels) {
  const name = (detail) => detail ? 'pointer click ' + detail : 'keyboard press';
  const action = name(first) + ' then ' + name(second) + ' at ' + ms + ' ms';
  const outcome = cancels ? 'cancels' : 'starts once';
  test('Record: ' + action + ' ' + outcome, dockPresses(({ click, counting, commands }) => {
    click(first);
    assert.equal(counting(), 3);
    mock.timers.tick(ms);
    click(second);
    assert.equal(counting(), cancels ? 0 : 3);
    pastChime();
    assert.deepEqual(commands, cancels ? [] : ['start']);
  }));
}

for (const ms of [0, 240, 299, 300, 301]) secondPress(0, 0, ms, true);
for (const detail of [1, 2])
  for (const ms of [299, 300, 301]) secondPress(1, detail, ms, ms >= 300);
secondPress(0, 1, 240, false);
secondPress(1, 0, 240, true);

for (const cancel of [false, true]) {
  test('held Enter on ' + (cancel ? 'the count cancels once' : 'Record starts once'),
    dockPresses(({ root, click, counting, commands }) => {
      // Enter activates on each keydown unless its default action is prevented.
      const enter = (repeat) => {
        const event = key(document.activeElement, 'Enter', { repeat });
        root.send('keydown', event);
        if (!event.prevented) click(0);
      };
      if (cancel) {
        click(0);
        mock.timers.tick(400);
      }
      enter(false);
      assert.equal(counting(), cancel ? 0 : 3);
      for (let i = 0; i < 7; i++) {
        mock.timers.tick(400);
        enter(true);
        assert.equal(counting() === 0, cancel);
      }
      mock.timers.tick(800);
      assert.deepEqual(commands, cancel ? [] : ['start']);
    }));
}

test('held Space on Record activates once on release', dockPresses(({ root, click, counting, commands }) => {
  const target = document.activeElement;
  for (const repeat of [false, true, true]) {
    const event = key(target, ' ', { repeat });
    root.send('keydown', event);
    if (!repeat) assert.equal(event.prevented, false);
    mock.timers.tick(400);
    assert.equal(counting(), 0);
  }
  const release = key(target, ' ');
  root.send('keyup', release);
  if (!release.prevented) click(0);
  pastChime();
  assert.deepEqual(commands, ['start']);
}));

test('repeat Enter on the bar menu button is left alone', withDom(async () => {
  const { root } = await dockPage(tray());
  const event = key(root.querySelector('[data-chooser="menu"]'), 'Enter', { repeat: true });
  root.send('keydown', event);
  assert.equal(event.prevented, false);
}));

test('cancel-count stops Record immediately', dockPresses(({ dock, click, counting, commands }) => {
  click(1);
  dock.message({ type: 'cancel-count' });
  assert.equal(counting(), 0);
  pastChime();
  assert.deepEqual(commands, []);
}));

for (const cancel of ['Escape', 'Space', 'Space during chime']) {
  test('docked count cancels with ' + cancel + ' and sends no start', withDom(async () => {
    const { counting, endCount } = await import('../ui/bar/countdown.js');
    const { root } = await dockPage(tray());
    globalThis.cancelAnimationFrame = () => {};
    document.querySelectorAll = () => [];
    const commands = [];
    window.bloom.command = (name) => commands.push(name);
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    try {
      // Space activates only a focused, enabled button.
      const space = () => {
        const target = document.activeElement;
        if (target.tagName === 'BUTTON' && !target.disabled) root.send('click', { target });
      };
      root.querySelector('[data-bar="start"]').focus();
      space();
      assert.equal(counting(), 3);
      mock.timers.tick(301);
      if (cancel === 'Escape') {
        document.body.focus();
        document.send('keydown', key(document.activeElement, 'Escape', { stopImmediatePropagation() {} }));
      } else {
        if (cancel.endsWith('chime')) {
          mock.timers.tick(499);
          mock.timers.tick(800);
          mock.timers.tick(800);
          assert.equal(counting(), -1);
        }
        space();
      }
      for (let i = 0; i < 5; i++) mock.timers.tick(800);
      assert.deepEqual(commands, []);
      assert.equal(counting(), 0);
    } finally {
      endCount();
      delete globalThis.cancelAnimationFrame;
      mock.timers.reset();
    }
  }));
}

async function makePage(draw, record = { id: 'r', duration: 20 }, initial = {}) {
  const { bindActions } = await import('../ui/actions.js');
  const root = markupRoot();
  const page = { look: {}, zooms: [], hides: [], manual: [], choices: {}, caption: {}, ...initial };
  const { focusMark, findAgain } = await import('../ui/shared/keep-focus.js');
  const { shapeKey } = await import('../ui/shared/shape.js');
  const state = { recordings: [record] };
  let shape;
  const render = (force = true) => {
    const next = shapeKey('workspace', state, { page });
    if (!force && next === shape) return;
    shape = next;
    const mark = focusMark(root.contains(document.activeElement) ? document.activeElement : null);
    root.innerHTML = draw(page);
    findAgain(root, mark)?.focus();
  };
  bindActions(root, {
    state: () => state, activeId: () => record.id, page, render,
  });
  render();
  const press = (selector) => {
    const target = root.querySelector(selector);
    target.focus();
    root.send('click', { target });
  };
  const update = (patch) => {
    Object.assign(state, patch);
    render(false);
  };
  return { root, page, press, render, update };
}

function withMakePlayer(check) {
  return withDom(async () => {
    const player = await import('../ui/workspace/player.js');
    const record = { id: 'make-player', duration: 20, streamUrl: 'https://video.example/1.m3u8' };
    const { root, render, press } = await makePage(() => `
      <div class="player"><video data-player></video><span data-player-time></span></div>
      <div data-timeline><div data-timeline-seek></div></div>
      <button data-take-record></button>`, record);
    document.querySelector = (sel) => root.querySelector(sel);
    document.querySelectorAll = (sel) => root.querySelectorAll(sel);
    globalThis.cancelAnimationFrame = () => {};
    const commands = [];
    window.bloom.command = (name, args) => commands.push([name, args]);
    const video = root.querySelector('[data-player]');
    const events = rootWith();
    Object.assign(video, {
      addEventListener(name, fn, { signal } = {}) {
        events.addEventListener(name, () => {
          if (!signal?.aborted) fn();
        });
      },
      emit: events.send,
      canPlayType: () => 'probably',
      paused: true, currentTime: 0, duration: record.duration,
      pause() {}, removeAttribute() {}, load() {},
    });
    function mount() {
      const placeholder = root.querySelector('[data-player]');
      placeholder.replaceWith = (kept) => placeholder.parent.append(kept);
      const line = root.querySelector('[data-timeline]');
      const slider = line.querySelector('[data-timeline-seek]');
      line.style.setProperty = () => {};
      const listeners = rootWith();
      line.addEventListener = listeners.addEventListener;
      player.mountPlayer(record);
      return { slider, time: root.querySelector('[data-player-time]'), send: listeners.send };
    }
    try {
      await check({ player, record, video, mount, render, press, commands });
    } finally {
      player.releasePlayer();
      player.mountPlayer(null);
      delete globalThis.cancelAnimationFrame;
    }
  });
}

for (const method of ['Home', 'seek']) {
  test(`Make re-records from the beginning after ${method} returns a redrawn player to zero`,
    withMakePlayer(({ player, video, mount, render, press, commands }) => {
      mount();
      video.emit('loadedmetadata');
      video.currentTime = 12;
      player.releasePlayer();
      render();
      const { slider, time, send } = mount();
      slider.focus();
      if (method === 'Home') send('keydown', key(slider, 'Home'));
      else player.seek(0);
      video.emit('seeked');
      assert.equal(video.currentTime, 0);
      press('[data-take-record]');
      assert.deepEqual({
        commands,
        position: slider.getAttribute('aria-valuenow'),
        label: slider.getAttribute('aria-valuetext'),
        time: time.textContent,
      }, {
        commands: [['recordTake', { id: 'make-player', from: 0, onTake: false }]],
        position: '0',
        label: '0:00 of 0:20',
        time: '0:00 / 0:20',
      });
    }));
}

test('Make shows a pending seek even if the video reports a different time before metadata',
  withMakePlayer(({ player, video, mount }) => {
    const { slider, time } = mount();
    video.currentTime = 3;
    player.seek(12);
    video.emit('durationchange');
    assert.equal(player.playhead(), 12);
    assert.equal(slider.getAttribute('aria-valuetext'), '0:12 of 0:20');
    assert.equal(time.textContent, '0:12 / 0:20');
    video.emit('loadedmetadata');
    assert.equal(video.currentTime, 12);
  }));

test('Make keeps the requested position until the video has applied it',
  withMakePlayer(({ player, record, video, mount }) => {
    player.startAt(record.id, 12);
    let current = 0;
    const readings = [];
    const { slider, time } = mount();
    const read = () => [player.playhead(), slider.getAttribute('aria-valuetext'), time.textContent];
    const expected = [12, '0:12 of 0:20', '0:12 / 0:20'];
    assert.deepEqual(read(), expected);
    Object.defineProperty(video, 'currentTime', {
      get: () => current,
      set(value) {
        // Observe the handoff before the media element reflects the seek.
        video.emit('timeupdate');
        readings.push(read());
        current = value;
      },
    });
    video.emit('loadedmetadata');
    assert.deepEqual(readings, [expected]);
    assert.equal(video.currentTime, 12);
    assert.deepEqual(read(), expected);
  }));

for (const tool of ['hide', 'zoom']) {
  test('Enter places the first ' + tool + ' and focuses its frame', withDom(async () => {
    const { focusTools, focusOverlay, selected } = await import('../ui/workspace/make-focus.js');
    const { root, page, press } = await makePage((p) => focusOverlay(p) + focusTools(p));
    press(`[data-focus-tool="${tool}"]`);
    const area = root.querySelector('[data-draw]');
    assert.equal(area.getAttribute('tabindex'), '0');
    assert.equal(document.activeElement, area);
    root.send('keydown', key(area, 'Enter'));
    assert.equal(page.tool, null);
    assert.equal(selected(page).from, 0);
    assert.equal(selected(page).to, 5);
    assert.equal(document.activeElement.dataset.drag, tool);
    assert.equal(root.querySelector('[data-draw]'), null);
  }));
}

test('drawing uses the current playhead and clips the default duration at the end', withDom(async () => {
  const { bindFocusKeys } = await import('../ui/workspace/focus-keys.js');
  const { focusOverlay } = await import('../ui/workspace/make-focus.js');
  const root = markupRoot();
  const page = { tool: 'hide', hides: [], zooms: [], look: {} };
  const render = () => { root.innerHTML = focusOverlay(page); };
  bindFocusKeys(root, { page, render, now: () => 17, duration: () => 20 });
  render();
  root.send('keydown', key(root.querySelector('[data-draw]'), 'Enter'));
  assert.deepEqual(page.hides.map(({ from, to }) => [from, to]), [[17, 20]]);
}));

async function openCrop() {
  const { lookChoices, cropEditor } = await import('../ui/workspace/make-look.js');
  const view = await makePage((p) => cropEditor(p) + lookChoices(p));
  view.press('[data-crop="start"]');
  return view;
}

const edgeButton = (edge, direction) => `button[aria-label="Move ${edge} edge ${direction}"]`;
const inset = (root, edge) =>
  root.querySelectorAll('input').find((el) => el.attrs['aria-label'] === `${edge} inset, percent`) || null;

async function makeWithCrop(subtitles = true) {
  const { makePanel } = await import('../ui/workspace/make.js');
  const { cropEditor, freshLook, freshCaption } = await import('../ui/workspace/make-look.js');
  const record = {
    id: 'r', duration: 20, title: 'Test', transcript: 'hello', status: 'ready', videoId: 'v',
  };
  const view = await makePage((p) => cropEditor(p) + makePanel(record, p, true), record, {
    mode: 'make', open: 'look', recipe: 'walkthrough', choices: { subtitles },
    look: freshLook(), caption: freshCaption(), kept: [],
  });
  const versions = [];
  window.bloom.command = (name, args) => {
    if (name === 'makeVersion') versions.push(args);
  };
  view.press('[data-crop="start"]');
  return { ...view, record, versions };
}

for (const scenario of ['subtitles', 'an earlier crop', 'the Agent tab', 'crop alone']) {
  test('Make video uses the open crop with ' + scenario, withDom(async () => {
    const subtitles = scenario !== 'crop alone';
    const { root, page, press, versions } = await makeWithCrop(subtitles);
    if (scenario === 'an earlier crop') {
      press('[data-crop="done"]');
      press('[data-crop="start"]');
    }
    press(edgeButton('left', 'in'));
    if (scenario === 'the Agent tab') press('[data-make-panel="agent"]');
    assert.ok(!root.querySelector('[data-make]').disabled);
    press('[data-make]');
    assert.equal(versions.length, 1);
    assert.equal(versions[0].subtitles, subtitles);
    assert.deepEqual(versions[0].crop, { top: 0.1, left: 0.12, right: 0.1, bottom: 0.1 });
    assert.deepEqual(page.look.crop, versions[0].crop);
    assert.equal(page.cropping, null);
    assert.equal(root.querySelector('.crop-box'), null);
    assert.equal(document.activeElement, root.querySelector('[data-make]'));
  }));
}

test('Make video drops an earlier crop when the open insets are zero', withDom(async () => {
  const { page, press, versions } = await makeWithCrop();
  press('[data-crop="done"]');
  press('[data-crop="start"]');
  press('[data-crop="reset"]');
  press('[data-make]');
  assert.ok(!('crop' in versions[0]));
  assert.equal(page.look.crop, null);
  assert.equal(page.cropping, null);
}));

test('Make video availability and Look summary follow the open crop', withDom(async () => {
  const { root, press } = await makeWithCrop(false);
  assert.match(root.html, />Cropped</);
  press('[data-crop="done"]');
  press('[data-crop="start"]');
  press('[data-crop="reset"]');
  assert.ok(root.querySelector('[data-make]').disabled);
  assert.doesNotMatch(root.html, />Cropped</);
  press(edgeButton('left', 'in'));
  assert.ok(!root.querySelector('[data-make]').disabled);
  assert.match(root.html, />Cropped</);
}));

test('Make video accepts a typed crop alone immediately after Reset', withDom(async () => {
  const { root, press, versions } = await makeWithCrop(false);
  press('[data-crop="reset"]');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const button = root.querySelector('[data-make]');
    assert.ok(button.disabled);
    const target = typeInset(root, 'Left', '42');
    assert.ok(!button.disabled);
    root.send('change', { target });
    press('[data-make]');
    assert.equal(versions[0].crop.left, 0.42);
  } finally {
    mock.timers.reset();
  }
}));

for (const activation of ['click', 'Enter']) {
  test('Make video includes the last typed inset on ' + activation, withDom(async () => {
    const { root, page, record, update, versions } = await makeWithCrop();
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const button = root.querySelector('[data-make]');
      const field = typeInset(root, 'Left', '42');
      root.send('change', { target: field });
      button.focus();
      if (activation === 'Enter') {
        const enter = key(button, 'Enter');
        root.send('keydown', enter);
        document.send('keydown', enter);
        assert.ok(!enter.prevented);
      }
      // Native buttons dispatch click for both pointer and Enter.
      root.send('click', { target: button, detail: activation === 'Enter' ? 0 : 1 });
      assert.equal(versions[0].crop?.left, 0.42);
      assert.equal(page.look.crop.left, 0.42);
      record.making = { status: 'error', message: 'Failed' };
      update({});
      mock.timers.tick(300);
      assert.equal(page.look.crop.left, 0.42);
      assert.equal(page.cropping, null);
      assert.equal(document.activeElement, root.querySelector('[data-make]'));
    } finally {
      mock.timers.reset();
    }
  }));
}

test('Crop names the frame, its four percentages and all eight steps', withDom(async () => {
  const { root, press } = await openCrop();
  assert.equal(root.querySelector('.crop-box[role="group"]').getAttribute('aria-label'), 'Crop area');
  assert.match(root.html, /Arrows move · Shift\+arrows resize/);
  assert.match(root.html, /Adjust edges below, or drag or use arrows on the frame\./);
  for (const name of ['Top', 'Right', 'Bottom', 'Left']) {
    const field = inset(root, name);
    assert.equal(field.getAttribute('type'), 'number');
    assert.equal(field.getAttribute('value'), '10');
    for (const direction of ['out', 'in']) {
      const button = root.querySelector(edgeButton(name.toLowerCase(), direction));
      assert.equal(button.getAttribute('title'), button.getAttribute('aria-label'));
    }
  }
  press('[data-crop="done"]');
  assert.equal(inset(root, 'Top'), null);
}));

test('Crop steps each edge alone by two percentage points in either direction', withDom(async () => {
  const { root, page, press } = await openCrop();
  const initial = { ...page.cropping };
  for (const edge of ['top', 'right', 'bottom', 'left']) {
    for (const [direction, expected] of [['in', 0.12], ['out', 0.1]]) {
      const selector = edgeButton(edge, direction);
      assert.ok(root.querySelector(selector), selector);
      press(selector);
      assert.deepEqual(page.cropping, { ...initial, [edge]: expected });
      assert.match(root.querySelector('.crop-box').attrs.style, new RegExp(`${edge}:${expected * 100}%`));
    }
  }
}));

test('Crop disables only inward steps on the axis at 10% and explains the limit', withDom(async () => {
  const { root, page, render, press } = await openCrop();
  page.cropping.left = 0.39;
  page.cropping.right = 0.5;
  render();
  const left = edgeButton('left', 'in');
  assert.ok(root.querySelector(left));
  press(left);
  assert.equal(page.cropping.left, 0.4);
  assert.match(root.html, /role="status">Minimum crop size is 10%\./);
  for (const edge of ['left', 'right']) {
    const button = root.querySelector(edgeButton(edge, 'in'));
    assert.equal(button.attrs['aria-disabled'], 'true');
    assert.equal(button.hasAttribute('disabled'), false);
    press(edgeButton(edge, 'in'));
  }
  assert.equal(page.cropping.right, 0.5);
  press(edgeButton('top', 'in'));
  assert.equal(page.cropping.top, 0.12);
  press(edgeButton('left', 'out'));
  assert.equal(page.cropping.left, 0.38);
  assert.notEqual(root.querySelector(left).attrs['aria-disabled'], 'true');
  assert.doesNotMatch(root.html, /role="status">Minimum crop size/);
}));

test('Crop shows dragged percentages before release and steps from the dropped edges', withDom(async () => {
  const { root, page, press } = await openCrop();
  const listeners = new Map();
  window.addEventListener = (name, fn) => listeners.set(name, fn);
  window.removeEventListener = (name) => listeners.delete(name);
  root.querySelector('[data-crop-area]').getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 1000, height: 1000 });
  const target = root.querySelector('[data-crop-handle="nw"]');
  root.send('pointerdown', { target, clientX: 100, clientY: 100, preventDefault() {} });
  try {
    listeners.get('pointermove')({ clientX: 235, clientY: 800 });
    assert.ok(inset(root, 'Left'), 'live left inset');
    assert.equal(inset(root, 'Left').value, '23.5');
    assert.equal(inset(root, 'Top').value, '80');
    assert.equal(root.querySelector(edgeButton('bottom', 'in')).attrs['aria-disabled'], 'true');
    assert.equal(root.querySelector('.crop-limit').hidden, false);
    assert.equal(root.querySelector('.crop-min-tag')?.hidden, false);
  } finally {
    listeners.get('pointerup')();
  }
  assert.equal(inset(root, 'Left').attrs.value, '23.5');
  press(edgeButton('left', 'out'));
  assert.equal(page.cropping.left, 0.215);
}));

test('Crop keeps focus on the same step through a redraw at the limit', withDom(async () => {
  const { root, page, render, press } = await openCrop();
  page.cropping.bottom = 0.78;
  render();
  const selector = edgeButton('top', 'in');
  const button = root.querySelector(selector);
  assert.ok(button, 'top inward step');
  press(selector);
  const found = root.querySelector(selector);
  assert.notEqual(found, button);
  assert.equal(document.activeElement, found);
  assert.equal(found.attrs['aria-disabled'], 'true');
}));

test('Crop accepts a typed inset and shows frame key changes before redraw', withDom(async () => {
  const { root, page } = await openCrop();
  const field = inset(root, 'Left');
  assert.ok(field, 'left percentage');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    field.value = '21.5';
    root.send('change', { target: field });
    assert.equal(page.cropping.left, 0.215);
    const frame = root.querySelector('.crop-box');
    assert.equal(frame.style.left, '21.5%');
    root.send('keydown', key(frame, 'ArrowRight'));
    assert.equal(field.value, '23.5');
    root.send('keydown', key(field, 'ArrowDown'));
    assert.equal(field.value, '21.5');
    assert.equal(page.cropping.left, 0.215);
  } finally {
    mock.timers.reset();
  }
}));

function typeInset(root, edge, value) {
  const target = inset(root, edge);
  target.focus();
  target.value = value;
  root.send('input', { target });
  return target;
}

for (const cause of ['the previous inset settling', 'a state update']) {
  test('Crop keeps a typed percentage through ' + cause, withDom(async () => {
    const { root, page, update } = await openCrop();
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      root.send('change', { target: typeInset(root, 'Top', '25') });
      const before = typeInset(root, 'Left', '42');
      if (cause === 'a state update') update({ progress: 50 });
      else mock.timers.tick(300);
      const left = inset(root, 'Left');
      assert.notEqual(left, before);
      assert.equal(document.activeElement, left);
      assert.equal(left.value, '42');
      assert.equal(page.cropping.left, 0.1);
      update({ progress: 60 });
      const target = inset(root, 'Left');
      assert.equal(target.value, '42');
      root.send('change', { target });
      assert.equal(page.cropping.left, 0.42);
      assert.equal(page.cropping.top, 0.25);
    } finally {
      mock.timers.reset();
    }
  }));
}

test('Crop keeps an empty draft until change restores the previous inset', withDom(async () => {
  const { root, page, render } = await openCrop();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    typeInset(root, 'Left', '');
    render();
    const target = inset(root, 'Left');
    assert.equal(target.value, '');
    root.send('change', { target });
    assert.equal(page.cropping.left, 0.1);
    assert.equal(target.value, '10');
  } finally {
    mock.timers.reset();
  }
}));

test('Crop follows the frame before typing and after a clamp', withDom(async () => {
  const { root, page, render } = await openCrop();
  const { adjustCrop } = await import('../ui/workspace/crop-drag.js');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    inset(root, 'Left').focus();
    page.cropping = adjustCrop(page.cropping, 'left', 0.02);
    render();
    assert.equal(document.activeElement, inset(root, 'Left'));
    assert.equal(document.activeElement.value, '12');
    root.send('change', { target: typeInset(root, 'Left', '95') });
    render();
    assert.equal(document.activeElement.value, '80');
    page.cropping = adjustCrop(page.cropping, 'left', -0.02);
    render();
    assert.equal(document.activeElement.value, '78');
  } finally {
    mock.timers.reset();
  }
}));

for (const commit of ['focusout', 'Enter']) {
  test('Crop commits a restored percentage on ' + commit + ' without further input', withDom(async () => {
    const { root, page, render } = await openCrop();
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      typeInset(root, 'Left', '42');
      render();
      const target = inset(root, 'Left');
      if (commit === 'Enter') root.send('keydown', key(target, 'Enter'));
      else root.send('focusout', { target });
      assert.equal(page.cropping.left, 0.42);
    } finally {
      mock.timers.reset();
    }
  }));
}

test('Crop announces a typed clamp once without waiting for another action', withDom(async () => {
  const { watchStatus } = await import('../ui/shared/announce.js');
  const { SETTLE_MS } = await import('../ui/shared/settle.js');
  const { lookChoices, cropEditor } = await import('../ui/workspace/make-look.js');
  const watch = watchStatus();
  const { spoken } = await spokenStatuses();
  const { root, page, render, press } = await makePage((p) => {
    const html = cropEditor(p) + lookChoices(p);
    watch(drawnText(html));
    return html;
  });
  press('[data-crop="start"]');
  page.cropping.right = 0.45;
  render();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const field = inset(root, 'Left');
    field.focus();
    field.value = '60';
    root.send('change', { target: field });
    assert.equal(field.value, '45');
    mock.timers.tick(SETTLE_MS);
    mock.timers.tick(100);
    assert.deepEqual(spoken, ['Minimum crop size is 10%.']);
    assert.equal(document.activeElement, inset(root, 'Left'));
    render();
    mock.timers.tick(100);
    assert.equal(spoken.length, 1);
    // The minimum is already on screen. A second clamp should say just the value.
    const again = inset(root, 'Left');
    again.value = '65';
    root.send('change', { target: again });
    mock.timers.tick(SETTLE_MS);
    mock.timers.tick(100);
    assert.deepEqual(spoken, ['Minimum crop size is 10%.', 'Left inset, percent, 45']);
  } finally {
    mock.timers.reset();
  }
}));

test('Crop announces a typed clamp to zero when there is no minimum notice', withDom(async () => {
  const { root } = await openCrop();
  const { spoken } = await spokenStatuses();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const field = inset(root, 'Left');
    field.value = '-1';
    root.send('change', { target: field });
    assert.equal(field.value, '0');
    mock.timers.tick(500);
    assert.deepEqual(spoken, ['Left inset, percent, 0']);
  } finally {
    mock.timers.reset();
  }
}));

test('Crop steps use the minus and plus icons without changing the button names', withDom(async () => {
  const { root } = await openCrop();
  for (const side of ['top', 'right', 'bottom', 'left']) {
    for (const [direction, path] of [['out', 'M3.5 8h9'], ['in', 'M8 3.5v9M3.5 8h9']]) {
      const icon = root.querySelector(edgeButton(side, direction)).querySelector('svg.ic');
      assert.ok(icon, `${side} ${direction}`);
      assert.equal(icon.attrs['aria-hidden'], 'true');
      assert.equal(icon.attrs.viewBox, '0 0 16 16');
      assert.equal(icon.attrs['stroke-width'], '1.8');
      assert.equal(icon.querySelector('path').attrs.d, path);
    }
  }
}));

test('Crop marks the frame at the minimum and removes the tag when enlarged', withDom(async () => {
  const { root, page, render, press } = await openCrop();
  page.cropping.left = 0.4;
  page.cropping.right = 0.5;
  render();
  const tag = () => drawnText(root.html).querySelector('.crop-min-tag');
  assert.equal(tag()?.textContent, '10% min');
  assert.equal(tag().hasAttribute('hidden'), false);
  assert.equal(tag().attrs['aria-hidden'], 'true');
  press(edgeButton('right', 'out'));
  assert.ok(!tag() || tag().hasAttribute('hidden'));
}));

test('Crop describes moving the whole frame and resizing from the right and bottom', withDom(async () => {
  const { root } = await openCrop();
  const frame = drawnText(root.html).querySelector('.crop-box');
  const help = frame.attrs['aria-describedby'].split(' ').map((id) =>
    frame.parentElement.querySelector(`[id="${id}"]`).textContent).join(' ');
  assert.match(help, /Arrows move · Shift\+arrows resize/);
  assert.match(help, /Arrows move the whole frame\. Shift\+arrows resize from the right and bottom edges\./);
}));

test('Crop focuses its frame, moves and resizes within bounds and returns after Done', withDom(async () => {
  const { lookChoices, cropEditor } = await import('../ui/workspace/make-look.js');
  const { root, page, press } = await makePage((p) => cropEditor(p) + lookChoices(p));
  press('[data-crop="start"]');
  const frame = root.querySelector('.crop-box');
  assert.equal(frame.getAttribute('tabindex'), '0');
  assert.equal(document.activeElement, frame);
  const move = (name, shiftKey = false) => root.send('keydown', key(frame, name, { shiftKey }));
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    move('ArrowRight');
    move('ArrowUp');
    assert.deepEqual(page.cropping, { left: 0.12, top: 0.08, right: 0.08, bottom: 0.12 });
    move('ArrowLeft', true);
    move('ArrowDown', true);
    assert.deepEqual(page.cropping, { left: 0.12, top: 0.08, right: 0.1, bottom: 0.1 });
    for (let i = 0; i < 15; i++) {
      move('ArrowRight');
      move('ArrowUp');
    }
    assert.deepEqual(page.cropping, { left: 0.22, top: 0, right: 0, bottom: 0.18 });
    for (let i = 0; i < 50; i++) {
      move('ArrowLeft', true);
      move('ArrowUp', true);
    }
    assert.deepEqual(page.cropping, { left: 0.22, top: 0, right: 0.68, bottom: 0.9 });
    assert.equal(root.querySelector('.crop-min-tag').hidden, false);
    assert.match(root.querySelector('.crop-min-tag').attrs.style, /--crop-top:0cqh/);
    mock.timers.tick(500);
    assert.equal(document.activeElement, root.querySelector('.crop-box'));
    const crop = { ...page.cropping };
    press('[data-crop="done"]');
    assert.deepEqual(page.look.crop, crop);
    assert.equal(document.activeElement.dataset.crop, 'start');
  } finally {
    mock.timers.reset();
  }
}));

// Track actual writes, including any repeat after a redraw of the same status.
async function spokenStatuses() {
  const { watchStatus } = await import('../ui/shared/announce.js');
  const watch = watchStatus();
  const spoken = [];
  Object.defineProperty(document.getElementById('announcer'), 'textContent', {
    set(text) { if (text) spoken.push(text); },
  });
  const draw = (html) => {
    const root = drawn(html);
    const labels = [...html.matchAll(/<span [^>]*role="status"[^>]*>([^<]*)<\/span\s*>/g)];
    root.querySelectorAll('span[role="status"]').forEach((el, i) => {
      el.textContent = labels[i][1];
    });
    watch(root);
    mock.timers.tick(100);
  };
  return { draw, spoken };
}

test('panel Pause and Resume keep focus and announce just the phase once', withDom(async () => {
  const { panel } = await import('../ui/panel/panel.js');
  const { focusMark, findAgain } = await import('../ui/shared/keep-focus.js');
  const recording = panel(tray({ phase: 'recording' }));
  const paused = panel(tray({ phase: 'paused' }));
  const pause = drawn(recording).querySelector('[data-command="pause"]');
  const resume = findAgain(drawn(paused), focusMark(pause));
  assert.equal(resume?.dataset.command, 'resume');
  assert.equal(findAgain(drawn(recording), focusMark(resume))?.dataset.command, 'pause');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { draw, spoken } = await spokenStatuses();
    draw(recording);
    draw(paused);
    draw(paused);
    draw(recording);
    draw(panel(tray({ phase: 'recording', elapsed: 20 })));
    assert.deepEqual(spoken, ['Paused', 'Recording']);
  } finally {
    mock.timers.reset();
  }
}));

test('the panel returns from a display pick, Switch window and Escape', withDom(async () => {
  const { panel } = await import('../ui/panel/panel.js');
  const { chooser } = await import('../ui/panel/sources.js');
  const s = tray();
  const { root, press, render } = await makePage(() => panel(s));
  try {
    chooser.toggle('display');
    render();
    press('[data-pick="screen"]');
    assert.equal(document.activeElement.dataset.chooser, 'display');
    s.phase = 'recording';
    s.sources.window = 'a';
    s.windows.list = [{ id: 'a' }, { id: 'b' }];
    for (const escape of [false, true]) {
      chooser.toggle('switch');
      render();
      const row = '[data-switch-window="b"]';
      if (escape) {
        root.querySelector(row).focus();
        document.send('keydown', key(document.activeElement, 'Escape'));
      } else press(row);
      assert.equal(document.activeElement.dataset.chooser, 'switch');
      assert.equal(chooser.isOpen(), false);
    }
  } finally {
    chooser.close();
  }
}));

test('a docked pick returns focus unless it moved while the chooser folded', withDom(async () => {
  const { chooser } = await import('../ui/panel/sources.js');
  const { root, render } = await dockPage(tray());
  globalThis.matchMedia = () => ({ matches: false });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    for (const [name, move] of [['display', false], ['camera', false], ['display', true]]) {
      chooser.toggle(name);
      render();
      const target = root.querySelector(name === 'display' ? '[data-pick]' : '[data-camera-off]');
      target.focus();
      root.send('click', { target, stopPropagation() {} });
      if (move) root.querySelector('[data-chooser="menu"]').focus();
      mock.timers.tick(550);
      mock.timers.tick(170);
      assert.equal(document.activeElement.dataset.chooser, move ? 'menu' : name);
      assert.equal(chooser.isOpen(), false);
    }
  } finally {
    chooser.close();
    delete globalThis.matchMedia;
    mock.timers.reset();
  }
}));

test('the Agent composer stays usable from Send through Stop to the announced plan', withDom(async () => {
  const { agentPanel, configOf } = await import('../ui/workspace/make-agent.js');
  const { focusMark, findAgain } = await import('../ui/shared/keep-focus.js');
  const record = { id: 'r', duration: 20 };
  const drawPanel = (p) => agentPanel(record, p, { length: 20, from: 20, playheadText: '0:00' });
  const { root, page, render } = await makePage(drawPanel, record);
  const sent = [];
  window.bloom.command = (name) => sent.push(name);
  const input = root.querySelector('[data-agent-input]');
  const send = root.querySelector('[data-agent-send]');
  input.value = 'Trim';
  input.focus();
  send.click = () => root.send('click', { target: send });
  document.send('keydown', key(input, 'Enter'));
  assert.deepEqual(sent, ['askAgent']);
  assert.equal(input.value, '');
  record.agent = { status: 'working', request: 'Trim' };
  render();
  const busy = findAgain(root, focusMark(input));
  assert.ok(busy.hasAttribute('readonly') && !busy.disabled);
  const stop = findAgain(root, focusMark(send));
  assert.ok(stop.hasAttribute('data-agent-close'));
  busy.value = 'Again';
  root.send('click', { target: send });
  assert.deepEqual(sent, ['askAgent']);
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { draw, spoken } = await spokenStatuses();
    draw(root.innerHTML);
    const plan = { ...configOf(record, page), notes: [], zooms: [], hides: [] };
    plan.cut.stretches = [{ from: 1, to: 3 }];
    record.agent = { status: 'ready', request: 'Trim', seconds: 2, plan };
    render();
    draw(root.innerHTML);
    draw(root.innerHTML);
    assert.deepEqual(spoken, ['1 of 1 change']);
    assert.equal(findAgain(root, focusMark(stop)), root.querySelector('[data-agent-send]'));
    assert.ok(!findAgain(root, focusMark(busy)).hasAttribute('readonly'));
  } finally {
    mock.timers.reset();
  }
}));

test('docked recording confirmations contain Tab across redraws and return on Keep or Escape', withDom(async () => {
  const { chooser } = await import('../ui/panel/sources.js');
  const { root, render } = await dockPage(tray({ phase: 'recording' }));
  globalThis.matchMedia = () => ({ matches: true });
  try {
    for (const name of ['discard', 'restart']) {
      const opener = () => root.querySelector(`[data-chooser="${name}"]`);
      opener().focus();
      root.send('click', { target: opener(), stopPropagation() {} });
      assert.equal(document.activeElement.dataset.confirm, 'keep');
      render();
      assert.equal(root.querySelector('[role="alertdialog"]').getAttribute('aria-modal'), 'true');
      assert.ok(root.querySelector('main').inert);
      assert.ok(root.querySelector('.rbar').inert);
      root.send('keydown', key(document.activeElement, 'Tab', { shiftKey: true }));
      assert.equal(document.activeElement.dataset.confirm, name);
      root.send('keydown', key(document.activeElement, 'Tab'));
      assert.equal(document.activeElement.dataset.confirm, 'keep');
      if (name === 'discard') root.send('click', { target: document.activeElement });
      else root.send('keydown', key(document.activeElement, 'Escape'));
      assert.equal(document.activeElement, opener());
      assert.ok(!root.querySelector('main').inert);
    }
    chooser.toggle('menu');
    render();
    assert.ok(!root.querySelector('main').inert);
  } finally {
    chooser.close();
    delete globalThis.matchMedia;
  }
}));

for (const kind of ['recording', 'collection']) {
  test('Enter saves a ' + kind + ' rename but leaves deletion on Cancel', withDom(async () => {
    const { confirmRecordingAction } = await import('../ui/workspace/dialogs.js');
    const { bindCollectionActions } = await import('../ui/workspace/collection-actions.js');
    const item = { id: 'r', title: 'Old', name: 'Old' };
    const sent = [];
    let collectionAction;
    window.bloom.command = (...args) => sent.push(args);
    window.bloom.onCollectionAction = (fn) => { collectionAction = fn; };
    bindCollectionActions(rootWith(), { state: () => ({ collections: [item] }) });
    document.querySelector = () => null;
    const open = (action) => {
      const modal = markupRoot();
      document.createElement = () => modal;
      modal.remove = modal.showModal = () => {};
      modal.close = (value) => {
        modal.returnValue = value;
        modal.send('close', {});
      };
      const query = modal.querySelector;
      modal.querySelector = (selector) => {
        const el = query(selector);
        if (el) {
          el.select = () => {};
          el.addEventListener = (type, fn) => { el[type] = fn; };
        }
        return el;
      };
      if (kind === 'recording') confirmRecordingAction(action, item);
      else collectionAction({ action, id: item.id });
      return modal;
    };
    // A form with one text field implicitly activates its first submit button.
    const submitter = (modal) => modal.querySelectorAll('button')
      .find((button) => button.attrs.type !== 'button').attrs.value;
    assert.equal(submitter(open('delete')), 'cancel');
    const rename = open('rename');
    assert.equal(submitter(rename), 'confirm');
    rename.querySelector('input').value = '  New  ';
    rename.close(submitter(rename));
    open('rename').querySelector('[value="cancel"]').click();
    assert.deepEqual(sent, [[kind === 'recording' ? 'renameRecording' : 'renameCollection',
      { id: 'r', text: 'New' }]]);
  }));
}

test(
  'camera size circles expose aria-pressed on the chosen size',
  withDom(async () => {
    const prevLocation = globalThis.location;
    globalThis.location = { hash: '#still' };
    try {
      const { mountCamera } = await import('../ui/camera/bubble.js');
      const root = markupRoot();
      const cam = mountCamera(root);
      cam.receive({ prefs: { camSize: 'm', camShape: 'circle', camMirror: false, camDevice: '' } });
      assert.deepEqual(
        root.querySelectorAll('[data-size]').map((b) => [b.dataset.size, b.getAttribute('aria-pressed')]),
        [
          ['s', 'false'],
          ['m', 'true'],
          ['l', 'false'],
        ],
      );
      cam.receive({ prefs: { camSize: 'l', camShape: 'circle', camMirror: false, camDevice: '' } });
      assert.deepEqual(
        root.querySelectorAll('[data-size]').map((b) => [b.dataset.size, b.getAttribute('aria-pressed')]),
        [
          ['s', 'false'],
          ['m', 'false'],
          ['l', 'true'],
        ],
      );
    } finally {
      globalThis.location = prevLocation;
    }
  }),
);

test(
  'forced colors suppress gliding highlights in motion()',
  withDom(async () => {
    const prevMatchMedia = globalThis.matchMedia;
    globalThis.matchMedia = (q) => ({ matches: q === '(forced-colors: active)' });
    try {
      const { motion } = await import('../ui/shared/motion.js');
      const root = markupRoot();
      const sidebar = element({ tag: 'nav', attrs: { class: 'sidebar' } });
      sidebar.classList.add = (name) => sidebar.classList.toggle(name, true);
      sidebar.prepend = (kid) => {
        kid.parent = sidebar;
        sidebar.children.unshift(kid);
      };
      const place = element({ tag: 'button', attrs: { class: 'place on' } });
      sidebar.append(place);
      root.append(sidebar);
      motion(root);
      assert.ok(!sidebar.className.includes('has-glide'), 'no .has-glide in forced colors');
      assert.equal(root.querySelectorAll('.glide').length, 0, 'no .glide element in forced colors');
    } finally {
      globalThis.matchMedia = prevMatchMedia;
    }
  }),
);

test('Make colour swatches render an inner sample chip inside each button', async () => {
  const { swatches } = await import('../ui/workspace/make-controls.js');
  const html = swatches('Highlight', 'highlight', { yellow: '#ffd400', blue: '#4d8dff' }, 'yellow');
  assert.match(html, /class="swatch on"[^>]*><span class="swatch-chip" aria-hidden="true"><\/span><\/button>/);
  assert.match(html, /class="swatch "[^>]*><span class="swatch-chip" aria-hidden="true"><\/span><\/button>/);
});

async function versionRow(update, phase = 'idle') {
  const { settings } = await import('../ui/settings/settings.js');
  const { DEFAULTS } = require('../main/prefs');
  const html = settings({ prefs: DEFAULTS, permissions: {}, phase, pending: [], practice: null,
    version: '3.1.0', update: { version: '3.1.1', ...update } });
  const tags = tagsOf(html);
  const button = element(tags.find((t) => ['check-update', 'install-update'].includes(t.attrs['data-ui'])));
  const hint = element({ ...tags.find((t) => t.attrs.id === 'hint-update'),
    text: /<small id="hint-update"[^>]*>([^<]*)/.exec(html)[1] });
  return { button, hint, root: rootWith(button, hint) };
}

test('Version keeps the keyboard through downloading, ready, waiting and recording', withDom(async () => {
  const { focusMark, findAgain } = await import('../ui/shared/keep-focus.js');
  const first = await versionRow({ state: 'downloading' });
  first.button.focus();
  const mark = focusMark(first.button);
  for (const [row, held] of [
    [first, true],
    [await versionRow({ state: 'ready' }), false],
    [await versionRow({ state: 'ready', waiting: true }), true],
    [await versionRow({ state: 'ready' }, 'recording'), true],
  ]) {
    assert.ok(findAgain(row.root, mark) === row.button);
    assert.equal(row.button.hasAttribute('disabled'), false);
    assert.equal(row.button.getAttribute('aria-disabled'), held ? 'true' : null);
    assert.equal(row.button.getAttribute('aria-describedby'), row.hint.id);
  }
}));

test('Version announces the wait once, by focus description or by status', withDom(async () => {
  const { watchStatus } = await import('../ui/shared/announce.js');
  const { focusMark, findAgain } = await import('../ui/shared/keep-focus.js');
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const polite = document.getElementById('announcer');
    for (const focused of [true, false]) {
      const say = watchStatus();
      const before = await versionRow({ state: 'ready' });
      const after = await versionRow({ state: 'ready', waiting: true });
      polite.textContent = '';
      say(before.root);
      const target = focused ? findAgain(after.root, focusMark(before.button)) : null;
      if (target) target.focus();
      else document.activeElement = document.body;
      say(after.root);
      mock.timers.tick(100);
      if (focused) {
        assert.equal(document.activeElement.getAttribute('aria-describedby'), after.hint.id);
        assert.match(after.hint.textContent, /restarts when current work finishes/);
        assert.equal(polite.textContent, '');
      } else assert.equal(polite.textContent, after.hint.textContent);
    }
  } finally {
    mock.timers.reset();
  }
}));

function cameraOptions(run) {
  return withDom(async () => {
    const { chooser } = await import('../ui/panel/sources.js');
    const s = tray({ camCorner: 'bottom-left' });
    s.sources.camera = true;
    chooser.toggle('camera');
    try {
      const { root, render } = await dockPage(s);
      const sent = [];
      window.bloom.ui = (...args) => sent.push(args);
      run({ root, render, s, sent });
    } finally {
      chooser.close();
    }
  });
}

test('Position names and describes the four corners and marks only the current preset',
  cameraOptions(({ root, render, s }) => {
    const group = root.querySelector('[role="group"][aria-label="Position"]');
    assert.ok(group);
    const buttons = group.querySelectorAll('button');
    const labels = ['Top left', 'Top right', 'Bottom left', 'Bottom right'];
    assert.deepEqual(buttons.map((b) => b.getAttribute('aria-label')), labels);
    assert.deepEqual(buttons.map((b) => b.getAttribute('title')), labels);
    assert.deepEqual(buttons.map((b) => b.getAttribute('aria-pressed')), ['false', 'false', 'true', 'false']);
    for (const b of buttons) assert.equal(b.getAttribute('aria-describedby'), 'cam-pos-keys');
    assert.ok(root.querySelector('[id="cam-pos-keys"]'));
    assert.match(root.innerHTML, /id="cam-pos-keys">Arrows move · Shift moves further<\/p>/);
    s.camCorner = null;
    render();
    assert.equal(root.querySelector('[data-cam-corner][aria-pressed="true"]'), null);
  }));

test('a corner click asks main to place the camera and keeps the list open',
  cameraOptions(({ root, sent }) => {
    const target = root.querySelector('[aria-label="Top right"]');
    assert.ok(target);
    root.send('click', { target });
    assert.deepEqual(sent, [['camera-place', { corner: 'top-right' }]]);
    assert.ok(root.contains(target));
  }));

test('arrows nudge the camera, Shift moves further and focus survives a new position',
  cameraOptions(({ root, render, s, sent }) => {
    const target = root.querySelector('[aria-label="Bottom left"]');
    assert.ok(target);
    target.focus();
    for (const [name, x, y] of [['Left', -1, 0], ['Right', 1, 0], ['Up', 0, -1], ['Down', 0, 1]]) {
      for (const step of [24, 96]) {
        const event = key(target, 'Arrow' + name, { shiftKey: step === 96 });
        root.send('keydown', event);
        assert.ok(event.prevented);
        assert.deepEqual(sent.shift(), ['camera-place', { dx: x * step, dy: y * step }]);
        assert.equal(document.activeElement, target);
      }
    }
    root.send('keydown', key(root.querySelector('[data-cam-set]'), 'ArrowRight'));
    assert.deepEqual(sent, []);
    s.camCorner = null;
    render();
    assert.equal(document.activeElement.dataset.camCorner, 'bottom-left');
  }));

function noteTest(name, run) {
  test('recorder note: ' + name, withDom(async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const cancel = globalThis.cancelAnimationFrame;
    document.querySelectorAll = () => [];
    globalThis.cancelAnimationFrame = () => {};
    try {
      const s = tray({ phase: 'recording', sessionId: 'first', elapsed: 5 });
      const { root, dock } = await dockPage(s);
      const commands = [];
      window.bloom.command = (name, args) => commands.push([name, args]);
      dock.message({ type: 'note', at: 5 });
      const field = root.querySelector('.rb-note input');
      const save = root.querySelector('.rb-note-save');
      const row = root.querySelector('.rb-note');
      const stop = root.querySelector('[data-command="stop"]');
      field.value = '  A thought  ';
      s.elapsed = 9;
      const tab = (target, relatedTarget, shiftKey = false) => {
        root.send('keydown', key(target, 'Tab', { shiftKey }));
        root.send('focusout', { target, relatedTarget });
      };
      const submit = () => root.send('submit', { target: row, preventDefault() {}, stopPropagation() {} });
      function accepted(text = 'A thought') {
        assert.equal(dock.options().said, '');
        assert.equal(commands.length, 1);
        const [[name, args]] = commands;
        assert.equal(name, 'mark');
        assert.ok(args.markId);
        assert.deepEqual(args, { sessionId: 'first', at: 5, text, markId: args.markId });
        s.lastMarkId = 'another';
        dock.stateChanged();
        assert.equal(dock.options().said, '');
        s.lastMarkId = args.markId;
        dock.stateChanged();
        assert.equal(dock.options().said, text ? 'Note at 0:05 saved' : 'Moment at 0:05 kept');
        mock.timers.tick(3300);
        dock.stateChanged();
        assert.equal(dock.options().said, '');
      }
      await run({ s, root, dock, field, save, stop, tab, submit, commands, accepted });
      assert.equal(root.querySelector('.rb-note'), null);
    } finally {
      globalThis.cancelAnimationFrame = cancel;
      mock.timers.reset();
    }
  }));
}

noteTest('Tab past Save', ({ tab, field, save, stop, commands, accepted }) => {
  tab(field, save);
  assert.deepEqual(commands, []);
  tab(save, stop);
  accepted();
});
noteTest('Shift+Tab', ({ tab, field, stop, accepted }) => {
  tab(field, stop, true);
  accepted();
});
noteTest('leaving an empty field', ({ tab, field, stop, commands }) => {
  field.value = ' ';
  tab(field, stop);
  assert.deepEqual(commands, []);
});
for (const target of ['field', 'Save'])
  noteTest('Escape from ' + target, ({ root, field, save, tab, commands }) => {
    if (target === 'Save') tab(field, save);
    root.send('keydown', key(target === 'Save' ? save : field, 'Escape'));
    assert.deepEqual(commands, []);
  });
noteTest('Save by keyboard sends once', ({ root, tab, field, save, submit, accepted }) => {
  tab(field, save);
  root.send('keydown', key(save, 'Enter'));
  const click = key(save, 'Enter');
  root.send('click', click);
  if (!click.prevented) submit();
  root.send('focusout', { target: save });
  accepted();
});
noteTest('Enter', ({ submit, accepted }) => {
  submit();
  accepted();
});
noteTest('Enter keeps a moment without words', ({ field, submit, accepted }) => {
  field.value = '';
  submit();
  accepted('');
});
noteTest('the bar sends the words before Stop', async ({ root, s, stop, commands, accepted }) => {
  const { bindActions } = await import('../ui/actions.js');
  bindActions(root, { state: () => s, page: { zooms: [], hides: [] }, onRecording: () => false });
  root.send('click', { target: stop });
  assert.deepEqual(commands.pop(), ['stop', {}]);
  accepted();
});
for (const phase of ['stopping', 'starting'])
  noteTest('the original recording while ' + phase, ({ s, dock, accepted }) => {
    s.phase = phase;
    if (phase === 'starting') s.sessionId = 'second';
    dock.stateChanged();
    accepted();
  });
noteTest('hiding the bar keeps typed words', ({ dock, commands }) => {
  dock.message({ type: 'hidden' });
  assert.deepEqual(commands.map(([name, args]) => [name, args.text]), [['mark', 'A thought']]);
});
for (const text of ['', 'A thought'])
  noteTest('Add a note again ' + (text ? 'with words' : 'while empty'), ({ dock, field, root, submit, commands }) => {
    field.value = text;
    dock.message({ type: 'note', at: 9 });
    const at = text ? 5 : 9;
    assert.equal(dock.options().note, at);
    assert.equal(root.querySelector('.rb-note input').value, text);
    submit();
    assert.equal(commands.length, 1);
    assert.equal(commands[0][1].at, at);
  });

// Deliver commands and states separately, as the two sides of the bridge do.
function discardTest(name, run, { waitingForId = false } = {}) {
  test('recorder discard: ' + name, withDom(async () => {
    const { createFixture, flush } = require('./helpers/fixture');
    const { createRecordingCache } = require('../engine/videodb/cache');
    const { counting, endCount } = await import('../ui/bar/countdown.js');
    const { chooser } = await import('../ui/panel/sources.js');
    const cache = createRecordingCache();
    const f = createFixture({ cache });
    const cancel = globalThis.cancelAnimationFrame;
    globalThis.cancelAnimationFrame = () => {};
    globalThis.matchMedia = () => ({ matches: true });
    document.querySelectorAll = () => [];
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      await f.command('signInWithBrowser');
      if (waitingForId) {
        f.recorder.start = async () => ({ recordingId: null });
        f.recorder.stop = async () => {};
      }
      await f.command('start');
      const s = tray({ ...f.engine.getState(), prefs: { startChime: false } });
      assert.equal(s.phase, 'recording');
      const { root, dock } = await dockPage(s);
      const states = [], commands = [];
      f.engine.onState((next) => states.push(next));
      window.bloom.command = (name, args) => commands.push([name, args]);
      const press = (action) => root.send('click', {
        target: element({ tag: 'button', attrs: { 'data-confirm': action } }),
      });
      async function deliver() {
        while (commands.length || states.length) {
          for (const [name, args] of commands.splice(0)) f.engine.command(name, args);
          await flush();
          for (const next of states.splice(0)) {
            Object.assign(s, next);
            dock.stateChanged();
          }
        }
        mock.timers.tick(0);
      }
      await run({ f, cache, s, dock, root, commands, press, deliver, counting });
    } finally {
      endCount();
      chooser.close();
      f.engine.dispose();
      mock.timers.reset();
      globalThis.cancelAnimationFrame = cancel;
      delete globalThis.matchMedia;
    }
  }));
}

for (const action of ['discard', 'restart']) {
  for (const writes of ['available', 'available on retry', 'unavailable']) {
    discardTest(action + ' with library writes ' + writes, async ({ f, cache, s, dock, press, deliver, counting, commands }) => {
      const save = cache.save.bind(cache);
      cache.save = (...args) => {
        if (writes === 'available') return save(...args);
        if (writes === 'available on retry') cache.save = save;
        throw new Error();
      };
      const gate = require('./helpers/fixture').deferred();
      f.recorder.stop = () => gate.promise;
      press(action);
      await deliver();
      assert.equal(s.phase, 'stopping');
      assert.equal(dock.options().said, '');
      assert.equal(counting(), 0);
      gate.resolve();
      await f.engine.whenIdle();
      await deliver();
      assert.equal(s.phase, 'idle');
      assert.ok(Number.isFinite(s.recordings[0].discardedAt));
      assert.equal(dock.options().said, action === 'discard' ? 'Recording discarded' : '');
      assert.equal(counting(), action === 'restart' ? 3 : 0);
      for (let i = 0; i < 3; i++) mock.timers.tick(800);
      mock.timers.tick(0);
      assert.deepEqual(commands.map(([name]) => name), action === 'restart' ? ['start'] : []);
      const discardedAt = s.recordings[0].discardedAt;
      await deliver();
      if (action === 'restart') {
        // Every fresh Start first saves its own place in the library.
        assert.equal(s.phase, writes === 'unavailable' ? 'idle' : 'recording');
        assert.equal(counting(), 0);
      }
      cache.save = save;
      assert.equal(f.engine.flush(), true);
      assert.ok(cache.load(f.scopeId).some((r) => r.discardedAt === discardedAt));
    });
  }

  discardTest(action + ' leaves a shortcut Stop in charge', async ({ f, s, press, deliver, dock, counting }) => {
    press(action);
    await f.command('stop');
    await deliver();
    assert.equal(s.phase, 'saving');
    assert.equal(s.recordings[0].discardedAt, undefined);
    assert.equal(dock.options().said, '');
    assert.equal(counting(), 0);
  });

  discardTest(action + ' keeps the attention message until manual Stop', async ({ f, s, press, deliver, dock, counting }) => {
    const stop = f.recorder.stop;
    f.recorder.stop = async () => { throw new Error(); };
    press(action);
    await deliver();
    assert.equal(s.phase, 'stopped');
    assert.ok(s.problem);
    assert.equal(dock.options().said, '');
    f.recorder.stop = stop;
    await f.command('stop');
    await deliver();
    assert.equal(dock.options().said, '');
    assert.equal(counting(), 0);
  });
}

discardTest('Start over belongs to the recording that asked for it', async ({ f, s, press, deliver, counting }) => {
  press('restart');
  await f.command('stop');
  await f.command('start');
  await deliver();
  assert.equal(s.phase, 'recording');
  assert.equal(s.recordings[0].discardedAt, undefined);
  await f.command('stop');
  await deliver();
  assert.equal(counting(), 0);
});

discardTest('Discard with an open note keeps the words and shows Recording discarded', async ({ s, root, dock, press, deliver }) => {
  dock.message({ type: 'note', at: 0 });
  root.querySelector('.rb-note input').value = 'Opening';
  press('discard');
  await deliver();
  assert.deepEqual(s.recordings[0].marks, [{ at: 0, text: 'Opening' }]);
  assert.equal(dock.options().said, 'Recording discarded');
});

discardTest('Start over respects a pause already in progress', async ({ f, s, press, deliver, counting }) => {
  const pause = require('./helpers/fixture').deferred();
  f.recorder.pause = () => pause.promise;
  f.engine.command('pause');
  press('restart');
  await deliver();
  pause.resolve();
  await f.engine.whenIdle();
  await deliver();
  assert.equal(s.phase, 'paused');
  assert.equal(s.recordings[0].discardedAt, undefined);
  await f.command('stop');
  await deliver();
  assert.equal(counting(), 0);
});

discardTest('Discard is shown while the saved recording awaits its ID', async ({ s, press, dock, deliver }) => {
  press('discard');
  await deliver();
  assert.equal(s.phase, 'saving');
  assert.equal(dock.options().said, 'Recording discarded');
}, { waitingForId: true });

test(
  'a fresh AI Assist setup ends an open goal edit before focus is restored',
  withDom(async () => {
    const { resetGoal, typedGoal } = await import('../ui/shared/typed-goal.js');
    const { bindActions } = await import('../ui/actions.js');
    const field = element({ tag: 'input', attrs: { 'data-practice-goal': '' } });
    const root = rootWith(field);
    field.remove = () => { field.parent = null; root.children = []; };
    const sent = [];
    window.bloom.command = (...args) => sent.push(args);
    const state = { practiceRevision: 1 };
    bindActions(root, { state: () => state, page: { zooms: [], hides: [], manual: [] } });
    field.focus();
    field.value = 'Draft';
    root.send('input', { target: field });
    resetGoal(root);
    state.practiceRevision++;
    assert.equal(field.value, '');
    assert.equal(typedGoal(root, ''), false);
    field.value = 'Late edit';
    root.send('input', { target: field });
    assert.deepEqual(sent, [['setPracticeGoal', { revision: 1, text: 'Draft' }]]);
  }),
);
