// VideoDB's text model, asked the same way by the summary, Turn into, the Make agent and the
// practice review: the basic model when a free plan may not use the larger one, no length
// limit, an empty answer as a failure, one more try when VideoDB says it may work, and the
// refusals of an account by their own kind. VideoDB's answers are the vendored SDK's errors.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { safeError } = require('../engine/videodb/errors');
const { writeText } = require('../engine/videodb/ai-text');
const { createTurnInto } = require('../engine/videodb/turn-into');
const { createAgent } = require('../engine/videodb/agent');
const { createUnderstand } = require('../engine/videodb/understand');
const answers = require('./helpers/videodb-answers');

const GENERIC = 'VideoDB could not complete the request. Check your connection and try again.';

test('refusals of an account get their own kind, with the words already shown for a failure', () => {
  const kinds = [
    ['the larger model, refused at once', answers.modelRefusedAtOnce(), 'model-refused', 'This account cannot access that recording.'],
    ['the larger model, refused while waiting', answers.modelRefusedWaiting(), 'model-refused', GENERIC],
    ['a model VideoDB does not know', new Error('VideoDB Error: Invalid model tier: pro'), 'model-refused', GENERIC],
    ['a paid-only feature', answers.featureRefused(), 'plan-limit', 'This account cannot access that recording.'],
    ['the free plan used up', answers.planLimit(), 'plan-limit', GENERIC],
    ['no credit left', answers.noCredit(), 'insufficient-credit', GENERIC],
  ];
  for (const [what, error, code, message] of kinds) {
    const safe = safeError(error);
    assert.equal(safe.code, code, what);
    assert.equal(safe.message, message, `${what}: no new words`);
    assert.equal(safe.again, false, what);
    assert.doesNotMatch(safe.message, /console\.example|\$5/, `${what}: VideoDB's own sentence stays out`);
  }
});

test('only VideoDB\'s word that a second try may work marks an error for one', () => {
  assert.equal(safeError(answers.operationFailed()).again, true);
  assert.equal(safeError(answers.unwritten(answers.EMPTY)).again, true);
  assert.equal(safeError(answers.unwritten(answers.BROKEN)).again, true);
  assert.equal(safeError(answers.operationFailed()).code, 'unavailable', 'the same kind and words as before');
  const withStatus = Object.assign(answers.unwritten(answers.EMPTY), { status: 500 });
  assert.equal(safeError(withStatus).again, false);
  assert.equal(safeError(new Error('VideoDB Error: Request failed: socket hang up')).again, false);
  assert.equal(safeError(answers.unwritten('Failed to generate text response, and more')).again, false);
});

// A fake model: answer(n, model) is its nth reply.
function model(answer) {
  const asked = [];
  const ask = async (name) => {
    asked.push(name);
    return answer(asked.length, name);
  };
  return { asked, ask };
}
const now = { retryMs: 0 };

test('a refused larger model: the same prompt goes once to the basic one', async () => {
  for (const refusal of [answers.modelRefusedAtOnce, answers.modelRefusedWaiting]) {
    const m = model((n, name) => {
      if (name === 'pro') throw refusal();
      return { text: 'written' };
    });
    assert.deepEqual(await writeText(m.ask, { model: 'pro', ...now }), { output: { text: 'written' }, model: 'basic' });
    assert.deepEqual(m.asked, ['pro', 'basic']);
  }
  const paid = model(() => 'written');
  assert.deepEqual(await writeText(paid.ask, { model: 'pro', ...now }), { output: 'written', model: 'pro' });
  assert.deepEqual(paid.asked, ['pro']);
});

test('no other failure asks the basic model, or asks again', async () => {
  for (const [what, error, code] of [
    ['no credit', answers.noCredit(), 'insufficient-credit'],
    ['the plan used up', answers.planLimit(), 'plan-limit'],
    ['a paid-only feature', answers.featureRefused(), 'plan-limit'],
    ['a rate limit', Object.assign(new Error('Too many requests'), { status: 429 }), 'unavailable'],
    ['no internet', new Error('VideoDB Error: Request failed: getaddrinfo ENOTFOUND'), 'unavailable'],
  ]) {
    const m = model(() => {
      throw error;
    });
    await assert.rejects(writeText(m.ask, { model: 'pro', ...now }), (e) => e.code === code, what);
    assert.deepEqual(m.asked, ['pro'], what);
  }
});

test('VideoDB\'s operation_failed, a text it did not write, or an empty answer is asked for once more, never a third time', async () => {
  for (const [what, first] of [
    ['operation_failed', () => { throw answers.operationFailed(); }],
    ['an empty answer', () => { throw answers.unwritten(answers.EMPTY); }],
    ['a broken-off answer', () => { throw answers.unwritten(answers.BROKEN); }],
    ['an empty output', () => ({})],
    ['an empty string', () => '  '],
    ['no output', () => null],
  ]) {
    const once = model((n) => (n === 1 ? first() : { text: 'written' }));
    const waits = [];
    const written = await writeText(once.ask, { model: 'pro', retryMs: 3000, wait: async (ms) => waits.push(ms) });
    assert.deepEqual(written, { output: { text: 'written' }, model: 'pro' }, what);
    assert.deepEqual(once.asked, ['pro', 'pro'], what);
    assert.deepEqual(waits, [3000], `${what}: after a moment`);
    const always = model(() => first());
    await assert.rejects(writeText(always.ask, { model: 'pro', ...now }), what);
    assert.equal(always.asked.length, 2, `${what}: twice at most`);
  }
});

test('the basic model\'s empty answer is asked for once more too; a basic model refused as well fails', async () => {
  const m = model((n, name) => {
    if (name === 'pro') throw answers.modelRefusedAtOnce();
    return n === 2 ? {} : { text: 'written' };
  });
  assert.equal((await writeText(m.ask, { model: 'pro', ...now })).model, 'basic');
  assert.deepEqual(m.asked, ['pro', 'basic', 'basic']);
  const both = model(() => {
    throw answers.modelRefusedAtOnce();
  });
  await assert.rejects(writeText(both.ask, { model: 'pro', ...now }), (e) => e.code === 'model-refused');
  assert.deepEqual(both.asked, ['pro', 'basic']);
});

test('a text no longer wanted is not asked for again', async () => {
  const m = model(() => {
    throw answers.operationFailed();
  });
  assert.equal(await writeText(m.ask, { model: 'pro', goOn: () => false, ...now }), null);
  assert.deepEqual(m.asked, ['pro']);
  // Nor of the basic model, once the larger one is refused; asked whether it is wanted after
  // the refusal, not before.
  let looked = 0;
  const refused = model(() => {
    throw answers.modelRefusedAtOnce();
  });
  assert.equal(await writeText(refused.ask, { model: 'pro', goOn: () => (looked++, false), ...now }), null);
  assert.deepEqual(refused.asked, ['pro']);
  assert.equal(looked, 1);
  // An empty list is no text either: asked for once more.
  const empty = model((n) => (n === 1 ? [] : ['written']));
  assert.deepEqual((await writeText(empty.ask, { model: 'pro', ...now })).output, ['written']);
  assert.deepEqual(empty.asked, ['pro', 'pro']);
});

// The surfaces, with a fake engine context.
function context(record) {
  const records = new Map([[record.id, record]]);
  return {
    scope: () => 'scope',
    find: (id) => records.get(id),
    update: (id, patch) => records.set(id, { ...records.get(id), ...patch }),
  };
}

test('Turn into: no length limit, one more try, and no credit or the plan said with the words each already has', async () => {
  const record = { id: 'r', title: 'Demo', transcript: 'We fixed it.', paragraphs: [{ at: 0, text: 'We fixed it.' }] };
  let answer = () => ({ markdown: 'Fixed.' });
  const asked = [];
  const ctx = context(record);
  const service = {
    generateText: async (prompt, options) => {
      asked.push(options);
      return answer(asked.length);
    },
  };
  const { commands } = createTurnInto(ctx, service, { retryMs: 0 });
  await commands.turnInto({ id: 'r', kind: 'message' });
  assert.equal(ctx.find('r').turns.message.status, 'ready');
  assert.equal('maxTokens' in asked[0], false, 'a limit cut long write-ups short');
  answer = (n) => (n === 2 ? {} : { markdown: 'Fixed again.' });
  await commands.turnInto({ id: 'r', kind: 'message' });
  assert.equal(asked.length, 3, 'an empty answer is asked for once more');
  assert.match(ctx.find('r').turns.message.markdown, /Fixed again\./);
  for (const [error, message] of [
    [answers.noCredit(), 'VideoDB has no credit left for this.'],
    [answers.planLimit(), 'VideoDB couldn’t write this.'],
  ]) {
    answer = () => {
      throw error;
    };
    await commands.turnInto({ id: 'r', kind: 'guide' });
    assert.deepEqual(ctx.find('r').turns.guide, { status: 'error', message });
  }
});

test('the Make agent: a free plan gets the basic model\'s plan, with no length limit', async () => {
  const record = { id: 'r', videoId: 'v', title: 'Demo', status: 'ready', duration: 20 };
  const ctx = context(record);
  const asked = [];
  const service = {
    transcript: async () => ({ words: [{ word: 'Hello.', start: 0, end: 1 }] }),
    generateText: async (prompt, options) => {
      asked.push(options);
      if (options.model === 'pro') throw answers.modelRefusedWaiting();
      return { summary: 'Zooms in.', zooms: [{ from: 2, to: 4, box: [0.1, 0.1, 0.6, 0.6] }] };
    },
  };
  const { commands } = createAgent(ctx, service, { retryMs: 0 });
  await commands.askAgent({ id: 'r', request: 'Zoom in at 2 s', current: {} });
  assert.deepEqual(asked.map((o) => o.model), ['pro', 'basic']);
  assert.deepEqual(asked.map((o) => 'maxTokens' in o), [false, false]);
  assert.equal(ctx.find('r').agent.status, 'ready');
  service.generateText = async () => {
    throw answers.noCredit();
  };
  await commands.askAgent({ id: 'r', request: 'Again', current: {} });
  assert.equal(ctx.find('r').agent.message, 'VideoDB has no credit left for this. Add credit and try again.');
});

test('the summary: an empty answer or operation_failed is asked for once more; a refusal says its kind', async () => {
  let answer;
  const asked = [];
  const read = async (_, work) => {
    try {
      return await work();
    } catch (error) {
      throw safeError(error);
    }
  };
  const summary = createUnderstand({
    account: () => ({ collection: { generateText: async (prompt, name) => { asked.push(name); return answer(asked.length); } } }),
    read,
    retryMs: 0,
  });
  const paragraphs = [{ at: 0, text: 'We agreed to ship on Friday.' }];
  for (const first of [() => ({ output: {} }), () => { throw answers.operationFailed(); }]) {
    asked.length = 0;
    answer = (n) => (n === 1 ? first() : { output: { summary: 'Ship Friday.', keyPoints: [], actionItems: [] } });
    assert.equal((await summary.summarise(paragraphs)).text, 'Ship Friday.');
    assert.deepEqual(asked, ['basic', 'basic']);
  }
  answer = () => {
    throw answers.planLimit();
  };
  await assert.rejects(summary.summarise(paragraphs), (e) => e.code === 'plan-limit');
});
