// Settings: the rows the approved designs add, and what Settings never says.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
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
  assert.equal(keys.tray, MAC ? '⌥⇧⌘R' : 'Ctrl+Alt+Shift+R');
  const html = settings(state());
  assert.match(html, /You can turn it off for one recording in the panel\./);
  assert.ok(html.includes(`Start or stop <kbd>${keys.record}</kbd> · Add a note <kbd>${keys.mark}</kbd> · Open the`));
  assert.doesNotMatch(html, /Open the tray/);
});

test('Settings names the panel’s shortcut as each system has it; Linux, which sets none, says to add one', () => {
  const line = (platform) => /Start or stop [\s\S]*?<\/small>/.exec(settingsOn(platform))[0];
  assert.match(line('MacIntel'), /· Open the menu-bar panel <kbd>⌥⇧⌘R<\/kbd>/);
  assert.match(line('Win32'), /· Open the panel <kbd>Ctrl\+Alt\+Shift\+R<\/kbd>/);
  const linux = line('Linux x86_64');
  assert.match(linux, /· Open the panel \(add a keyboard shortcut that runs record-md --toggle-panel\)/);
  assert.doesNotMatch(linux, /Alt\+Shift\+R/, 'GNOME records the screen with that key');
});

// Settings as drawn on a platform: navigator.platform is read once, as the module loads.
function settingsOn(platform, extra = {}) {
  const page = require('node:url').pathToFileURL(path.join(__dirname, '..', 'ui', 'settings', 'settings.js')).href;
  const s = { ...state(), version: '3.1.0', ...extra };
  return execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `Object.defineProperty(globalThis, 'navigator', { value: { platform: ${JSON.stringify(platform)} }, configurable: true });
      const { settings } = await import(${JSON.stringify(page)});
      process.stdout.write(settings(${JSON.stringify(s)}));`,
    ],
    { encoding: 'utf8' },
  );
}

test('Settings says where things are kept only in the sign-out line: this Mac, or this computer', () => {
  for (const [platform, place] of [['MacIntel', 'this Mac'], ['Win32', 'this computer'], ['Linux x86_64', 'this computer']]) {
    const html = settingsOn(platform);
    const line = `Connected to VideoDB. After you sign out, this account’s notes and versions stay on ${place}.`;
    assert.ok(html.includes(line), platform);
    assert.doesNotMatch(html.replace(line, ''), /on this (Mac|computer)|saved on|kept on/i, platform);
    assert.match(html, /Changes are saved as you make them\./);
  }
  // While a recording is made, the line says why Sign out waits instead.
  const busy = settingsOn('MacIntel', { phase: 'recording' });
  assert.match(busy, /Connected\. Sign out is available once the recording has stopped\./);
  assert.doesNotMatch(busy, /stay on this Mac/);
});

test('Settings has Share usage data only in a build that can send it', async () => {
  const { settings } = await import('../ui/settings/settings.js');
  assert.doesNotMatch(settings(state()), /Share usage data/);
  const html = settings({ ...state(), usageData: true });
  assert.match(html, /<b>Share usage data<\/b><small id="hint-shareUsage">Which features are used, never what you record\.<\/small>/);
  assert.match(html, /class="tgl"\s+role="switch"\s+aria-checked="true"\s+data-pref="shareUsage"\s+data-value="false"/);
  const prefs = createPrefs(null);
  assert.equal(prefs.all().shareUsage, true, 'on unless turned off');
  assert.equal(prefs.set('usageGeneration', 'not-an-id'), false);
  assert.equal(prefs.set('usageGeneration', require('node:crypto').randomUUID()), true);
});

test('Restart to update chosen while work is under way: the button is off and the hint says Record.md restarts once it ends', async () => {
  const { settings } = await import('../ui/settings/settings.js');
  const page = (update, extra = {}) => settings({ ...state(), version: '3.1.0', update, ...extra });
  const button = (html) => /<button[^>]*data-ui="install-update"[^>]*>/.exec(html)?.[0];
  const hint = (html) => /<b>Version<\/b><small([^>]*)>([^<]*)<\/small>/.exec(html);
  const ready = page({ state: 'ready', version: '3.1.1' });
  assert.equal(hint(ready)[2], 'Record.md 3.1.1 is ready');
  assert.doesNotMatch(button(ready), /disabled/, 'pressable before it is asked');
  const waiting = page({ state: 'ready', version: '3.1.1', waiting: true });
  assert.equal(hint(waiting)[2], 'Record.md 3.1.1 is ready · restarts when current work finishes');
  assert.match(hint(waiting)[1], /role="status"/, 'said once, politely, when it changes');
  // Off as Checking… is: still reached by the keyboard, so focus stays on it.
  assert.match(button(waiting), /aria-disabled="true"/);
  assert.doesNotMatch(button(waiting), /\sdisabled/);
  assert.match(waiting, /data-ui="install-update" aria-disabled="true">Restart to update<\/button>/);
  // A recording since: the updater stops waiting; until it says so, the recording's hint wins.
  const recording = page({ state: 'ready', version: '3.1.1', waiting: true }, { phase: 'recording' });
  assert.equal(hint(recording)[2], 'Record.md 3.1.1 is ready · after this recording');
  assert.match(button(recording), /aria-disabled="true"/);
  assert.doesNotMatch(button(recording), /\sdisabled/);
  // The wait ends without a restart (the flag goes), or the update is found broken (failed).
  assert.equal(hint(page({ state: 'ready', version: '3.1.1' }))[2], 'Record.md 3.1.1 is ready');
  const failed = page({ state: 'failed' });
  assert.equal(hint(failed)[2], 'Record.md 3.1.0 · Couldn’t check');
  assert.doesNotMatch(failed, /restarts when/);
  assert.equal(button(failed), undefined);
});
