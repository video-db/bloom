// A stale Screen Recording entry can outlast the data folder. Only people who
// completed setup before should see the update notice.
const test = require('node:test');
const assert = require('node:assert/strict');
const { afterUpdate } = require('../main/after-update');
const { createPrefs } = require('../main/prefs');

function run(prefs, { packaged = true, platform = 'darwin', screen = 'denied' } = {}) {
  let resets = 0;
  const updated = afterUpdate({
    version: '3.1.0',
    prefs,
    packaged,
    platform,
    screenStatus: () => screen,
    reset: () => resets++,
  });
  return { updated, resets };
}

function previousVersion(complete) {
  const prefs = createPrefs();
  prefs.set('lastVersion', '3.0.0');
  prefs.set('onboardingComplete', complete);
  return prefs;
}

const unchanged = { updated: false, resets: 0 };
for (const [name, makePrefs, updated] of [
  ['first setup without saved data', () => createPrefs(), false],
  ['update after unfinished setup', () => previousVersion(false), false],
  ['update after completed setup', () => previousVersion(true), true],
]) {
  test(`${name} clears a stale entry once`, () => {
    const prefs = makePrefs();
    assert.deepEqual(run(prefs), { updated, resets: 1 });
    assert.equal(prefs.all().lastVersion, '3.1.0');
    assert.deepEqual(run(prefs), unchanged);
  });

  test(`${name} keeps working Screen Recording`, () => {
    const prefs = makePrefs();
    assert.deepEqual(run(prefs, { screen: 'granted' }), unchanged);
    assert.equal(prefs.all().lastVersion, '3.1.0');
    assert.deepEqual(run(prefs), unchanged);
  });
}

test('completed setup counts as an update even if the old build saved no version', () => {
  const prefs = createPrefs();
  prefs.set('onboardingComplete', true);
  assert.deepEqual(run(prefs), { updated: true, resets: 1 });
});

test('a failed version write never causes repeated clears', () => {
  const prefs = { ...previousVersion(true), set: () => false };
  assert.deepEqual(run(prefs), unchanged);
  assert.deepEqual(run(prefs), unchanged);
});

test('running from source leaves the installed app’s permission alone', () => {
  assert.deepEqual(run(previousVersion(true), { packaged: false }), unchanged);
});

for (const platform of ['win32', 'linux']) {
  test(`${platform} notes the version without clearing permissions`, () => {
    const prefs = previousVersion(true);
    assert.deepEqual(run(prefs, { platform }), unchanged);
    assert.equal(prefs.all().lastVersion, '3.1.0');
  });
}

test('setup says why the permission is needed again, until it is on', async () => {
  const { permissions } = await import('../ui/onboarding/views.js');
  const flow = {
    screenAsked: false,
    screenReturned: false,
    micAsking: false,
    micDenied: false,
  };
  const state = (extra) => ({
    permissions: { screen: false, mic: true },
    recorder: { status: 'ready' },
    prefs: {},
    livePreviews: false,
    ...extra,
  });
  const notice = /Record.md has been updated\. Turn on Screen Recording again/;
  assert.match(permissions(state({ updated: true }), flow), notice);
  assert.doesNotMatch(permissions(state({ updated: false }), flow), notice);
  assert.doesNotMatch(
    permissions(
      state({ updated: true, permissions: { screen: true, mic: true } }),
      flow,
    ),
    notice,
    'gone once Screen Recording is on',
  );
});
