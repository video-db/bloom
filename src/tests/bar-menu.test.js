// The recorder bar's ⋮ menu, built from the state without a window.
const test = require('node:test');
const assert = require('node:assert/strict');
const { barMenu, menuAt } = require('../main/bar-menu');
const { canStart } = require('../engine/videodb/model');

const done = [];
const act = new Proxy({}, { get: (_, name) => (...args) => done.push([name, ...args]) });
const labels = (menu) => menu.map((item) => item.label || '—');

test('before a recording: AI Assist mode, speaker notes, then the ways into the app', () => {
  const menu = barMenu({ phase: 'idle', practice: { on: false }, recordings: [] }, { canStart, act });
  assert.deepEqual(labels(menu), ['AI Assist mode', 'Speaker notes', '—', 'Open Home', 'Settings…', '—', 'Quit Record.md']);
  assert.equal(menu[0].enabled, true);
  menu[0].click();
  assert.deepEqual(done.pop(), ['assist', true]);
});

test('while recording: Add a note first; AI Assist mode is for the next recording', () => {
  const menu = barMenu({ phase: 'recording', practice: { on: true }, recordings: [] }, { canStart, act });
  assert.deepEqual(labels(menu).slice(0, 2), ['Add a note…', 'AI Assist mode']);
  assert.equal(menu[1].checked, true);
  assert.equal(menu[1].enabled, false);
  menu[0].click();
  assert.deepEqual(done.pop(), ['note']);
});

test('without AI Assist mode in the engine the menu is the ways into the app only', () => {
  const menu = barMenu({ phase: 'idle', recordings: [] }, { canStart, act });
  assert.deepEqual(labels(menu), ['Speaker notes', '—', 'Open Home', 'Settings…', '—', 'Quit Record.md']);
});

test('the menu opens clear of the bar: above it, or below when the bar is at the top or docked', () => {
  const menu = barMenu({ phase: 'idle', practice: { on: false }, recordings: [] }, { canStart, act });
  const at = { x: 334.4, top: 413, bottom: 467 };
  // On a Mac the last item is put just over the bar.
  assert.deepEqual(menuAt(menu, at, 'darwin'), { x: 334, y: 380, positioningItem: 6 });
  // Elsewhere the menu's top is, by its estimated height, the same distance above.
  const other = menuAt(menu, at, 'win32');
  assert.equal(other.x, 334);
  assert.ok(other.y < at.top - 100 && other.positioningItem === undefined);
  assert.deepEqual(menuAt(menu, { ...at, below: true }, 'darwin'), { x: 334, y: 473 });
  // Without a place it opens at the pointer.
  assert.deepEqual(menuAt(menu, {}, 'darwin'), {});
});
