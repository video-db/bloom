// Settings: the rows the approved designs add, and what Settings never says.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPrefs, DEFAULTS } = require('../main/prefs');

const state = (prefs = {}) => ({
  prefs: { ...DEFAULTS, ...prefs },
  permissions: { screen: true, mic: true },
  phase: 'idle',
  pending: [],
  practice: null,
  version: '',
});

test('what happens after Stop is a choice of three, the card until changed', async () => {
  const prefs = createPrefs(null);
  assert.equal(prefs.all().whenFinished, 'card');
  assert.equal(prefs.set('whenFinished', 'copy'), true);
  assert.equal(prefs.set('whenFinished', 'open'), true);
  assert.equal(prefs.set('whenFinished', 'browser'), false);
  assert.equal(prefs.all().whenFinished, 'open');
  const { settings } = await import('../ui/settings/settings.js');
  const html = settings(state());
  assert.match(html, /When a recording finishes/);
  assert.match(html, /What happens after Stop\./);
  const group = html.slice(html.indexOf('aria-label="When a recording finishes"'));
  for (const label of ['Show the card', 'Copy the link when ready', 'Open the recording'])
    assert.match(group, new RegExp(label));
  // Show the card is the one chosen; it sits just before Shortcuts.
  assert.match(
    group,
    /class="on"\s+aria-pressed="true"\s+data-pref="whenFinished"\s+data-value="card"/,
  );
  assert.ok(html.indexOf('When a recording finishes') < html.indexOf('<b>Shortcuts</b>'));
});

test('Settings lists the three global shortcuts, the tray panel’s with them', async () => {
  const { settings } = await import('../ui/settings/settings.js');
  const { keys, MAC } = await import('../ui/shared/dom.js');
  assert.equal(keys.tray, MAC ? '⇧⌘Space' : 'Ctrl+Shift+Space');
  const html = settings(state());
  assert.ok(
    html.includes(
      `Start or stop <kbd>${keys.record}</kbd> · Add a note <kbd>${keys.mark}</kbd> · Open the tray <kbd>${keys.tray}</kbd>`,
    ),
  );
});

test('Settings never says where things are kept', async () => {
  const { settings } = await import('../ui/settings/settings.js');
  const html = settings(state());
  assert.doesNotMatch(html, /on this (Mac|computer)|saved on|kept on/i);
  assert.match(html, /Changes are saved as you make them\./);
});
