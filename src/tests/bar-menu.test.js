// The recorder bar's ⋮ menu, built from the state without a window.
const test = require('node:test');
const assert = require('node:assert/strict');
const { barMenu } = require('../main/bar-menu');
const { canStart } = require('../engine/videodb/model');

const done = [];
const act = new Proxy({}, { get: (_, name) => (...args) => done.push([name, ...args]) });
const labels = (menu) => menu.map((item) => item.label || '—');

test('before a recording: AI Assist mode, speaker notes, then the ways into the app', () => {
  const menu = barMenu({ phase: 'idle', practice: { on: false }, recordings: [] }, { canStart, act });
  assert.deepEqual(labels(menu), ['AI Assist mode', 'Speaker notes', '—', 'Open Record.md', 'Settings…', '—', 'Quit Record.md']);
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
  assert.deepEqual(labels(menu), ['Speaker notes', '—', 'Open Record.md', 'Settings…', '—', 'Quit Record.md']);
});
