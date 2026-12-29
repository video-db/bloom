const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFixture } = require('./helpers/fixture');
const { createPrefs } = require('../main/prefs');
const { createAppState } = require('../main/state');

const goal = 'Practise a short pitch';
const fresh = { on: false, goal: '' };
const key = { key: 'fixture' };
const other = 'b'.repeat(64);

function preferences(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-goal-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return path.join(folder, 'prefs.json');
}

function launch(t, file) {
  const prefs = createPrefs(file);
  const f = createFixture({ practiceOptions: { goals: prefs.goals } });
  t.after(() => f.engine.dispose());
  f.service.signInWithToken = async () => ({ scopeId: other });
  const app = createAppState({ engine: f.engine, prefs, theme: { follow() {} } });
  app.applyPrefs();
  const view = () => app.withPrefs(f.engine.getState());
  return { ...f, prefs, view };
}

async function prepare(f) {
  await f.command('signIn', key);
  await f.command('setPractice', { on: true });
  await f.command('setPracticeGoal', { text: goal });
  assert.deepEqual(f.view().practice, { on: true, goal });
}

for (const signOut of [true, false]) {
  test(`AI Assist starts fresh on ${signOut ? 'sign-out' : 'a direct switch'} and the next recording uses its default title`, async (t) => {
    const file = preferences(t);
    const f = launch(t, file);
    await prepare(f);
    if (signOut) {
      await f.command('signOut');
      assert.deepEqual(f.view().practice, fresh);
      assert.equal(f.prefs.all().practiceGoal, '');
    }
    const revision = f.view().practiceRevision;
    f.engine.command('signInWithBrowser');
    const late = { sources: {}, practiceGoal: goal };
    await f.command('configure', late);
    await f.command('configure', late);
    assert.deepEqual(f.view().practice, fresh);
    assert.equal(f.prefs.all().practiceGoal, '');
    assert.equal(JSON.parse(fs.readFileSync(file)).practiceGoal, '');
    assert.ok(f.view().practiceRevision > revision);
    await f.command('setPractice', { on: true });
    assert.equal(f.view().practice.goal, '');
    await f.command('setPractice', { on: false });
    await f.command('start');
    const start = f.calls.find(([name]) => name === 'start')[1];
    assert.match(start.title, /^Recording/);
    assert.ok(!start.live);
    assert.equal(f.view().recordings[0].requestedTitle, start.title);
    assert.equal(f.view().recordings[0].practice, undefined);
  });
}

test('switching back by key starts with the switch off and an empty goal', async (t) => {
  const f = launch(t, preferences(t));
  await prepare(f);
  await f.command('signInWithBrowser');
  assert.deepEqual(f.view().practice, fresh);
  await f.command('setPracticeGoal', { text: 'Talk' });
  await f.command('signIn', key);
  assert.deepEqual(f.view().practice, fresh);
});

test('a saved sign-in restores the goal at launch with AI Assist off', async (t) => {
  const file = preferences(t);
  const first = launch(t, file);
  await prepare(first);
  first.prefs.set('appearance', 'dark');
  first.engine.dispose();
  const f = launch(t, file);
  f.service.cachedIdentity = () => ({ scopeId: f.scopeId });
  f.service.restore = async () => ({ scopeId: f.scopeId });
  await f.command('checkConnection');
  assert.equal(f.view().account.status, 'signed-in');
  assert.deepEqual(f.view().practice, { on: false, goal });
  assert.equal(f.view().prefs.practiceGoal, undefined);
});

test('renewing an expired sign-in keeps the goal with AI Assist off', async (t) => {
  const file = preferences(t);
  const first = launch(t, file);
  await prepare(first);
  assert.ok(!JSON.stringify(first.view()).includes(first.scopeId));
  assert.ok(!JSON.stringify(first.prefs.all()).includes(first.scopeId));
  first.engine.dispose();
  const f = launch(t, file);
  assert.ok(!JSON.stringify(f.view()).includes(goal));
  f.service.cachedIdentity = () => ({ scopeId: f.scopeId });
  f.service.restore = async () => { throw Object.assign(new Error(), { code: 'authentication' }); };
  await f.command('checkConnection');
  assert.equal(f.view().account.status, 'invalid');
  await f.command('signIn', key);
  assert.deepEqual(f.view().practice, { on: false, goal });
  await f.command('setPracticeGoal', { text: '' });
  await f.command('setPractice', { on: true });
  assert.equal(f.view().practice.goal, '');
});

test('a fresh sign-in after a failed preference write still starts with an empty goal', async (t) => {
  const file = preferences(t);
  const f = launch(t, file);
  await prepare(f);
  const rename = fs.renameSync;
  const fail = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === file) throw new Error('write failed');
    return rename(from, to);
  });
  await f.command('signOut');
  fail.mock.restore();
  assert.equal(JSON.parse(fs.readFileSync(file)).practiceGoal, goal);
  assert.deepEqual(f.view().practice, fresh);
  assert.ok(!JSON.stringify(f.view()).includes(goal));
  f.engine.dispose();
  const next = launch(t, file);
  await next.command('signInWithBrowser');
  assert.deepEqual(next.view().practice, fresh);
  assert.equal(JSON.parse(fs.readFileSync(file)).practiceGoal, '');
});

test('an older preference without a scope is cleared at launch', async (t) => {
  const file = preferences(t);
  fs.writeFileSync(file, JSON.stringify({ practiceGoal: goal }));
  const f = launch(t, file);
  assert.equal(JSON.parse(fs.readFileSync(file)).practiceGoal, '');
  await f.command('signIn', key);
  assert.deepEqual(f.view().practice, fresh);
});

for (const status of ['checking', 'offline']) {
  test(`AI Assist stays editable with the library open while ${status}`, async (t) => {
    const f = launch(t, preferences(t));
    f.service.cachedIdentity = () => ({ scopeId: f.scopeId });
    f.service.restore = async () => { throw Object.assign(new Error(), { code: 'network' }); };
    f.engine.command('checkConnection');
    if (status === 'offline') await f.engine.whenIdle();
    assert.equal(f.view().account.status, status);
    f.engine.command('setPractice', { on: true });
    f.engine.command('setPracticeGoal', { text: goal });
    await f.engine.whenIdle();
    assert.deepEqual(f.view().practice, { on: true, goal });
    assert.equal(f.prefs.all().practiceGoal, goal);
    await f.command('signIn', key);
    assert.deepEqual(f.view().practice, { on: true, goal });
  });
}
