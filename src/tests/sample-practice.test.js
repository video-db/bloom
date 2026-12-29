// Practice mode on the sample engine: the goal between recordings, the coach while one runs,
// and feedback on the take afterwards. The clock is the test's, so a minute takes no time.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSampleEngine } = require('../engine/sample');
const { createPrefs } = require('../main/prefs');

const GOAL =
  'A 60-second launch intro for YouTube. Hook in the first 10 seconds, no filler words, end with “link below”.';

function engineOnTestClock(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const e = createSampleEngine();
  t.after(() => e.dispose());
  // Steps one second at a time, as the sample's capture clock ticks.
  const seconds = (n) => {
    for (let i = 0; i < n; i++) t.mock.timers.tick(1000);
  };
  return { e, seconds, ms: (n) => t.mock.timers.tick(n) };
}

test('practice mode is off by default and its goal is set between recordings only', (t) => {
  const { e, seconds } = engineOnTestClock(t);
  assert.deepEqual(e.getState().practice, { on: false, goal: '' });
  assert.equal(e.getState().coach, null);
  assert.equal(e.command('setPractice', { on: 'yes' }), false);
  assert.equal(e.command('setPracticeGoal', { text: 'x'.repeat(501) }), false);
  assert.equal(e.command('muteCoach', {}), false);
  assert.equal(e.command('recordAnotherTake', {}), false);
  e.command('configure', { sources: { mic: true }, practiceGoal: 'Saved goal' });
  assert.equal(e.getState().practice.goal, '');
  e.command('setPractice', { on: true });
  e.command('setPracticeGoal', { text: GOAL });
  e.command('configure', { sources: { mic: true }, practiceGoal: 'Older goal' });
  assert.equal(e.getState().practice.goal, GOAL);
  e.command('start');
  seconds(2);
  e.command('setPracticeGoal', { text: 'Changed mid-recording' });
  e.command('setPractice', { on: false });
  assert.deepEqual(e.getState().practice, { on: true, goal: GOAL });
});

test('a practice recording is coached: readings, checks met, a tip every 20 s, mute and show again', (t) => {
  const { e, seconds, ms } = engineOnTestClock(t);
  e.command('setPractice', { on: true });
  e.command('setPracticeGoal', { text: GOAL });
  e.command('start');
  ms(1200); // starting
  seconds(1);
  assert.equal(e.getState().coach.status, 'connecting');
  assert.ok(e.getState().coach.message);
  seconds(10);
  const coach = e.getState().coach;
  assert.equal(coach.status, 'live');
  assert.equal(coach.readings.target, 60);
  assert.deepEqual(coach.readings.range, [140, 160]);
  assert.deepEqual(
    coach.checks.map((c) => [c.label, c.status]),
    [
      ['Hook in the first 10 seconds', 'met'],
      ['No filler words', 'pending'],
      ['End with “link below”', 'pending'],
      ['Under 1:00', 'pending'],
    ],
  );
  seconds(10); // 0:20
  let c = e.getState().coach;
  assert.equal(c.tip.text, 'Slow down a little');
  assert.match(c.tip.reason, /\d+ words a minute/);
  assert.equal(c.fresh, true);
  assert.equal(c.readings.fillers.total, 1);
  e.command('seenCoach');
  assert.equal(e.getState().coach.fresh, false);
  e.command('muteCoach', { value: true });
  assert.equal(e.getState().coach.tip, null);
  seconds(20); // 0:40: no tip while muted
  assert.equal(e.getState().coach.tips.length, 1);
  e.command('showLastTip');
  c = e.getState().coach;
  assert.equal(c.muted, false);
  assert.equal(c.tip.id, c.tips[0].id);
  ms(7100);
  assert.equal(e.getState().coach.tip, null, 'a tip goes by itself');
});

test('a practice take carries its goal, then feedback; another take keeps the goal', (t) => {
  const { e, seconds, ms } = engineOnTestClock(t);
  e.command('setPractice', { on: true });
  e.command('setPracticeGoal', { text: GOAL });
  e.command('start');
  ms(1200);
  seconds(72);
  e.command('stop');
  assert.equal(e.getState().coach, null);
  ms(1900);
  const id = e.getState().result.id;
  let r = e.getState().recordings.find((x) => x.id === id);
  assert.equal(r.title, 'A 60-second launch intro for YouTube');
  assert.deepEqual(r.practice, { goal: GOAL });
  assert.equal(r.feedback.status, 'pending');
  ms(2000);
  r = e.getState().recordings.find((x) => x.id === id);
  const f = r.feedback;
  assert.equal(f.status, 'ready');
  assert.equal(f.total, 4);
  assert.equal(f.met, f.checks.filter((c) => c.status === 'met').length);
  assert.ok(f.checks.every((c) => c.detail && ['met', 'missed'].includes(c.status)));
  assert.match(f.checks.find((c) => /Length/.test(c.detail)).detail, /12 s over/);
  assert.deepEqual(f.pace.range, [140, 160]);
  assert.ok(f.pace.series.length > 10);
  assert.deepEqual(f.length, { seconds: 72, target: 60 });
  assert.equal(f.tips.length, 3);
  // Another take: practice on, the same goal, recording again.
  e.command('setPractice', { on: false });
  e.command('setPracticeGoal', { text: 'Something else' });
  e.command('simulate', { kind: 'feedback-failed' });
  e.command('recordAnotherTake', { id });
  assert.deepEqual(e.getState().practice, { on: true, goal: GOAL });
  assert.equal(e.getState().phase, 'starting');
  seconds(5);
  e.command('stop');
  ms(6000);
  assert.equal(e.getState().recordings[0].feedback.status, 'failed');
});

test('without practice mode a recording is as before', (t) => {
  const { e, seconds, ms } = engineOnTestClock(t);
  e.command('start');
  seconds(30);
  assert.equal(e.getState().coach, null);
  e.command('stop');
  ms(6000);
  const r = e.getState().recordings[0];
  assert.equal(r.practice, undefined);
  assert.equal(r.feedback, undefined);
  assert.match(r.title, /^Recording · /);
});

test('practice preferences: where tips show, and the goal for the next take', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-practice-prefs-'));
  try {
    const file = path.join(dir, 'prefs.json');
    const p = createPrefs(file);
    assert.equal(p.all().practiceTips, 'control');
    assert.equal(p.all().practiceGoal, '');
    assert.equal(p.set('practiceTips', 'floating'), false);
    assert(p.set('practiceTips', 'panel'));
    assert.equal(p.set('practiceGoal', 'x'.repeat(501)), false);
    p.goals.open('sample');
    assert(p.set('practiceGoal', GOAL));
    assert.equal(createPrefs(file).all().practiceTips, 'panel');
    assert.equal(createPrefs(file).goals.open('sample'), GOAL);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sample AI Assist remembers a goal on restart and starts fresh after sign-out', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { goals } = createPrefs();
  const first = createSampleEngine({ goals });
  first.command('simulate', { kind: 'offline' });
  assert.equal(first.getState().online, false);
  first.command('setPractice', { on: true });
  first.command('setPracticeGoal', { text: GOAL });
  assert.deepEqual(first.getState().practice, { on: true, goal: GOAL });
  first.dispose();
  const e = createSampleEngine({ goals });
  t.after(() => e.dispose());
  assert.deepEqual(e.getState().practice, { on: false, goal: GOAL });
  e.command('setPractice', { on: true });
  e.command('signOut');
  e.command('configure', { sources: {}, practiceGoal: GOAL });
  e.command('signInWithBrowser');
  assert.equal(e.getState().account.status, 'checking');
  e.command('setPractice', { on: true });
  e.command('setPracticeGoal', { text: GOAL });
  assert.deepEqual(e.getState().practice, { on: false, goal: '' });
  t.mock.timers.tick(1500);
  assert.deepEqual(e.getState().practice, { on: false, goal: '' });
  assert.equal(goals.open('sample'), '');
});
