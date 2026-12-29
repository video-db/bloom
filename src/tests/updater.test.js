// Record.md's self-update: a signed feed, a checked download, and a swap that happens only when
// Record.md is idle. The swap runs for real on folders in a temporary directory; nothing is
// installed on this Mac and no app is opened.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync, spawn } = require('node:child_process');
const {
  createUpdater,
  verifiedPayload,
  newer,
  idle,
} = require('../main/updater');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519'); // a test key only
// Stand-in apps never carry Record.md's own identity: macOS registers any app it finds, and a
// registered copy with Record.md's id can take the permissions meant for the real one.
const TEST_ID = 'com.videodb.record-md.updater-test';
const signAsIs = (payload, key = privateKey) => {
  const text = JSON.stringify(payload);
  return {
    payload: text,
    signature: crypto.sign(null, Buffer.from(text), key).toString('base64'),
  };
};
// Every feed names its platform; one that does not says so itself.
const sign = (payload, key) => signAsIs({ platform: 'darwin-2', ...payload }, key);
const file = (extra) => ({
  url: 'https://artifacts.example/bloom.zip',
  sha256: 'a'.repeat(64),
  size: 10,
  ...extra,
});

test('versions are compared as numbers', () => {
  assert.equal(newer('2.3.10', '2.3.9'), true);
  assert.equal(newer('2.4.0', '2.3.99'), true);
  assert.equal(newer('2.3.9', '2.3.9'), false);
  assert.equal(newer('2.3.8', '2.3.9'), false);
});

test('only a feed signed with Record.md’s key, saying what an update must, is believed', () => {
  const good = { version: '2.3.10', platform: 'darwin-2', files: { arm64: file() } };
  assert.deepEqual(verifiedPayload(sign(good), publicKey), good);
  // Changed after signing, or signed with another key: nothing.
  const tampered = sign(good);
  tampered.payload = tampered.payload.replace('2.3.10', '9.9.9');
  assert.equal(verifiedPayload(tampered, publicKey), null);
  const other = crypto.generateKeyPairSync('ed25519').privateKey;
  assert.equal(verifiedPayload(sign(good, other), publicKey), null);
  // Plain http is refused, except to this Mac; a hash or size that is not one is refused.
  assert.equal(
    verifiedPayload(
      sign({
        ...good,
        files: { arm64: file({ url: 'http://evil.example/z' }) },
      }),
      publicKey,
    ),
    null,
  );
  assert.ok(
    verifiedPayload(
      sign({
        ...good,
        files: { arm64: file({ url: 'http://127.0.0.1:9/z' }) },
      }),
      publicKey,
    ),
  );
  assert.equal(
    verifiedPayload(
      sign({ ...good, files: { arm64: file({ sha256: 'x' }) } }),
      publicKey,
    ),
    null,
  );
  assert.equal(
    verifiedPayload(sign({ ...good, version: 'latest' }), publicKey),
    null,
  );
  assert.equal(verifiedPayload({ payload: 'x' }, publicKey), null);
  assert.equal(verifiedPayload(null, publicKey), null);
});

test('an update goes in only when Record.md is not in use', () => {
  const state = (extra) => ({
    phase: 'idle',
    pending: [],
    recordings: [],
    ...extra,
  });
  const away = (seconds, windowsOpen = false, s = state()) =>
    idle({ state: s, windowsOpen, systemIdleSeconds: seconds });
  assert.equal(away(90), true, 'no window, a minute and a half untouched');
  assert.equal(away(20), false, 'the person is at the Mac');
  assert.equal(
    away(5 * 60, true),
    false,
    'a window is open and they were here recently',
  );
  assert.equal(
    away(31 * 60, true),
    true,
    'a window left open, half an hour away',
  );
  for (const phase of [
    'starting',
    'recording',
    'paused',
    'stopping',
    'stopped',
    'saving',
  ])
    assert.equal(away(3600, false, state({ phase })), false, phase);
  assert.equal(
    away(3600, false, state({ pending: [{ status: 'processing' }] })),
    false,
    'a recording is being sent',
  );
  assert.equal(
    away(3600, false, state({ pending: [{ status: 'failed' }] })),
    true,
  );
  assert.equal(
    away(
      3600,
      false,
      state({ recordings: [{ making: { status: 'working' } }] }),
    ),
    false,
    'a version is being made',
  );
  assert.equal(away(3600, false, state({ phase: 'processing-error' })), true);
});

test('an update waits for a take being joined, practice feedback, an AI request and a download', () => {
  const quiet = (s, busy = false) =>
    idle({ state: { phase: 'idle', pending: [], recordings: [], ...s }, windowsOpen: false, systemIdleSeconds: 3600, busy });
  const one = (record) => ({ recordings: [{ id: 'r', status: 'ready', ...record }] });
  for (const [why, record] of [
    ['a take is being joined', { take: { status: 'joining', takeId: 't' } }],
    ['a practice take’s feedback is being made', { feedback: { status: 'pending', goal: '' } }],
    ['the Make agent is planning', { agent: { status: 'working', request: 'x', step: 'plan' } }],
    ['a Turn into is being written', { turns: { guide: { status: 'ready' }, bug: { status: 'working' } } }],
    ['a summary is being written', { summaryStatus: 'working' }],
  ]) {
    assert.equal(quiet(one(record)), false, why);
    // The same, on a recording in a collection being looked at.
    assert.equal(quiet({ browsing: one(record) }), false, `${why}, in a collection`);
  }
  assert.equal(quiet({}, true), false, 'a recording is being downloaded');
  // Finished, failed or let go: nothing to wait for.
  for (const record of [
    { take: { status: 'ready' } },
    { take: { status: 'error' } },
    { feedback: { status: 'failed' } },
    { feedback: { status: 'ready' } },
    { agent: { status: 'ready' } },
    { agent: { status: 'error' } },
    { turns: { guide: { status: 'ready' }, bug: { status: 'error' } } },
    { summaryStatus: 'error' },
  ])
    assert.equal(quiet(one(record)), true, JSON.stringify(record));
});

// A stand-in Record.md.app: right bundle id and version, signed ad hoc as Record.md's builds are.
function fakeApp(where, version, marker, minimum = '12.0', extra = '') {
  const app = path.join(where, 'Record.md.app');
  fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
  fs.writeFileSync(
    path.join(app, 'Contents', 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${TEST_ID}</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
${minimum === null ? '' : `<key>LSMinimumSystemVersion</key><string>${minimum}</string>`}
${extra}
<key>CFBundleExecutable</key><string>Record.md</string>
<key>CFBundlePackageType</key><string>APPL</string></dict></plist>`,
  );
  fs.writeFileSync(
    path.join(app, 'Contents', 'MacOS', 'Record.md'),
    '#!/bin/sh\nexit 0\n',
    { mode: 0o755 },
  );
  if (marker) {
    fs.mkdirSync(path.join(app, 'Contents', 'Resources'));
    fs.writeFileSync(path.join(app, 'Contents', 'Resources', marker), marker);
  }
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', app], {
    stdio: 'ignore',
  });
  return app;
}

async function serve(t, routes) {
  const server = http.createServer((req, res) => {
    const body = routes[req.url];
    if (body === undefined) return res.writeHead(404).end();
    res.writeHead(200).end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

async function setup(t, { tamper = false, minimum, extra } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-update-'));
  t.after(() => {
    fs.chmodSync(path.join(root, 'Applications'), 0o755); // a failed test may leave it locked
    fs.rmSync(root, { recursive: true, force: true });
  });
  const installed = path.join(root, 'Applications');
  fs.mkdirSync(installed);
  const appPath = fakeApp(installed, '2.3.10', 'old-build');
  // The release: the new app zipped as the release step does it.
  const build = path.join(root, 'build');
  fs.mkdirSync(build);
  const zip = path.join(root, 'bloom.zip');
  execFileSync('/usr/bin/ditto', [
    '-c',
    '-k',
    '--keepParent',
    fakeApp(build, '2.3.11', 'new-build', minimum, extra),
    zip,
  ]);
  const bytes = fs.readFileSync(zip);
  const base = await serve(t, {
    '/bloom.zip': tamper
      ? Buffer.concat([bytes, Buffer.from('x')]).subarray(1)
      : bytes,
    get '/latest-mac.json'() {
      return JSON.stringify(
        sign({
          version: '2.3.11',
          files: {
            arm64: {
              url: `${base}/bloom.zip`,
              sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
              size: bytes.length,
            },
          },
        }),
      );
    },
  });
  return { root, appPath, base };
}

// The stand-ins are signed ad hoc, so codesign is asked for real only whether the seal holds; the
// installed app reads as signed with Record.md's certificate, and the update as meeting it.
const SIGNERS = require('../main/update-signers');
const releaseSigned = (id) => (args) => {
  if (args[0] === '-d')
    return `designated => identifier "${id}" and certificate root = H"${SIGNERS.releaseCertificateSha1.toLowerCase()}"`;
  const required = args.find((arg) => arg.startsWith('-R='));
  if (required && !required.includes(`identifier "${id}" and certificate root`))
    throw new Error('test-requirement: code failed to satisfy specified code requirement(s)');
  return new Promise((resolve, reject) =>
    execFile('/usr/bin/codesign', args.filter((arg) => arg !== required), (error, out) =>
      error ? reject(error) : resolve(out.trim()),
    ),
  );
};

const make = (s, extra = {}) =>
  createUpdater({
    codesign: releaseSigned(TEST_ID),
    version: '2.3.10',
    appPath: s.appPath,
    updatesDir: path.join(s.root, 'updates'),
    getState: () => ({ phase: 'idle', pending: [], recordings: [] }),
    feedUrl: `${s.base}/latest-mac.json`,
    publicKey,
    arch: 'arm64',
    bundleId: TEST_ID,
    ...extra,
  });

const waitFor = async (check, ms = 15000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
};

// These fixtures build and sign a macOS .app with the system codesign tool.
const skipSignedApp = process.platform !== 'darwin'
  ? 'Requires macOS codesign and ditto for temporary app fixtures'
  : process.env.RECORD_MD_TEST_NO_CODESIGN === '1' && 'Ad hoc fixture signing disabled by RECORD_MD_TEST_NO_CODESIGN=1';
const signedAppTest = (name, body) => test(name, { skip: skipSignedApp }, body);

signedAppTest('a signed update without a minimum is ready, including from the cached zip', async (t) => {
  const s = await setup(t, { minimum: null });
  const logs = [];
  const options = { macVersion: () => '12.7.6', log: (line) => logs.push(line) };
  const updater = make(s, options);
  await updater.checkNow();
  assert.equal(updater.shown().state, 'ready');
  const cached = make(s, {
    ...options,
    fetchImpl: (url, opts) => {
      assert.equal(url, `${s.base}/latest-mac.json`);
      return fetch(url, opts);
    },
  });
  await cached.checkNow();
  assert.equal(cached.hasUpdate(), true);
  assert.deepEqual(logs, []);
});

signedAppTest('unrelated plist data does not prevent readiness without a minimum', async (t) => {
  const s = await setup(t, {
    minimum: null,
    extra: `<key>OtherData</key><data>${Buffer.from('extra').toString('base64')}</data>`,
  });
  const logs = [];
  const updater = make(s, { macVersion: () => '13.0', log: (line) => logs.push(line) });
  await updater.checkNow();
  assert.equal(updater.shown().state, 'ready');
  assert.deepEqual(logs, []);
});

signedAppTest('a wrong bundle identity still fails before a minimum can skip the update', async (t) => {
  const s = await setup(t, { minimum: 'unknown' });
  const logs = [];
  const updater = make(s, {
    bundleId: 'com.example.other',
    codesign: releaseSigned('com.example.other'),
    log: (line) => logs.push(line),
  });
  await updater.checkNow();
  assert.equal(updater.shown().state, 'failed');
  assert.match(logs[0], /not Record.md/);
  assert.equal(fs.existsSync(path.join(s.root, 'updates', '2.3.11', 'skipped-macos')), false);
});

const incompatible = [
  ...['13.0', 'unknown', '', '13.0beta', ' 12.0 '].map((minimum) => ({ minimum })),
  { minimum: null, type: 'integer', extra: '<key>LSMinimumSystemVersion</key><integer>12</integer>' },
  {
    minimum: null,
    type: 'data',
    extra: `<key>LSMinimumSystemVersion</key><data>${Buffer.from('13.0').toString('base64')}</data>`,
  },
];
for (const { minimum, type, extra } of incompatible) {
  signedAppTest(`incompatible minimum "${type ?? minimum}" is skipped once per OS across restarts`, async (t) => {
    const s = await setup(t, { minimum, extra });
    const logs = [];
    let running = type ? '13.0' : '12.7.6';
    let downloads = 0;
    const options = {
      macVersion: () => running,
      log: (line) => logs.push(line),
      fetchImpl: (url, opts) => {
        if (url.endsWith('.zip')) downloads++;
        return fetch(url, opts);
      },
    };
    const updater = make(s, options);
    await updater.checkNow();
    assert.equal(updater.shown().state, 'current');
    assert.equal(updater.hasUpdate(), false);
    assert.equal(await updater.applyOnQuit({ reopen: true }), false);
    const dir = path.join(s.root, 'updates', '2.3.11');
    assert.equal(fs.readFileSync(path.join(dir, 'skipped-macos'), 'utf8'), running);
    fs.unlinkSync(path.join(dir, 'update.zip'));
    await updater.checkNow();
    const next = make(s, options);
    next.tidy();
    await next.checkNow();
    assert.equal(next.shown().state, 'current');
    assert.equal(downloads, 1);
    assert.equal(logs.length, 1);
    assert.match(logs[0], /skipping update 2\.3\.11/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.root, 'updates', 'failures.json'))), {});
    if (type) assert.match(logs[0], /invalid LSMinimumSystemVersion/);
    running = '13.0.1';
    await next.checkNow();
    assert.equal(downloads, 2);
    assert.equal(next.shown().state, minimum === '13.0' ? 'ready' : 'current');
    assert.equal(logs.length, minimum === '13.0' ? 1 : 2);
  });
}

signedAppTest('a higher macOS minimum skips staging and install without counting a failure', async (t) => {
  const s = await setup(t, { minimum: '13.0' });
  let running = '12.7.6';
  const logs = [];
  const updater = make(s, {
    macVersion: () => running,
    log: (line) => logs.push(line),
    systemIdleSeconds: () => 120,
    quit: () => assert.fail('incompatible update asked to quit'),
  });
  await updater.checkNow();
  assert.equal(updater.shown().state, 'current');
  assert.equal(updater.hasUpdate(), false);
  running = '13.0.0';
  await updater.checkNow();
  assert.equal(updater.hasUpdate(), true);
  running = '12.7.6';
  await updater.whenIdle();
  assert.equal(updater.hasUpdate(), false);
  running = '13.1';
  await updater.checkNow();
  assert.equal(updater.hasUpdate(), true);
  running = '12.7.6';
  assert.equal(await updater.applyOnQuit({ reopen: true }), false);
  assert.equal(updater.shown().state, 'current');
  assert.deepEqual(updater.status(), { ready: null, installing: false });
  assert.equal(logs.filter((line) => line.includes('requires macOS 13.0')).length, 3);
  assert.equal(fs.existsSync(path.join(s.root, 'updates', '2.3.11', 'install.sh')), false);
  updater.tidy();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.root, 'updates', 'failures.json'))), {});
});

signedAppTest('a newer version is downloaded and checked; Record.md is asked to quit only when idle', async (t) => {
  const s = await setup(t);
  let quits = 0;
  const away = { seconds: 0 };
  const updater = make(s, {
    quit: () => quits++,
    systemIdleSeconds: () => away.seconds,
  });
  await updater.check();
  assert.equal(updater.status().ready.version, '2.3.11');
  assert.equal(updater.hasUpdate(), true);
  await updater.whenIdle(); // the person is at the Mac
  assert.equal(quits, 0);
  away.seconds = 120;
  await updater.whenIdle();
  assert.equal(quits, 1, 'asked to quit');
  await updater.whenIdle();
  assert.equal(quits, 1, 'asked once, not again while it quits');
  assert.equal(
    updater.status().installing,
    false,
    'nothing is started until Record.md quits',
  );
});

signedAppTest('as Record.md quits the update is checked again, then swapped in once Record.md has exited', async (t) => {
  const s = await setup(t);
  const bloom = spawn('/bin/sleep', ['30']); // stands in for the running Record.md
  t.after(() => bloom.kill());
  const updater = make(s, { pid: bloom.pid });
  await updater.check();
  // An ordinary quit, not to reopen: the swap starts, and waits for Record.md to have gone.
  assert.equal(await updater.applyOnQuit({ reopen: false }), false);
  assert.equal(updater.hasUpdate(), false);
  const dir = path.join(s.root, 'updates', '2.3.11');
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(
    fs.existsSync(path.join(dir, 'result')),
    false,
    'not while Record.md runs',
  );
  bloom.kill();
  await waitFor(() => fs.existsSync(path.join(dir, 'result')));
  assert.equal(
    fs.readFileSync(path.join(dir, 'result'), 'utf8').trim(),
    'installed',
  );
  assert.ok(
    fs.existsSync(path.join(s.appPath, 'Contents', 'Resources', 'new-build')),
  );
  assert.ok(
    fs.existsSync(
      path.join(dir, 'previous.app', 'Contents', 'Resources', 'old-build'),
    ),
  );
  // The next launch, now 2.3.11, clears it all away.
  make(s, { version: '2.3.11' }).tidy();
  assert.equal(fs.existsSync(dir), false);
});

signedAppTest('an update changed on disk after it was checked is not installed', async (t) => {
  const s = await setup(t);
  const updater = make(s, { pid: 999999 });
  await updater.check();
  // Something running as the person changes the downloaded file.
  fs.appendFileSync(
    path.join(s.root, 'updates', '2.3.11', 'update.zip'),
    'tampered',
  );
  assert.equal(await updater.applyOnQuit({ reopen: false }), false);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(
    fs.existsSync(path.join(s.root, 'updates', '2.3.11', 'result')),
    false,
  );
  assert.ok(
    fs.existsSync(path.join(s.appPath, 'Contents', 'Resources', 'old-build')),
  );
});

signedAppTest('a download that does not match the feed is never installed', async (t) => {
  const s = await setup(t, { tamper: true });
  const updater = make(s, {
    systemIdleSeconds: () => 3600,
    quit: () => assert.fail('quit'),
  });
  await updater.check();
  assert.equal(updater.status().ready, null);
  await updater.whenIdle();
  assert.ok(
    fs.existsSync(path.join(s.appPath, 'Contents', 'Resources', 'old-build')),
  );
});

signedAppTest('nothing is done from a disk image, a folder Record.md cannot write to, or for an older version', async (t) => {
  const s = await setup(t);
  for (const appPath of [
    '/Volumes/Bloom/Record.md.app',
    '/private/var/folders/x/AppTranslocation/y/Record.md.app',
  ]) {
    const updater = make(s, { appPath });
    await updater.check();
    assert.equal(updater.status().ready, null, appPath);
  }
  fs.chmodSync(path.dirname(s.appPath), 0o555);
  try {
    const locked = make(s);
    await locked.check();
    assert.equal(locked.status().ready, null, 'cannot write where Record.md is');
  } finally {
    fs.chmodSync(path.dirname(s.appPath), 0o755);
  }
  const current = make(s, { version: '2.3.11' });
  await current.check();
  assert.equal(current.status().ready, null, 'already this version');
});

signedAppTest('a version that fails to go in twice is left alone, and the old app is put back', async (t) => {
  const s = await setup(t);
  const updatesDir = path.join(s.root, 'updates');
  const dir = path.join(updatesDir, '2.3.11');
  for (let attempt = 1; attempt <= 2; attempt++) {
    const updater = make(s, { pid: 999999 }); // an exited process: the swap starts at once
    await updater.check();
    assert.ok(updater.status().ready, `attempt ${attempt}`);
    // Record.md's folder cannot be written to at the moment of the swap.
    fs.chmodSync(path.dirname(s.appPath), 0o555);
    assert.equal(
      await updater.applyOnQuit({ reopen: false }),
      false,
      'Record.md does not reopen',
    );
    await waitFor(() => fs.existsSync(path.join(dir, 'result')));
    fs.chmodSync(path.dirname(s.appPath), 0o755);
    assert.equal(
      fs.readFileSync(path.join(dir, 'result'), 'utf8').trim(),
      'move-old-failed',
    );
    assert.ok(
      fs.existsSync(path.join(s.appPath, 'Contents', 'Resources', 'old-build')),
      'the old app still runs',
    );
    make(s).tidy(); // the next launch counts it
  }
  assert.equal(fs.existsSync(dir), false, 'given up on');
  const after = make(s);
  await after.check();
  assert.equal(after.status().ready, null, 'not downloaded again');
});

signedAppTest('Check for updates says how it went, and Restart to update installs only when nothing is being processed', async (t) => {
  const s = await setup(t);
  let quits = 0;
  let state = { phase: 'idle', pending: [{ status: 'processing' }], recordings: [] };
  const updater = make(s, { quit: () => quits++, getState: () => state });
  const seen = [];
  updater.onStatus((shown) => seen.push(shown.state));
  await updater.checkNow();
  assert.deepEqual(seen, ['checking', 'downloading', 'ready']);
  assert.deepEqual(updater.shown(), { state: 'ready', version: '2.3.11' });
  // A recording is being processed: not now.
  assert.equal(updater.installNow(), false);
  assert.equal(quits, 0);
  state = { phase: 'idle', pending: [{ status: 'connection' }], recordings: [] };
  assert.equal(updater.installNow(), true);
  assert.equal(quits, 1);
  // Record.md reopens after the swap.
  t.after(() => fs.rmSync(path.join(s.root, 'updates'), { recursive: true, force: true }));
});

signedAppTest('a recording started while the update is checked again before the idle quit stops the quit', async (t) => {
  const s = await setup(t);
  let quits = 0;
  const idleState = { phase: 'idle', pending: [], recordings: [] };
  let state = idleState;
  let startDuringCheck = false;
  const codesign = releaseSigned(TEST_ID);
  const updater = make(s, {
    quit: () => quits++,
    getState: () => state,
    systemIdleSeconds: () => 120,
    // The check before the quit takes seconds: a recording starts from the shortcut meanwhile.
    codesign: (args) => {
      if (startDuringCheck) state = { ...idleState, phase: 'recording' };
      return codesign(args);
    },
  });
  await updater.check();
  startDuringCheck = true;
  await updater.whenIdle();
  assert.equal(quits, 0, 'not quit during the recording');
  assert.equal(updater.hasUpdate(), true, 'still ready for the next idle moment');
  startDuringCheck = false;
  await updater.whenIdle();
  assert.equal(quits, 0, 'still recording');
  state = idleState;
  await updater.whenIdle();
  assert.equal(quits, 1, 'asked to quit once idle again');
});

signedAppTest('Restart to update waits for work a quit would cut off, then restarts without waiting for idle', async (t) => {
  const s = await setup(t);
  let quits = 0;
  const making = { phase: 'idle', pending: [], recordings: [{ id: 'r', making: { status: 'working' } }] };
  const done = { phase: 'idle', pending: [], recordings: [{ id: 'r', making: { status: 'ready' } }] };
  let state = making;
  let downloading = false;
  const updater = make(s, {
    quit: () => quits++,
    getState: () => state,
    inUse: () => downloading,
    // The person is at the computer with Settings open.
    windowsOpen: () => true,
    systemIdleSeconds: () => 0,
  });
  await updater.checkNow();
  assert.equal(updater.shown().state, 'ready');
  assert.equal(updater.installNow(), false, 'a version is being made');
  assert.equal(quits, 0);
  await updater.whenIdle();
  assert.equal(quits, 0, 'still being made');
  assert.equal(updater.shown().state, 'ready', 'Settings shows what it did');
  state = done;
  await updater.whenIdle();
  assert.equal(quits, 1, 'restarts once the version is made');
  // A download, the same way; and a recording started meanwhile lets the request go.
  const again = make(s, {
    quit: () => quits++,
    getState: () => state,
    inUse: () => downloading,
    windowsOpen: () => true,
    systemIdleSeconds: () => 0,
  });
  await again.check();
  downloading = true;
  assert.equal(again.installNow(), false, 'a download is being saved');
  state = { ...done, phase: 'recording' };
  downloading = false;
  await again.whenIdle();
  state = done;
  await again.whenIdle();
  assert.equal(quits, 1, 'a recording since: it waits for idle as any update does');
  // A short recording that starts and is processed between two idle checks lets it go too.
  const third = make(s, {
    quit: () => quits++,
    getState: () => state,
    windowsOpen: () => true,
    systemIdleSeconds: () => 0,
  });
  await third.check();
  state = making;
  assert.equal(third.installNow(), false);
  await third.whenIdle();
  assert.equal(quits, 1, 'still being made');
  // Only the engine observer sees the capture between checks.
  third.observe({ ...making, phase: 'starting' });
  state = { ...done, recordings: [...done.recordings, { id: 'r2', status: 'ready', createdAt: Date.now() + 1 }] };
  await third.whenIdle();
  assert.equal(quits, 1, 'a recording since the restart was asked for: no restart after it');
});

signedAppTest('Settings is told while Restart to update waits, and no longer once it does not', async (t) => {
  const s = await setup(t);
  let quits = 0;
  const making = { phase: 'idle', pending: [], recordings: [{ id: 'r', making: { status: 'working' } }] };
  const done = { phase: 'idle', pending: [], recordings: [{ id: 'r', making: { status: 'ready' } }] };
  let state = making;
  const options = {
    quit: () => quits++,
    getState: () => state,
    windowsOpen: () => true,
    systemIdleSeconds: () => 0,
  };
  const updater = make(s, options);
  const seen = [];
  updater.onStatus((shown) => seen.push(shown));
  await updater.checkNow();
  assert.deepEqual(updater.shown(), { state: 'ready', version: '2.3.11' }, 'not waiting before it is asked');
  assert.equal(updater.installNow(), false);
  assert.deepEqual(updater.shown(), { state: 'ready', version: '2.3.11', waiting: true });
  assert.equal(seen.at(-1).waiting, true, 'Settings hears of it at once');
  const told = seen.length;
  assert.equal(updater.installNow(), false, 'a second press changes nothing');
  await updater.whenIdle();
  assert.equal(seen.length, told, 'said once, not at every idle check');
  // A recording since: it waits for idle as any update does, and Settings stops saying it.
  state = { ...making, phase: 'recording' };
  await updater.whenIdle();
  assert.deepEqual(updater.shown(), { state: 'ready', version: '2.3.11' });
  assert.equal(quits, 0);
  // Asked again, and the work ends: Record.md quits, still saying it is waiting.
  state = making;
  assert.equal(updater.installNow(), false);
  assert.equal(updater.shown().waiting, true);
  state = done;
  await updater.whenIdle();
  assert.equal(quits, 1);
  // The update is found broken in the last check before the quit: the restart asked for says
  // it did not happen.
  const broken = make(s, options);
  await broken.check();
  state = making;
  assert.equal(broken.installNow(), false);
  assert.equal(broken.shown().waiting, true);
  fs.writeFileSync(path.join(s.root, 'updates', '2.3.11', 'update.zip'), 'not the update');
  state = done;
  await broken.whenIdle();
  assert.equal(quits, 1, 'not quit');
  assert.deepEqual(broken.shown(), { state: 'failed' });
  t.after(() => fs.rmSync(path.join(s.root, 'updates'), { recursive: true, force: true }));
});

// Restart to update chosen while a version is still being made, with the person at the computer.
const waitingFixture = async (t) => {
  const s = await setup(t);
  t.after(() => fs.rmSync(path.join(s.root, 'updates'), { recursive: true, force: true }));
  const making = { phase: 'idle', pending: [], recordings: [{ id: 'r', making: { status: 'working' } }] };
  const done = { phase: 'idle', pending: [], recordings: [{ id: 'r', making: { status: 'ready' } }] };
  const f = { making, done, state: making, quits: 0, seen: [] };
  f.updater = make(s, {
    quit: () => f.quits++,
    getState: () => f.state,
    windowsOpen: () => true,
    systemIdleSeconds: () => 0,
  });
  f.updater.onStatus((shown) => f.seen.push(shown));
  await f.updater.check();
  return f;
};

signedAppTest('a second press while waiting cannot bypass work or a later capture', async (t) => {
  const f = await waitingFixture(t);
  assert.equal(f.updater.installNow(), false);
  f.state = f.done;
  assert.equal(f.updater.installNow(), false, 'already waiting for the next poll');
  f.updater.observe({ ...f.done, phase: 'starting' });
  await f.updater.whenIdle();
  assert.equal(f.quits, 0, 'no restart after the recording');
  assert.deepEqual(f.updater.shown(), { state: 'ready', version: '2.3.11' });
});

signedAppTest('a quit called off for Restart to update stops Settings saying it waits', async (t) => {
  const f = await waitingFixture(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  assert.equal(f.updater.installNow(), false);
  f.state = f.done;
  await f.updater.whenIdle();
  assert.equal(f.quits, 1, 'asked to quit once the version is made');
  assert.equal(f.updater.shown().waiting, true, 'still waiting while Record.md quits');
  // Record.md is still running: the quit was called off (the person said no).
  t.mock.timers.tick(2 * 60 * 1000 - 1);
  await f.updater.whenIdle();
  assert.equal(f.updater.shown().waiting, true, 'not yet two minutes');
  t.mock.timers.tick(1);
  await f.updater.whenIdle();
  assert.deepEqual(f.updater.shown(), { state: 'ready', version: '2.3.11' }, 'no longer waiting');
  assert.equal(f.seen.at(-1).waiting, undefined, 'Settings is told');
  assert.equal(f.quits, 1, 'not asked again: the person is at the computer');
});

signedAppTest('a recording lets a waiting Restart to update go at once, without waiting for the idle check', async (t) => {
  const f = await waitingFixture(t);
  assert.equal(f.updater.installNow(), false);
  // The engine's state changes as the recording starts: Settings hears of it then.
  f.state = { ...f.making, phase: 'recording' };
  f.updater.observe(f.state);
  assert.deepEqual(f.updater.shown(), { state: 'ready', version: '2.3.11' });
  assert.equal(f.seen.at(-1).waiting, undefined, 'Settings is told at once');
  // Work that ends changes nothing here: the restart itself is left to the idle check.
  f.state = f.making;
  assert.equal(f.updater.installNow(), false);
  f.state = f.done;
  f.updater.observe(f.state);
  assert.equal(f.quits, 0, 'never quits from a state change');
  assert.equal(f.updater.shown().waiting, true);
  await f.updater.whenIdle();
  assert.equal(f.quits, 1);
  // Record.md hands each engine state to the updater.
  const main = fs.readFileSync(path.join(__dirname, '..', 'main', 'index.js'), 'utf8');
  assert.match(main, /engine\.onState\(\(state\) => updater\.observe\(state\)\)/);
});

signedAppTest('Check for updates reports up to date, a failed check, and a Record.md that cannot update itself', async (t) => {
  const s = await setup(t);
  const current = make(s, { version: '2.3.11' });
  await current.checkNow();
  assert.equal(current.shown().state, 'current');
  assert.equal(typeof current.shown().checkedAt, 'number');

  const offline = make(s, { feedUrl: `${s.base}/missing.json` });
  await offline.checkNow();
  assert.equal(offline.shown().state, 'failed');
  // A background check that fails changes nothing that is shown.
  const quiet = make(s, { feedUrl: `${s.base}/missing.json` });
  await quiet.check();
  assert.equal(quiet.shown().state, 'idle');

  const fromDisk = make(s, { appPath: '/Volumes/Bloom/Record.md.app' });
  await fromDisk.checkNow();
  assert.equal(fromDisk.shown().state, 'unavailable');
});

// Linux: the feed names the Debian package itself; the package's root-owned helper installs it
// through pkexec once Record.md has quit. Stand-ins play pkexec, dpkg-deb and Record.md.
// An update zip, as the publish script makes it: one file, alone at the top.
function zipOf(root, name, bytes) {
  const dir = fs.mkdtempSync(path.join(root, 'zip-'));
  fs.writeFileSync(path.join(dir, name), bytes);
  const zip = path.join(dir, 'out.zip');
  execFileSync('/usr/bin/zip', ['-j', '-X', '-q', zip, path.join(dir, name)]);
  return fs.readFileSync(zip);
}

async function linuxSetup(t, { fields = 'Package: record-md\nVersion: 2.4.1\nArchitecture: amd64', helperMode = 0o755, extraName = null, packageSha: given } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-linux-update-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appPath = path.join(root, 'opt', 'Record.md');
  fs.mkdirSync(path.join(appPath, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(appPath, 'resources', 'install-update'), '#!/bin/sh\n', { mode: helperMode });
  fs.chmodSync(path.join(appPath, 'resources', 'install-update'), helperMode);
  const calls = path.join(root, 'calls');
  const pkexec = path.join(root, 'pkexec');
  fs.writeFileSync(pkexec, `#!/bin/sh\necho "pkexec $*" >> "${calls}"\n`, { mode: 0o755 });
  const bloom = path.join(root, 'bloom');
  fs.writeFileSync(bloom, `#!/bin/sh\necho "reopened" >> "${calls}"\n`, { mode: 0o755 });
  const debBytes = Buffer.from('a stand-in Debian package');
  const sha = crypto.createHash('sha256').update(debBytes).digest('hex'); // the package's, for the helper
  const deb = zipOf(root, extraName || 'record.md-2.4.1-linux-x64.deb', debBytes);
  const zipSha = crypto.createHash('sha256').update(deb).digest('hex');
  const packageSha = given === undefined ? sha : given || undefined;
  const feed = (payload) => JSON.stringify(sign(payload));
  const base = await serve(t, {
    '/record.md-2.4.1-linux-x64.zip': deb,
    get '/latest-linux.json'() {
      return feed({
        version: '2.4.1',
        platform: 'linux',
        files: { x64: { url: `${base}/record.md-2.4.1-linux-x64.zip`, sha256: zipSha, size: deb.length, ...(packageSha === undefined ? {} : { packageSha256: packageSha }) } },
      });
    },
    get '/mac-feed.json'() {
      return feed({ version: '2.4.1', files: { x64: { url: `${base}/record.md-2.4.1-linux-x64.zip`, sha256: zipSha, size: deb.length } } });
    },
  });
  const updater = (extra = {}) =>
    createUpdater({
      version: '2.4.0',
      platform: 'linux',
      arch: 'x64',
      appPath,
      updatesDir: path.join(root, 'updates'),
      getState: () => ({ phase: 'idle', pending: [], recordings: [] }),
      feedUrl: `${base}/latest-linux.json`,
      publicKey,
      pkexecPath: pkexec,
      execPath: bloom,
      rootUid: process.getuid(),
      debFields: async () => fields,
      pythonPath: '/usr/bin/python3',
      ...extra,
    });
  return { root, appPath, calls, sha, base, updater };
}

test('Linux: a signed package goes in through the helper and pkexec once Record.md has quit, then Record.md reopens', async (t) => {
  const s = await linuxSetup(t);
  // Record.md has already exited when the script looks.
  const gone = spawn(process.execPath, ['-e', '']);
  await new Promise((r) => gone.on('exit', r));
  const updater = s.updater({ pid: gone.pid });
  await updater.check({ manual: true });
  assert.deepEqual(updater.shown(), { state: 'ready', version: '2.4.1' });
  assert.equal(await updater.applyOnQuit({ reopen: true }), true);
  const result = path.join(s.root, 'updates', '2.4.1', 'result');
  await waitFor(() => fs.existsSync(result) && fs.existsSync(s.calls) && fs.readFileSync(s.calls, 'utf8').includes('reopened'));
  assert.equal(fs.readFileSync(result, 'utf8').trim(), 'installed');
  const [pk] = fs.readFileSync(s.calls, 'utf8').trim().split('\n');
  assert.equal(
    pk,
    `pkexec ${path.join(s.appPath, 'resources', 'install-update')} ${path.join(s.root, 'updates', '2.4.1', 'unpacked', 'record.md-2.4.1-linux-x64.deb')} ${path.join(s.root, 'updates', '2.4.1', 'feed.json')}`,
  );
  // The helper is given the signed feed itself, never a hash it would have to take on trust.
  const given = JSON.parse(fs.readFileSync(path.join(s.root, 'updates', '2.4.1', 'feed.json'), 'utf8'));
  assert.deepEqual(Object.keys(given).sort(), ['payload', 'signature']);
  const payload = verifiedPayload(given, publicKey, 'linux');
  assert.equal(payload.version, '2.4.1');
  assert.equal(payload.files.x64.packageSha256, s.sha);
});

test('Linux: a ready update does not ask Record.md to quit while a download is being saved', async (t) => {
  const s = await linuxSetup(t);
  let downloading = true;
  let quits = 0;
  const updater = s.updater({
    systemIdleSeconds: () => 3600,
    inUse: () => downloading,
    quit: () => quits++,
  });
  await updater.check({ manual: true });
  assert.equal(updater.shown().state, 'ready');
  await updater.whenIdle();
  assert.equal(quits, 0, 'the download is still being saved');
  downloading = false;
  await updater.whenIdle();
  assert.equal(quits, 1);
});

test('Linux: no update without a safe helper, and never a package that is not this Record.md', async (t) => {
  const open = await linuxSetup(t, { helperMode: 0o775 });
  const writable = open.updater();
  await writable.check({ manual: true });
  assert.equal(writable.shown().state, 'unavailable', 'a helper others can write is not run as root');

  for (const fields of [
    'Package: call-md\nVersion: 2.4.1\nArchitecture: amd64',
    'Package: record-md\nVersion: 2.4.2\nArchitecture: amd64',
    'Package: record-md\nVersion: 2.4.1\nArchitecture: arm64',
  ]) {
    const s = await linuxSetup(t, { fields });
    const updater = s.updater();
    await updater.check({ manual: true });
    assert.equal(updater.shown().state, 'failed', fields);
  }
  // A zip holding anything but this version's package is refused.
  const other = await linuxSetup(t, { extraName: 'record.md-2.4.0-linux-x64.deb' });
  const wrong = other.updater();
  await wrong.check({ manual: true });
  assert.equal(wrong.shown().state, 'failed', 'a zip with another file in it');
  // The Mac's feed: Linux does not take it.
  const s = await linuxSetup(t);
  const macFeed = s.updater({ feedUrl: `${s.base}/mac-feed.json` });
  await macFeed.check({ manual: true });
  assert.equal(macFeed.shown().state, 'failed');
});

test('a feed names its platform: a Mac feed without one is refused too', () => {
  const payload = { version: '2.4.1', files: { arm64: file() } };
  assert.equal(verifiedPayload(signAsIs(payload), publicKey), null);
  assert.ok(verifiedPayload(sign({ ...payload, platform: 'darwin-2' }), publicKey));
  assert.equal(verifiedPayload(sign({ ...payload, platform: 'darwin' }), publicKey), null);
  assert.equal(verifiedPayload(sign({ ...payload, platform: 'linux' }), publicKey), null);
  assert.equal(verifiedPayload(sign({ ...payload, platform: 'linux' }), publicKey, 'linux'), null, 'Linux needs the package hash');
  const linux = { version: '2.4.1', platform: 'linux', files: { x64: { ...file(), packageSha256: 'a'.repeat(64) } } };
  assert.ok(verifiedPayload(sign(linux), publicKey, 'linux'));
  const mac = sign({ ...linux, platform: 'darwin-2' });
  for (const system of ['win32', 'linux'])
    assert.equal(verifiedPayload(mac, publicKey, system), null);
  assert.equal(verifiedPayload(signAsIs(payload), publicKey, 'linux'), null);
  assert.equal(verifiedPayload(sign(payload), publicKey, 'linux'), null);
});

test('Windows: the signed installer is downloaded and checked, only for Record.md installed by its installer', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-win-update-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appPath = path.join(root, 'Programs', 'Record.md');
  fs.mkdirSync(appPath, { recursive: true });
  const exe = Buffer.from('a stand-in installer');
  const zip = zipOf(root, 'record.md-2.4.91-win-x64.exe', exe);
  const base = await serve(t, {
    '/record.md-2.4.91-win-x64.zip': zip,
    get '/latest-win.json'() {
      return JSON.stringify(
        sign({
          version: '2.4.91',
          platform: 'win32',
          files: { x64: { url: `${base}/record.md-2.4.91-win-x64.zip`, sha256: crypto.createHash('sha256').update(zip).digest('hex'), size: zip.length } },
        }),
      );
    },
  });
  const updater = () =>
    createUpdater({
      version: '2.4.90',
      platform: 'win32',
      arch: 'x64',
      appPath,
      updatesDir: path.join(root, 'updates'),
      getState: () => ({ phase: 'idle', pending: [], recordings: [] }),
      feedUrl: `${base}/latest-win.json`,
      publicKey,
      tarPath: '/usr/bin/tar', // reads zips, as Windows' own tar.exe does
    });
  // A copy run from somewhere else has no uninstaller beside it: it does not update itself.
  const loose = updater();
  await loose.check({ manual: true });
  assert.equal(loose.shown().state, 'unavailable');
  fs.writeFileSync(path.join(appPath, 'Uninstall Record.md.exe'), '');
  const installed = updater();
  await installed.check({ manual: true });
  assert.deepEqual(installed.shown(), { state: 'ready', version: '2.4.91' });
  assert.deepEqual(fs.readFileSync(path.join(root, 'updates', '2.4.91', 'unpacked', 'record.md-2.4.91-win-x64.exe')), exe);
  assert.equal(installed.hasUpdate(), true);
});

test('Linux: a cancelled password prompt is not a failure; the update is offered again, and two real failures still skip it', async (t) => {
  const s = await linuxSetup(t);
  const dir = path.join(s.root, 'updates', '2.4.1');
  const relaunch = async (result) => {
    fs.mkdirSync(dir, { recursive: true });
    if (result) fs.writeFileSync(path.join(dir, 'result'), `${result}\n`);
    const updater = s.updater();
    updater.tidy();
    await updater.check({ manual: true });
    return updater.shown().state;
  };
  for (let i = 0; i < 3; i++) assert.equal(await relaunch('cancelled'), 'ready', `cancel ${i + 1}`);
  const counts = () => JSON.parse(fs.readFileSync(path.join(s.root, 'updates', 'failures.json'), 'utf8'));
  assert.equal(counts()['2.4.1'] || 0, 0);
  assert.equal(await relaunch('failed-1'), 'ready');
  assert.equal(counts()['2.4.1'], 1);
  // The second real failure: the version is left for a newer one.
  assert.equal(await relaunch('failed-1'), 'current');
  assert.equal(counts()['2.4.1'], 2);
});

test('Linux: the package must match the SHA-256 the feed signed, and a feed without one is not used', async (t) => {
  const missing = await linuxSetup(t, { packageSha: null });
  const a = missing.updater();
  await a.check({ manual: true });
  assert.notEqual(a.shown().state, 'ready', 'no signed package hash, no update');
  const wrong = await linuxSetup(t, { packageSha: 'f'.repeat(64) });
  const gone = spawn(process.execPath, ['-e', '']);
  await new Promise((r) => gone.on('exit', r));
  const b = wrong.updater({ pid: gone.pid });
  await b.check({ manual: true });
  assert.equal(await b.applyOnQuit({ reopen: false }), false, 'a package other than the signed one is not installed');
  assert.equal(fs.existsSync(wrong.calls), false);
});

test('Windows: an install that was started but left Record.md on its old version counts as a failure', async (t) => {
  const s = await linuxSetup(t); // the bookkeeping is the same on every system
  const dir = path.join(s.root, 'updates', '2.4.1');
  const counts = () => JSON.parse(fs.readFileSync(path.join(s.root, 'updates', 'failures.json'), 'utf8'));
  for (const expected of [1, 2]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'attempt'), '2.4.1');
    // Long enough ago that its waiter is no longer running.
    const then = new Date(Date.now() - 60 * 60 * 1000);
    fs.utimesSync(path.join(dir, 'attempt'), then, then);
    s.updater().tidy();
    assert.equal(counts()['2.4.1'], expected);
    assert.equal(fs.existsSync(path.join(dir, 'attempt')), false);
  }
  assert.equal(fs.existsSync(dir), false, 'given up on after the second');
});

for (const manual of [false, true]) {
  test(`${manual ? 'Restart to update' : 'Idle update'} waits for a failed library save and retries once per poll`, async (t) => {
    const { createFixture } = require('./helpers/fixture');
    const { SAVE_FAILED } = require('../engine/videodb/cache');
    let writable = false;
    const writes = [];
    const cache = {
      load: () => [],
      save(scope, records) {
        writes.push(records[0].title);
        if (!writable) throw new Error('disk full');
      },
    };
    const s = await linuxSetup(t);
    const f = createFixture({ cache, saveDelayMs: 60000 });
    t.after(() => f.engine.dispose());
    const updater = s.updater({
      getState: () => f.engine.getState(),
      systemIdleSeconds: () => manual ? 0 : 120,
      flushLibraries: () => f.engine.flush({ notify: true }),
      quit: () => writes.push('quit'),
    });
    await updater.check();
    await f.command('signIn', { key: 'synthetic-key' });
    f.remote.set('old', { id: 'old', title: 'Saved title', duration: 5, streamUrl: 'https://stream.example/old.m3u8' });
    await f.command('refresh');
    if (manual) assert.equal(updater.installNow(), false);
    else await updater.whenIdle();
    assert.deepEqual(writes, ['Saved title']);
    assert.equal(f.engine.getState().notice, SAVE_FAILED);
    assert.equal(updater.shown().waiting, undefined, 'a save failure is not busy work');
    await updater.whenIdle();
    assert.deepEqual(writes, ['Saved title', 'Saved title']);
    writable = true;
    await updater.whenIdle();
    await updater.whenIdle();
    assert.deepEqual(writes, ['Saved title', 'Saved title', 'Saved title', 'quit']);
  });
}

test('ordinary Quit shares a pending idle unpack and never inherits its relaunch', async (t) => {
  const s = await linuxSetup(t);
  let checks = 0, quits = 0;
  const launches = [];
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const updater = s.updater({
    systemIdleSeconds: () => 120,
    quit: () => quits++,
    debFields: async () => {
      if (++checks === 2) {
        entered.resolve();
        await release.promise;
      }
      return 'record-md\n2.4.1\namd64';
    },
    spawnImpl: (_, args) => {
      launches.push(args.at(-2));
      return { on() {}, unref() {} };
    },
  });
  await updater.check();
  assert.ok(updater.hasUpdate());
  const poll = updater.whenIdle();
  await entered.promise;
  const applying = updater.applyOnQuit();
  release.resolve();
  await poll;
  assert.equal(await applying, false);
  assert.equal(checks, 2, 'one staging unpack and one shared recheck');
  assert.deepEqual(launches, ['0']);
  assert.equal(quits, 0);
});

test('ordinary shutdown stops the idle quit even before the installer is called', async (t) => {
  const s = await linuxSetup(t);
  let closing = false, quits = 0;
  const updater = s.updater({
    systemIdleSeconds: () => 120,
    closing: () => closing,
    quit: () => quits++,
  });
  await updater.check();
  const poll = updater.whenIdle();
  closing = true;
  await poll;
  assert.equal(updater.installNow(), false);
  assert.equal(quits, 0);
});

test('a failed idle recheck lets Settings check again and the next poll quit', async (t) => {
  const s = await linuxSetup(t);
  let quits = 0;
  const updater = s.updater({ systemIdleSeconds: () => 120, quit: () => quits++ });
  await updater.check();
  fs.writeFileSync(path.join(s.root, 'updates', '2.4.1', 'update.zip'), 'damaged');
  await updater.whenIdle();
  assert.deepEqual(updater.shown(), { state: 'failed' });
  assert.equal(quits, 0);
  await updater.checkNow();
  assert.equal(updater.shown().state, 'ready');
  await updater.whenIdle();
  assert.equal(quits, 1);
});

test('a newly discovered remote video keeps a requested restart, a short local capture cancels it', async (t) => {
  const { createFixture } = require('./helpers/fixture');
  const s = await linuxSetup(t);
  const f = createFixture();
  t.after(() => f.engine.dispose());
  await f.command('signIn', { key: 'synthetic-key' });
  let busy = true, quits = 0;
  const updater = s.updater({
    getState: () => f.engine.getState(),
    inUse: () => busy,
    quit: () => quits++,
  });
  f.engine.onState((state) => updater.observe(state));
  await updater.check();
  updater.installNow();
  f.remote.set('old', { id: 'old', title: 'Old', duration: 5, streamUrl: 'https://stream.example/old.m3u8' });
  await f.command('refresh');
  assert.equal(f.engine.getState().recordings[0].id, 'old');
  assert.equal(updater.shown().waiting, true);
  await f.command('start');
  assert.equal(f.engine.getState().phase, 'recording');
  await f.command('discardRecording');
  assert.equal(updater.shown().waiting, undefined);
  busy = false;
  await updater.whenIdle();
  assert.equal(quits, 0);
});

test('a requested restart retries the save without repeating verification or claiming work is busy', async (t) => {
  const s = await linuxSetup(t);
  let busy = true, writable = false, checks = 0, quits = 0;
  const updater = s.updater({
    inUse: () => busy,
    systemIdleSeconds: () => 0,
    flushLibraries: () => writable,
    quit: () => quits++,
    debFields: async () => {
      checks++;
      return 'record-md\n2.4.1\namd64';
    },
    spawnImpl: () => ({ on() {}, unref() {} }),
  });
  await updater.check();
  updater.installNow();
  assert.equal(updater.shown().waiting, true);
  busy = false;
  await updater.whenIdle();
  await updater.whenIdle();
  await updater.whenIdle();
  assert.equal(checks, 2, 'stage and one idle verification');
  assert.equal(quits, 0);
  assert.deepEqual(updater.shown(), { state: 'ready', version: '2.4.1' });
  writable = true;
  await updater.whenIdle();
  assert.equal(quits, 1);
  assert.equal(await updater.applyOnQuit(), true);
  assert.equal(checks, 3, 'install verifies afresh');
});

for (const confirm of [false, true]) {
  test(`Restart is available immediately after ${confirm ? 'shutdown fails' : 'Keep Open'}`, async (t) => {
    const { createLifecycle } = require('../main/lifecycle');
    const s = await linuxSetup(t);
    let quits = 0;
    const updater = s.updater({
      quit: () => {
        quits++;
        lifecycle.beforeQuit({ preventDefault() {} });
      },
    });
    const lifecycle = createLifecycle({
      getUpdater: () => updater,
      getEngine: () => ({
        getState: () => ({ phase: 'recording', recordings: [] }),
        async shutdown() { throw new Error('busy'); },
      }),
      dialog: { showMessageBoxSync: () => Number(confirm), showMessageBox() {} },
    });
    await updater.check();
    assert.equal(updater.installNow(), true);
    await new Promise(setImmediate);
    assert.equal(updater.installNow(), true);
    assert.equal(quits, 2);
  });
}

test('Restart to update waits for a finished version to be saved, then goes ahead', async (t) => {
  const { createFixture } = require('./helpers/fixture');
  const { createRecordingCache } = require('../engine/videodb/cache');
  const cache = createRecordingCache();
  const video = { id: 'original', title: 'Demo', duration: 5, streamUrl: 'https://stream.example/demo.m3u8' };
  const f = createFixture({ cache, records: [video], saveDelayMs: 60000 });
  t.after(() => f.engine.dispose());
  await f.command('signInWithBrowser');
  const s = await linuxSetup(t);
  let quits = 0;
  const updater = s.updater({
    getState: () => f.engine.getState(),
    flushLibraries: () => f.engine.flush({ notify: true }),
    quit: () => quits++,
  });
  await updater.check();
  const save = cache.save;
  cache.save = () => { throw new Error(); };
  const { id } = f.engine.getState().recordings[0];
  await f.command('makeVersion', { id, silences: false, subtitles: false, title: true, chapters: false });
  assert.equal(updater.installNow(), false);
  await updater.whenIdle();
  assert.equal(quits, 0);
  cache.save = save;
  await updater.whenIdle();
  assert.equal(quits, 1);
  assert.equal(cache.load(f.scopeId)[0].versions.length, 1);
  assert.equal(f.calls.filter(([name]) => name === 'makeVersion').length, 1);
});
