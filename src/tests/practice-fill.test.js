// Filling the lines a practice take's live transcript missed: placed by the live lines found in
// the recording's transcript, never twice, and left out when the two clocks cannot be matched.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { addLines, linesFromWords } = require('../engine/videodb/practice-fill');
const coach = require('../engine/videodb/practice-coach');

// Words of a sentence, one every 0.4 s from a time on the recording's clock.
const words = (text, from) =>
  text.split(' ').map((word, i) => ({ word, start: from + i * 0.4, end: from + i * 0.4 + 0.3 }));

const before = { text: 'welcome everyone to the launch of our new plan', start: 2, end: 6, final: true };
const after = { text: 'and that is how the pricing works for teams', start: 40, end: 44, final: true };

test('the words of a gap are placed by the live lines around it, even when the recording\'s clock runs apart', () => {
  // The recording starts 1.5 s after the take's clock.
  const shift = -1.5;
  const said = [
    ...words(before.text, before.start + shift),
    ...words('this part was lost when the network went away.', 15 + shift),
    ...words(after.text, after.start + shift),
  ];
  const segments = [{ ...before }, { ...after }];
  const gap = { from: 7, to: 40 };
  const lines = linesFromWords(segments, said, [gap]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, 'this part was lost when the network went away.');
  assert.ok(Math.abs(lines[0].start - 15) < 0.01, 'on the take\'s clock');
  assert.equal(addLines(segments, lines, [gap]), 1);
  assert.deepEqual(segments.map((s) => s.start), [2, 15, 40], 'in time order');
  assert.equal(addLines(segments, lines, [gap]), 0, 'never twice');
});

test('a pause inside the gap stops the clocks agreeing: nothing is guessed', () => {
  const said = [
    ...words(before.text, before.start),
    ...words('this part was lost.', 15),
    ...words(after.text, after.start - 12), // twelve seconds paused in the gap
  ];
  assert.deepEqual(linesFromWords([{ ...before }, { ...after }], said, [{ from: 7, to: 40 }]), []);
});

test('with no live line to match, the two clocks are taken as one only when the take was never paused', () => {
  const said = words('nothing came live in this take at all.', 3);
  const gap = { from: 0, to: 30 };
  assert.equal(linesFromWords([], said, [gap]).length, 1);
  assert.deepEqual(linesFromWords([], said, [gap], { paused: true }), []);
});

test('lines outside every gap, or the same as a line there, are not added', () => {
  const segments = [{ ...before }];
  const gap = { from: 7, to: 20 };
  assert.equal(addLines(segments, [{ text: 'later on', start: 30, end: 32 }], [gap]), 0);
  assert.equal(addLines(segments, [{ text: before.text, start: 2.4, end: 6.1 }], [gap]), 0);
  assert.equal(addLines(segments, [{ text: 'said in the gap', start: 9, end: 11 }], [gap]), 1);
});

test('the coach takes no missed stretch for a pause, and while lines are missing gives only length tips', () => {
  const segs = [
    { text: 'one two three four', start: 0, end: 4, final: true },
    { text: 'five six seven eight', start: 30, end: 34, final: true },
  ];
  assert.equal(coach.readings(segs, { elapsed: 40 }).longestPause, 26);
  assert.equal(coach.readings(segs, { elapsed: 40, gaps: [{ from: 5, to: 30 }] }).longestPause, 0);
  assert.equal(coach.readings(segs, { elapsed: 40, gaps: [{ from: 5, to: null }] }).longestPause, 0);
  assert.doesNotMatch(coach.reviewPrompt({ segments: segs, length: 40, gaps: [{ from: 5, to: 30 }] }), /Longest pause: 26/);
  const rules = coach.createRuleCoach({ goal: 'A 30-second intro' });
  const silent = [{ text: 'hello there everyone', start: 0, end: 2, final: true }];
  assert.equal(rules.evaluate(silent, { elapsed: 12, lengthOnly: true }), null, 'no pause tip');
  assert.equal(rules.evaluate(silent, { elapsed: 31, lengthOnly: true })?.kind, 'length', 'the clock still says when to wrap up');
  assert.equal(coach.createRuleCoach({ goal: 'Talk' }).evaluate(silent, { elapsed: 12 })?.kind, 'pause', 'without a gap, as before');
});
