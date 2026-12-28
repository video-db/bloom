// After Stop, Settings › When a recording finishes decides: the card, the link copied once it
// exists, or the recording opened. It follows the stopped recording, not the phase.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPrefs } = require('../main/prefs');
const { createAfterStop } = require('../main/after-stop');
const { linkFor } = require('../main/share');

const record = (patch = {}) => ({
  id: 'r1',
  sessionId: 's1',
  status: 'processing',
  ...patch,
});
const at = (phase, recordings, sessionId = 's1') => ({ phase, sessionId, recordings });

function setup(choice) {
  const prefs = createPrefs(null);
  prefs.set('onboardingComplete', true);
  prefs.set('whenFinished', choice);
  const did = [];
  const card = {
    show: (id) => did.push(['card', id]),
  };
  const after = createAfterStop({
    prefs,
    openRecording: (id) => did.push(['open', id]),
    copyLink: (id) => did.push(['copy', id]),
    card,
  });
  return { after, did };
}

test('Copy the link when ready: nothing at Stop, the link once it exists, once', () => {
  const { after, did } = setup('copy');
  after.observe(at('recording', [record()]));
  after.observe(at('stopping', [record()]));
  after.observe(at('saving', [record()]));
  assert.deepEqual(did, []);
  // The next recording starts while this one is processed: it still copies this one.
  after.observe(at('recording', [record(), record({ id: 'r2', sessionId: 's2' })], 's2'));
  after.observe(
    at('recording', [record({ status: 'ready', playerUrl: 'https://p/1' }), record({ id: 'r2', sessionId: 's2' })], 's2'),
  );
  after.observe(at('recording', [record({ status: 'ready', playerUrl: 'https://p/1' })], 's2'));
  assert.deepEqual(did, [['copy', 'r1']]);
});

test('Open the recording opens it at Stop; Show the card shows the card', () => {
  for (const [choice, expected] of [
    ['open', [['open', 'r1']]],
    ['card', [['card', 'r1']]],
  ]) {
    const { after, did } = setup(choice);
    after.observe(at('stopping', [record()]));
    after.observe(at('saving', [record()]));
    assert.deepEqual(did, expected, choice);
  }
});

test('a recording already ready at Stop counts; a take, a failed stop and a deleted recording do not', () => {
  let { after, did } = setup('copy');
  after.observe(at('stopping', [record()]));
  after.observe(at('finished', [record({ status: 'ready', playerUrl: 'https://p/1' })]));
  assert.deepEqual(did, [['copy', 'r1']]);
  ({ after, did } = setup('open'));
  after.observe(at('stopping', [record({ takeOf: { id: 'r0', from: 3 } })]));
  after.observe(at('saving', [record({ takeOf: { id: 'r0', from: 3 } })]));
  after.observe(at('stopping', [record()]));
  after.observe(at('stopped', [record()]));
  assert.deepEqual(did, []);
  ({ after, did } = setup('copy'));
  after.observe(at('stopping', [record()]));
  after.observe(at('saving', [record()]));
  after.observe(at('idle', []));
  after.observe(at('idle', [record({ status: 'ready', playerUrl: 'https://p/1' })]));
  assert.deepEqual(did, []);
});

test('a link is given only for a ready recording, over https', () => {
  assert.equal(linkFor(record({ playerUrl: 'https://p/1' })), null);
  assert.equal(linkFor(record({ status: 'ready', playerUrl: 'https://p/1' })), 'https://p/1');
  assert.equal(linkFor(record({ status: 'ready', playerUrl: 'http://p/1' })), null);
  assert.equal(
    linkFor(record({ status: 'ready', versions: [{ id: 'v1', playerUrl: 'https://p/v1' }] }), 'v1'),
    'https://p/v1',
  );
});

test('Open the recording takes the keyboard only for a Stop the person pressed, and never while closing', () => {
  const prefs = createPrefs(null);
  prefs.set('onboardingComplete', true);
  prefs.set('whenFinished', 'open');
  const opened = [];
  let closing = false;
  const after = createAfterStop({
    prefs,
    openRecording: (id, options) => opened.push([id, options]),
    copyLink() {},
    closing: () => closing,
  });
  const stop = (sessionId, id) => {
    after.observe(at('recording', [record({ id, sessionId })], sessionId));
    after.observe(at('stopping', [record({ id, sessionId })], sessionId));
    after.observe(at('saving', [record({ id, sessionId })], sessionId));
  };
  stop('s1', 'r1');
  // Stopped by Record.md on waking from a long sleep: opened without taking the keyboard.
  after.stoppingUnasked('s2');
  stop('s2', 'r2');
  // The next Stop is the person's again.
  stop('s3', 'r3');
  closing = true;
  stop('s4', 'r4');
  assert.deepEqual(opened, [
    ['r1', { quietly: false }],
    ['r2', { quietly: true }],
    ['r3', { quietly: false }],
  ]);
});
