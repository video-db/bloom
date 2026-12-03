// Turn into: Markdown written by VideoDB from what was said, kept on the recording.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createFixture, flush } = require('./helpers/fixture');
const { createRecordingCache } = require('../engine/videodb/cache');
const { prompt, finished, KINDS } = require('../engine/videodb/turn-into');

async function readyRecording(t) {
  const f = createFixture();
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('start');
  await f.command('stop');
  f.recorder.finish();
  await flush();
  await f.engine.whenIdle();
  await flush();
  return { f, record: f.engine.getState().recordings[0] };
}

test('a bug report is written from the transcript and summary, and kept', async (t) => {
  const { f, record } = await readyRecording(t);
  assert.ok(record.transcript);
  await f.command('turnInto', { id: record.id, kind: 'bug' });
  const turn = f.engine.getState().recordings[0].turns.bug;
  assert.equal(turn.status, 'ready');
  assert.match(turn.markdown, new RegExp(`^# ${record.title}\\n\\n\\[Recording\\]\\(https://player\\.example/video\\) · 0:10\\n\\n`));
  assert.match(turn.markdown, /## Steps to reproduce\n\n1\. \[0:00\] Record the first thought\./);
  // Written once: opening it again asks VideoDB nothing more.
  const asked = f.calls.filter(([name]) => name === 'generateText').length;
  assert.equal(asked, 1);
  // Make another writes it again.
  f.service.turnReply = { markdown: 'A second take on it.' };
  await f.command('turnInto', { id: record.id, kind: 'bug' });
  assert.match(f.engine.getState().recordings[0].turns.bug.markdown, /A second take on it\.\n$/);
});

test('a failure is one short line, and the kinds and arguments are checked', async (t) => {
  const { f, record } = await readyRecording(t);
  f.service.turnReply = new Error('model down');
  await f.command('turnInto', { id: record.id, kind: 'guide' });
  assert.deepEqual(f.engine.getState().recordings[0].turns.guide, {
    status: 'error',
    message: 'VideoDB couldn’t write this.',
  });
  f.service.turnReply = { markdown: '   ' };
  await f.command('turnInto', { id: record.id, kind: 'pr' });
  assert.equal(f.engine.getState().recordings[0].turns.pr.status, 'error');
  assert.equal(f.engine.command('turnInto', { id: record.id, kind: 'poem' }), false);
  assert.equal(f.engine.command('turnInto', { id: record.id }), false);
});

test('a recording without a transcript is not written up', async (t) => {
  const f = createFixture();
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  await f.command('configure', { sources: {}, autoTranscribe: false });
  await f.command('start');
  await f.command('stop');
  f.recorder.finish();
  await flush();
  await f.engine.whenIdle();
  const record = f.engine.getState().recordings[0];
  await f.command('turnInto', { id: record.id, kind: 'message' });
  assert.equal(f.engine.getState().recordings[0].turns, undefined);
});

test('the request says what each kind is and uses only what was said; pictures are never promised', () => {
  const text = prompt('agent', {
    title: 'Fix the coupon',
    duration: 102,
    summary: { text: 'It clears.', keyPoints: [{ text: 'Clears at 0:31', at: 31 }], actionItems: [] },
    lines: '[0:31] Applying SAVE10 clears the field.',
  });
  assert.match(text, /prompt for an AI coding agent/);
  assert.match(text, /use only what the transcript and summary say/);
  assert.match(text, /Key point \[0:31\]: Clears at 0:31/);
  assert.match(text, /\{"markdown": "the text"\}/);
  assert.match(text, /\[0:31\] Applying SAVE10/);
  for (const kind of KINDS)
    assert.doesNotMatch(prompt(kind, { title: 't', lines: '' }), /frame|screenshot|picture at/i);
  // A message ends with the link; the others start with the title and the recording's link.
  assert.equal(finished('message', 'Have a look.', { title: 'T', link: 'https://p/1' }), 'Have a look.\n\nhttps://p/1\n');
  assert.equal(
    finished('pr', '# T\n\n## What changed\n\nThe field.', { title: 'T', duration: 62, link: '' }),
    '# T\n\nRecording · 1:02\n\n## What changed\n\nThe field.\n',
  );
});

test('only what is written is kept across a restart', () => {
  const cache = createRecordingCache(null);
  const scope = 'b'.repeat(64);
  cache.save(scope, [
    {
      id: 'r1',
      title: 'T',
      marks: [],
      turns: { bug: { status: 'ready', markdown: '# T\n' }, guide: { status: 'working' }, pr: { status: 'error', message: 'x' } },
    },
  ]);
  assert.deepEqual(cache.load(scope)[0].turns, { bug: { status: 'ready', markdown: '# T\n' } });
});

test('the tab: five choices with words true to what is used; a result with Copy and Make another', async () => {
  const { turnInto } = await import('../ui/workspace/turn-into.js');
  const { markdown } = await import('../ui/workspace/markdown.js');
  const r = { id: 'r1', transcript: 'words', turns: {} };
  const html = turnInto(r, true, {}, { turn: null });
  for (const text of [
    'Write something from this recording.',
    'Step-by-step guide',
    'Numbered steps, each with its time.',
    'Bug report',
    'What happened, steps to reproduce, the link.',
    'PR description',
    'What changed and how to check it.',
    'Message',
    'A short note for Slack or email.',
    'Prompt for an AI agent',
    'Tasks with quotes and times.',
    'Made from what was said. Uses VideoDB credits.',
  ])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /frame|picture|the screen/i);
  assert.match(turnInto({ ...r, transcript: '' }, true, {}, {}), /data-turn="bug" disabled/);
  assert.match(turnInto(r, true, {}, { turn: 'bug' }), /Writing the bug report…/);
  const failed = turnInto({ ...r, turns: { bug: { status: 'error', message: 'VideoDB couldn’t write this.' } } }, true, {}, { turn: 'bug' });
  assert.match(failed, /role="alert"[\s\S]*VideoDB couldn’t write this\.[\s\S]*Try again/);
  const done = turnInto({ ...r, turns: { bug: { status: 'ready', markdown: '# T\n\n1. [0:12] Open **Checkout**.' } } }, true, {}, { turn: 'bug' });
  assert.match(done, /data-turn-copy="bug"/);
  assert.match(done, /Make another/);
  assert.match(done, /<button class="ts" data-seek="12"/);
  // Escaped first: what VideoDB wrote can never become markup.
  assert.equal(markdown('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(
    markdown('## Steps\n\n- `npm test` passes\n- see [the docs](https://x.example)'),
    '<h3>Steps</h3><ul><li><code>npm test</code> passes</li><li>see <span class="doc-link">the docs</span></li></ul>',
  );
});
