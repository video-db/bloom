// A stale Screen Recording entry can outlast the data folder. Only people who
// completed setup before should see the update notice.
const test = require('node:test');
const assert = require('node:assert/strict');
const { afterUpdate } = require('../main/after-update');
const { exportLog } = require('../main/diagnostic-logs');
const { createPrefs } = require('../main/prefs');

function run(prefs, { packaged = true, platform = 'darwin', screen = 'denied', log, execFileImpl } = {}) {
  let resets = 0;
  const updated = afterUpdate({
    version: '3.1.0',
    prefs,
    packaged,
    platform,
    screenStatus: () => screen,
    log,
    execFileImpl: (...args) => {
      resets++;
      execFileImpl?.(...args);
    },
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

const cleared = 'screen recording entry cleared';
const failed = 'screen recording entry could not be cleared';
for (const [name, code, expected] of [
  ['success', null, { level: 'info', msg: cleared }],
  ['exit code', 1, { level: 'warn', msg: failed, code: 1 }],
  ['system code', 'ENOENT', { level: 'warn', msg: failed, code: 'ENOENT' }],
  ['unexpected text in the code', 'private detail', { level: 'warn', msg: failed }],
]) {
  test(`Screen Recording clear logs only the result and exports it once: ${name}`, () => {
    const lines = [];
    let finish;
    const options = {
      log: (level, msg, data) => lines.push({ level, msg, ...data }),
      execFileImpl: (_file, _args, callback) => { finish = callback; },
    };
    const prefs = previousVersion(true);
    assert.deepEqual(run(prefs, options), { updated: true, resets: 1 });
    assert.deepEqual(lines, []);
    const error = code === null ? null : Object.assign(new Error('private message'), {
      code, cmd: 'private command', path: '/private/file', name: 'private name',
    });
    finish(error, 'private stdout', 'private stderr');
    assert.deepEqual(lines, [expected]);
    assert.deepEqual(JSON.parse(exportLog(JSON.stringify(lines[0]))), expected);
    assert.deepEqual(run(prefs, options), unchanged);
    assert.deepEqual(lines, [expected]);
  });
}

test('a failure to start the command logs only its system code', () => {
  const lines = [];
  const result = run(createPrefs(), {
    execFileImpl: () => {
      throw Object.assign(new Error('private message'), { code: 'EACCES' });
    },
    log: (level, msg, data) => lines.push({ level, msg, ...data }),
  });
  assert.deepEqual(result, { updated: false, resets: 1 });
  assert.deepEqual(lines, [{ level: 'warn', msg: failed, code: 'EACCES' }]);
});

test('a broken log cannot interrupt startup after a Screen Recording clear', () => {
  let calls = 0;
  const result = run(previousVersion(true), {
    execFileImpl: (_file, _args, callback) => callback(null),
    log: () => {
      calls++;
      throw new Error('log unavailable');
    },
  });
  assert.deepEqual(result, { updated: true, resets: 1 });
  assert.equal(calls, 1);
});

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
