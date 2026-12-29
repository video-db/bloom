const test = require('node:test');
const assert = require('node:assert/strict');

const flow = { attempted: true, browser: false };
test('setup shows the actionable sign-in failure instead of assuming a network outage', async () => {
  const { connect } = await import('../ui/onboarding/views.js');
  for (const [kind, message] of [
    [
      'credential-storage',
      'Your sign-in could not be saved. Check disk space and file permissions, then try again.',
    ],
    ['collection-ambiguous', 'More than one Record.md collection exists.'],
    ['timeout', 'The request took too long. Try again when connected.'],
  ]) {
    const html = connect(
      { account: { status: 'offline' }, problem: { kind, message } },
      flow,
    );
    assert(html.includes(message));
    assert(!html.includes('Check your connection.'));
    assert(!html.includes('Encrypted on this Mac'));
  }
});
test('setup escapes the problem message and retains a fallback for older state', async () => {
  const { connect } = await import('../ui/onboarding/views.js');
  const state = {
    account: { status: 'offline' },
    problem: { message: '<img src=x onerror=alert(1)>' },
  };
  assert(connect(state, flow).includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert(
    connect({ account: state.account }, flow).includes(
      'Can’t reach VideoDB. Check your connection.',
    ),
  );
});

test('Connect offers only Sign in with VideoDB', async () => {
  const { connect, permissions } = await import('../ui/onboarding/views.js');
  const fresh = { attempted: false, browser: false };
  const words = (html) => html.replace(/<[^>]*>/g, ' '); // what a person reads, labels aside
  const draw = (account, extra = {}, f = fresh) =>
    connect({ account, problem: null, ...extra }, f);

  const ready = draw({ status: 'signed-out' });
  assert.match(ready, /data-act="browser">Sign in with VideoDB</);
  assert.match(ready, /Create a VideoDB account/);
  for (const html of [ready, connect({ browserSignIn: false, account: { status: 'signed-out' } }, fresh)]) {
    assert.doesNotMatch(html, /setup-key|<input|<form/i, 'no key field');
    assert.doesNotMatch(words(html), /key/i, 'and no word of one');
    assert.match(html, /Sign in with VideoDB/);
  }

  const waiting = draw({ status: 'checking' }, {}, { ...fresh, browser: true, attempted: true });
  assert.match(waiting, /Waiting for your browser…/);
  assert.match(waiting, /Open the page again/);
  assert.match(waiting, /data-act="cancel-sign-in">Cancel/);

  assert.match(draw({ status: 'checking' }), /Connecting…/, 'a saved sign-in being checked');
  assert.match(
    draw({ status: 'invalid', method: 'token' }),
    /Your sign-in ran out. Sign in again to keep recording./,
  );
  // A saved key that stopped working is told as a sign-in, and leads with Sign in with VideoDB.
  const keyRanOut = draw({ status: 'invalid', method: 'key' });
  assert.match(keyRanOut, /Your sign-in stopped working. Sign in again to keep recording./);
  assert.match(keyRanOut, /data-act="browser">Sign in with VideoDB</);
  assert.doesNotMatch(words(keyRanOut), /key/i);

  const browser = { ...fresh, browser: true, attempted: true };
  assert.match(
    draw({ status: 'signed-out' }, { problem: { kind: 'denied', message: 'Sign-in was cancelled in the browser.' } }, browser),
    /setup-message bad[^]*Sign-in was cancelled in the browser./,
  );
  assert.doesNotMatch(
    draw({ status: 'signed-out' }, { problem: { kind: 'cancelled', message: 'Sign-in was cancelled.' } }, browser),
    /setup-message/,
    'a cancel the person clicked is not explained back to them',
  );
  const offline = draw({ status: 'offline' }, { problem: { message: 'VideoDB could not complete the request.' } });
  assert.match(offline, /data-act="retry">Try again</);

  // The Permissions step changes the account, not a key.
  const step2 = permissions(
    {
      account: { status: 'signed-in' },
      permissions: { screen: false, mic: false },
      recorder: { status: 'ready' },
      prefs: {},
    },
    { screenAsked: false, micAsking: false },
  );
  assert.match(step2, /data-act="change-account">Change account</);
  assert.doesNotMatch(words(step2), /key/i);
  assert.match(step2, /Nothing records until you press Record\./);
});

// Setup's Ready step as drawn on a platform: navigator.platform is read once, as the module loads.
function readyOn(platform, s, flow = {}) {
  const { execFileSync } = require('node:child_process');
  const page = require('node:url').pathToFileURL(require('node:path').join(__dirname, '..', 'ui', 'onboarding', 'views.js')).href;
  return execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `Object.defineProperty(globalThis, 'navigator', { value: { platform: ${JSON.stringify(platform)} }, configurable: true });
      const { ready } = await import(${JSON.stringify(page)});
      process.stdout.write(ready(${JSON.stringify(s)}, ${JSON.stringify(flow)}));`,
    ],
    { encoding: 'utf8' },
  );
}

test('setup’s Ready step shows the panel’s shortcut beside start or stop; on Linux, to add your own', () => {
  const s = { loginSupported: false, prefs: {} };
  const line = (platform) => /<span>Open the[^<]*<\/span>[\s\S]*?<\/div>/.exec(readyOn(platform, s))?.[0] || '';
  assert.match(line('MacIntel'), /<span>Open the menu-bar panel<\/span><kbd>⌥⇧⌘R<\/kbd>/);
  assert.match(line('Win32'), /<span>Open the panel<\/span><kbd>Ctrl\+Alt\+Shift\+R<\/kbd>/);
  const linux = line('Linux x86_64');
  assert.match(linux, /<span>Open the panel<\/span><span class="soft">Add a keyboard shortcut that runs record-md --toggle-panel<\/span>/);
  assert.doesNotMatch(linux, /<kbd>/);
});
