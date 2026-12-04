// Bloom is now Record.md: Bloom offers Record.md once its signed feed is published, then
// downloads and checks it as it checks its own updates, puts it beside Bloom, opens it,
// moves itself to the Trash and quits. Everything happens in a temporary folder with
// stand-in apps; nothing is opened, trashed or quit for real.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createRecordMdMove } = require('../main/record-md');
const { verifiedPayload, requirementFor } = require('../main/updater');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519'); // a test key only
// Stand-ins never carry the real identities: macOS registers any app it finds.
const RECORD_MD_ID = 'com.videodb.record-md.move-test';
const BLOOM_ID = 'com.videodb.bloom.move-test';
const sign = (payload, key = privateKey) => {
  const text = JSON.stringify(payload);
  return {
    payload: text,
    signature: crypto.sign(null, Buffer.from(text), key).toString('base64'),
  };
};

test('Record.md’s feed is believed only with https files on artifacts.videodb.io', () => {
  const hosts = ['artifacts.videodb.io'];
  const file = (url) => ({ url, sha256: 'a'.repeat(64), size: 10 });
  const feed = (url) =>
    sign({ version: '3.0.0', platform: 'darwin', files: { arm64: file(url) } });
  assert.ok(
    verifiedPayload(
      feed('https://artifacts.videodb.io/record.md/v3.0.0/a.zip'),
      publicKey,
      'darwin',
      { hosts },
    ),
  );
  assert.equal(
    verifiedPayload(feed('https://evil.example/a.zip'), publicKey, 'darwin', {
      hosts,
    }),
    null,
  );
  assert.equal(
    verifiedPayload(
      feed('http://artifacts.videodb.io/a.zip'),
      publicKey,
      'darwin',
      { hosts },
    ),
    null,
  );
  // Without a host list (Bloom's own feed), any https host is as before.
  assert.ok(verifiedPayload(feed('https://evil.example/a.zip'), publicKey));
});

test('Record.md is checked against Bloom’s certificate under its own identifier', () => {
  const bloom =
    'identifier "com.videodb.bloom" and certificate root = H"e1f5de852d30e8a73d78851f2008cac582f3fdf0"';
  assert.equal(
    requirementFor(bloom, 'com.videodb.record-md'),
    'identifier "com.videodb.record-md" and certificate root = H"e1f5de852d30e8a73d78851f2008cac582f3fdf0"',
  );
  assert.equal(requirementFor('certificate root = H"00"', 'x'), null);
  assert.equal(
    requirementFor('identifier "a" or identifier "b" and certificate root = H"00"', 'x'),
    null,
  );
});

// A stand-in app: a bundle id and version, signed ad hoc.
function fakeApp(where, { name, id, version, marker }) {
  const app = path.join(where, name);
  const exe = name.replace(/\.app$/, '');
  fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
  fs.writeFileSync(
    path.join(app, 'Contents', 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${id}</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleExecutable</key><string>${exe}</string>
<key>CFBundlePackageType</key><string>APPL</string></dict></plist>`,
  );
  fs.writeFileSync(path.join(app, 'Contents', 'MacOS', exe), '#!/bin/sh\nexit 0\n', {
    mode: 0o755,
  });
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
    if (typeof body === 'number') return res.writeHead(body).end();
    if (body === undefined) return res.writeHead(404).end();
    res.writeHead(200).end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

// Bloom 2.4.1 in a stand-in Applications folder, and Record.md 3.0.0 published as its
// release step zips it. `build` changes what goes in the zip; `zipBytes` what is served.
async function setup(t, { build, zipBytes, feedKey, version = '3.0.0' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bloom-record-md-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const apps = path.join(root, 'Applications');
  fs.mkdirSync(apps);
  const bloom = fakeApp(apps, {
    name: 'Bloom.app',
    id: BLOOM_ID,
    version: '2.4.1',
  });
  const release = path.join(root, 'release');
  fs.mkdirSync(release);
  const contents = path.join(release, 'contents');
  fs.mkdirSync(contents);
  if (build) build(contents);
  else
    fakeApp(contents, {
      name: 'Record.md.app',
      id: RECORD_MD_ID,
      version,
      marker: 'record-md',
    });
  const zip = path.join(release, 'record.md.zip');
  execFileSync('/usr/bin/ditto', ['-c', '-k', contents, zip]);
  const bytes = fs.readFileSync(zip);
  const served = zipBytes ? zipBytes(bytes) : bytes;
  const requests = [];
  const routes = {
    '/record.md.zip': served,
    get '/latest-mac.json'() {
      return JSON.stringify(
        sign(
          {
            version,
            platform: 'darwin',
            files: {
              arm64: {
                url: `${base}/record.md.zip`,
                sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
                size: bytes.length,
              },
            },
          },
          feedKey,
        ),
      );
    },
  };
  const base = await serve(t, routes);
  const calls = [];
  const make = (extra = {}) =>
    createRecordMdMove({
      appPath: bloom,
      updatesDir: path.join(root, 'updates'),
      applicationsDir: path.join(root, 'elsewhere'),
      getState: () => ({ phase: 'idle', pending: [], recordings: [] }),
      fetchImpl: (url, options) => {
        requests.push(new URL(url).pathname);
        return fetch(url, options);
      },
      arch: 'arm64',
      feedUrl: `${base}/latest-mac.json`,
      publicKey,
      bundleId: RECORD_MD_ID,
      openApp: async (app) => calls.push(['open', app]),
      trash: async (item) => {
        calls.push(['trash', item]);
        fs.rmSync(item, { recursive: true, force: true });
      },
      quit: () => calls.push(['quit']),
      announce: () => calls.push(['announce']),
      ...extra,
    });
  return { root, apps, bloom, base, routes, calls, requests, make };
}

const finished = async (move, s) => {
  const until = Date.now() + 20000;
  while (
    !s.calls.some(([name]) => name === 'quit') &&
    move.shown()?.state !== 'failed'
  ) {
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
};

const macTest = process.platform === 'darwin' ? test : test.skip;

macTest('feed not there yet: no card, no notification, and Install does nothing', async (t) => {
  const s = await setup(t);
  for (const answer of [403, 404]) {
    s.routes['/missing.json'] = answer;
    const move = s.make({ feedUrl: `${s.base}/missing.json` });
    await move.check();
    assert.equal(move.shown(), null, `answered ${answer}`);
    assert.equal(move.install(), false);
  }
  const offline = s.make({
    fetchImpl: () => Promise.reject(new Error('offline')),
  });
  await offline.check();
  assert.equal(offline.shown(), null, 'no network');
  // A feed signed with another key is not Record.md's.
  const other = crypto.generateKeyPairSync('ed25519').publicKey;
  const forged = s.make({ publicKey: other });
  await forged.check();
  assert.equal(forged.shown(), null, 'not signed with the release key');
  // No build for this Mac.
  const intel = s.make({ arch: 'x64' });
  await intel.check();
  assert.equal(intel.shown(), null, 'no build for this Mac');
  assert.deepEqual(s.calls, [], 'nothing announced, opened, trashed or quit');
});

macTest('once the feed is published: one notification and a card; Later hides it until Bloom next opens', async (t) => {
  const s = await setup(t);
  const move = s.make();
  await move.check();
  await move.check();
  assert.deepEqual(move.shown(), { state: 'offered' });
  assert.deepEqual(s.calls, [['announce']], 'announced once');
  move.later();
  assert.equal(move.shown(), null);
  await move.check();
  assert.equal(move.shown(), null, 'still hidden');
  const next = s.make(); // the next launch
  await next.check();
  assert.deepEqual(next.shown(), { state: 'offered' });
});

macTest('Install Record.md: downloaded, checked, put beside Bloom, opened; Bloom goes to the Trash and quits', async (t) => {
  const s = await setup(t);
  const move = s.make();
  await move.check();
  assert.equal(move.install(), true);
  assert.deepEqual(move.shown(), { state: 'installing' });
  await finished(move, s);
  const target = path.join(s.apps, 'Record.md.app');
  assert.deepEqual(s.calls, [
    ['announce'],
    ['open', target],
    ['trash', s.bloom],
    ['quit'],
  ]);
  assert.ok(fs.existsSync(path.join(target, 'Contents', 'Resources', 'record-md')));
  assert.equal(fs.existsSync(s.bloom), false);
  assert.equal(
    fs.existsSync(path.join(s.root, 'updates', 'record-md')),
    false,
    'nothing left in the updates folder',
  );
});

macTest('a Record.md already there, this version or newer, is opened rather than downloaded again', async (t) => {
  const s = await setup(t);
  fakeApp(s.apps, {
    name: 'Record.md.app',
    id: RECORD_MD_ID,
    version: '3.0.1',
    marker: 'installed-earlier',
  });
  const move = s.make();
  await move.check();
  move.install();
  await finished(move, s);
  assert.ok(!s.requests.includes('/record.md.zip'), 'not downloaded');
  assert.ok(
    fs.existsSync(
      path.join(s.apps, 'Record.md.app', 'Contents', 'Resources', 'installed-earlier'),
    ),
  );
  assert.deepEqual(s.calls.at(-1), ['quit']);
});

macTest('an older Record.md there is replaced', async (t) => {
  const s = await setup(t);
  const old = fakeApp(s.apps, {
    name: 'Record.md.app',
    id: RECORD_MD_ID,
    version: '2.9.0',
  });
  const move = s.make();
  await move.check();
  move.install();
  await finished(move, s);
  assert.deepEqual(s.calls[1], ['trash', old]);
  assert.ok(fs.existsSync(path.join(old, 'Contents', 'Resources', 'record-md')));
  assert.deepEqual(s.calls.at(-1), ['quit']);
});

// Every refusal: Record.md is not installed, Bloom stays and is not trashed or quit, and the
// card says where to get Record.md.
async function refused(t, reason, options, extra) {
  const s = await setup(t, options);
  const logged = [];
  const move = s.make({ log: (line) => logged.push(line), ...extra });
  await move.check();
  assert.deepEqual(move.shown(), { state: 'offered' });
  move.install();
  await finished(move, s);
  assert.deepEqual(move.shown(), { state: 'failed' });
  assert.deepEqual(s.calls, [['announce']], 'nothing opened, trashed or quit');
  assert.ok(fs.existsSync(s.bloom), 'Bloom stays');
  assert.equal(fs.existsSync(path.join(s.apps, 'Record.md.app')), false);
  assert.match(logged.join('\n'), reason);
  return move;
}

macTest('refused: an app that is not Record.md', async (t) => {
  await refused(t, /is not Record.md/, {
    build: (dir) =>
      fakeApp(dir, { name: 'Record.md.app', id: 'com.example.other', version: '3.0.0' }),
  });
});

macTest('refused: a download that does not match the feed', async (t) => {
  await refused(t, /does not match the feed/, {
    zipBytes: (bytes) => Buffer.concat([bytes.subarray(0, -1), Buffer.from('x')]),
  });
});

macTest('refused: two apps in the zip', async (t) => {
  await refused(t, /no single Record.md.app/, {
    build: (dir) => {
      fakeApp(dir, { name: 'Record.md.app', id: RECORD_MD_ID, version: '3.0.0' });
      fakeApp(dir, { name: 'Other.app', id: RECORD_MD_ID, version: '3.0.0' });
    },
  });
});

macTest('refused: an app changed after it was signed', async (t) => {
  await refused(t, /codesign --verify --deep --strict/, {
    build: (dir) => {
      const app = fakeApp(dir, {
        name: 'Record.md.app',
        id: RECORD_MD_ID,
        version: '3.0.0',
      });
      fs.appendFileSync(path.join(app, 'Contents', 'MacOS', 'Record.md'), '# changed\n');
    },
  });
});

macTest('refused: an app not signed with Bloom’s certificate', async (t) => {
  // A Bloom signed with its own certificate: Record.md must be signed with the same one.
  // The stand-in is signed ad hoc, so it is not.
  const move = await refused(t, /-R=identifier "com\.videodb\.record-md\.move-test" and certificate root/, {}, {
    requirementOfApp: async () =>
      'identifier "com.videodb.bloom" and certificate root = H"e1f5de852d30e8a73d78851f2008cac582f3fdf0"',
  });
  move.later();
  assert.equal(move.shown(), null, 'Later hides the failure too');
});

macTest('while recording, Record.md waits and installs once the recording is done', async (t) => {
  const s = await setup(t);
  let state = { phase: 'recording', pending: [], recordings: [] };
  const move = s.make({ getState: () => state });
  await move.check();
  assert.equal(move.install(), false);
  assert.deepEqual(move.shown(), { state: 'waiting' });
  move.later();
  assert.deepEqual(move.shown(), { state: 'waiting' }, 'a waiting install is not hidden');
  state = { phase: 'idle', pending: [{ status: 'processing' }], recordings: [] };
  move.observe(state);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(move.shown(), { state: 'waiting' }, 'still being processed');
  state = { phase: 'idle', pending: [], recordings: [] };
  move.observe(state);
  await finished(move, s);
  assert.deepEqual(s.calls.at(-1), ['quit']);
});

test('the card says what is happening, with Install Record.md and Later only where they apply', async () => {
  const { recordMdCard } = await import('../ui/shared/record-md.js');
  const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.equal(recordMdCard({}), '', 'no card until Record.md is published');
  const offered = recordMdCard({ recordMd: { state: 'offered' } });
  assert.equal(
    text(offered),
    'Bloom is now Record.md Same recordings, new name and new features. Install it once; you’ll allow screen recording and the microphone again and sign in. Install Record.md Later',
  );
  assert.match(offered, /data-ui="install-record-md"/);
  assert.match(offered, /data-ui="later-record-md"/);
  const waiting = recordMdCard({ recordMd: { state: 'waiting' } });
  assert.match(text(waiting), /Record.md will install when this recording is done\.$/);
  assert.doesNotMatch(waiting, /<button/);
  const failed = recordMdCard({ recordMd: { state: 'failed' } });
  assert.match(
    text(failed),
    /Record.md could not be installed. Download it from artifacts.videodb.io\/record.md. Download Record.md Later$/,
  );
  assert.match(failed, /data-ui="download-record-md"/);
});
