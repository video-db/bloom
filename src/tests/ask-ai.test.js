// Ask AI and Copy for AI: what goes on the clipboard, and the menu on the recording page.
const test = require('node:test');
const assert = require('node:assert/strict');
const { askPrompt, forAI, collectionOf } = require('../main/ai-text');
const { LINKS } = require('../main/links');

const record = {
  id: 'r1',
  videoId: 'm-123',
  title: 'Coupon code clears\nat checkout',
  createdAt: Date.UTC(2026, 11, 3, 16, 21),
  duration: 102,
  status: 'ready',
  transcript: 'Two items. SAVE10 applied.',
  paragraphs: [
    { at: 12.4, text: 'Two items in the cart.' },
    { at: 31, text: 'SAVE10 applied: the field clears.' },
  ],
  summary: {
    text: 'Applying a coupon empties the field.',
    keyPoints: [{ text: 'The field clears.', at: 31 }],
    actionItems: [{ text: 'Check the network tab.', at: null }],
  },
};
const state = {
  collections: [
    { id: 'c-other', name: 'Other', bloom: false },
    { id: 'c-own', name: 'Record.md Recordings', bloom: true },
  ],
  browsing: null,
};

test('the request names the recording, its video and collection, and nothing secret', () => {
  const prompt = askPrompt(record, collectionOf(state, record));
  assert.equal(
    prompt,
    'In VideoDB, open my Record.md recording "Coupon code clears at checkout" (video m-123 in collection c-own, recorded 2026-12-03). Read its transcript, then ',
  );
  assert.doesNotMatch(prompt, /key|token/i);
  // The chats open empty: what to ask is never in the address.
  for (const app of ['claude', 'chatgpt'])
    assert.equal(new URL(LINKS[`chat-${app}`]).search, '');
  assert.equal(LINKS['chat-claude'], 'https://claude.ai/new');
  assert.equal(LINKS['chat-chatgpt'], 'https://chatgpt.com/');
});

test('Copy for AI is Markdown: summary, timed transcript, link and IDs', () => {
  const text = forAI(record, { collectionId: 'c-own', link: 'https://player.example/1' });
  assert.equal(
    text,
    [
      '# Coupon code clears at checkout',
      '',
      'Recorded 2026-12-03 · 1:42',
      'Link: https://player.example/1',
      '',
      '## Summary',
      '',
      'Applying a coupon empties the field.',
      '',
      '### Key points',
      '',
      '- [0:31] The field clears.',
      '',
      '### Action items',
      '',
      '- Check the network tab.',
      '',
      '## Transcript',
      '',
      '[0:12] Two items in the cart.',
      '',
      '[0:31] SAVE10 applied: the field clears.',
      '',
      'VideoDB: video m-123 in collection c-own',
      '',
    ].join('\n'),
  );
  // Without a summary, paragraphs or link: the parts that exist, and the IDs.
  const bare = forAI({ ...record, summary: null, paragraphs: [], createdAt: null, duration: 0 }, {});
  assert.equal(
    bare,
    '# Coupon code clears at checkout\n\n## Transcript\n\nTwo items. SAVE10 applied.\n\nVideoDB: video m-123\n',
  );
});

test('a video from another collection is named in that collection', () => {
  const other = { ...record, id: 'v9', videoId: 'v9', collectionId: 'c-other', readOnly: true };
  assert.equal(collectionOf(state, other), 'c-other');
  assert.equal(collectionOf({ collections: [] }, record), '');
});

test('Ask AI waits for a ready recording; Copy for AI replaces Copy transcript', async () => {
  const { recording } = await import('../ui/workspace/recording.js');
  const s = {
    account: { status: 'signed-in' },
    recordings: [record],
    browsing: null,
  };
  const page = { mode: 'watch', playing: 'original' };
  const html = recording(s, 'r1', 'summary', page);
  assert.match(html, /<summary class="btn" aria-label="Ask AI">/);
  for (const [app, name, hint] of [
    ['claude', 'Ask Claude', 'Opens Claude with this recording'],
    ['chatgpt', 'Ask ChatGPT', 'Opens ChatGPT with this recording'],
    ['copy', 'Copy for AI', 'Summary, timed transcript, link and IDs'],
  ]) {
    assert.match(html, new RegExp(`data-ask="${app}" data-id="r1"`));
    assert.match(html, new RegExp(`<b>${name}</b><small>${hint}</small>`));
  }
  assert.ok(html.indexOf('data-ui="copy-link"') < html.indexOf('aria-label="Ask AI"'));
  assert.doesNotMatch(html, /Copy transcript/);
  const menu = html.slice(html.indexOf('class="record-menu"'));
  assert.match(menu, /data-ask="copy"[\s\S]*Copy for AI/);
  const processing = recording(
    { ...s, recordings: [{ ...record, status: 'processing', videoId: null }] },
    'r1',
    'summary',
    page,
  );
  // Off, but still reached by the keyboard, with the reason it gives as its description.
  assert.match(processing, /<button class="btn ask-ai-off" aria-disabled="true" aria-describedby="ask-ai-why"/);
  assert.match(processing, /<span id="ask-ai-why" class="sr-only">Ready once the recording is processed<\/span>/);
  assert.doesNotMatch(processing, /data-ask="claude"/);
});
