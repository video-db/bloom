// The bridge to Apple signing: which signers a Mac update may have, signed stepping stones, the
// feed each system reads, and a Windows install that fails without leaving Record.md closed. Feeds are
// signed for real with a key made here; codesign and the Windows waiter are stand-ins, so nothing
// is signed, installed or opened.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  createUpdater,
  verifiedPayload,
  updateRequirement,
  developerIdRequirement,
  target,
  windowsOutcome,
  WIN_INSTALL_SCRIPT,
  FEED_URL,
  LINUX_FEED_URL,
  WIN_FEED_URL,
  feedOverride,
} = require('../main/updater');
const SIGNERS = require('../main/update-signers');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519'); // a test key only
const signAsIs = (payload, key = privateKey) => {
  const text = JSON.stringify(payload);
  return { payload: text, signature: crypto.sign(null, Buffer.from(text), key).toString('base64') };
};
// Every feed names its platform; the Mac's unless the payload says otherwise.
const sign = (payload, key) => signAsIs({ platform: 'darwin-2', ...payload }, key);
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const file = (extra) => ({ url: 'https://artifacts.example/r.zip', sha256: 'a'.repeat(64), size: 10, ...extra });
const both = (extra) => ({ arm64: file(extra), x64: file(extra) });

const ID = SIGNERS.bundleId;
const SHA1 = SIGNERS.releaseCertificateSha1.toLowerCase();
const TEAM = SIGNERS.developerIdTeam;
// What codesign states for an installed 3.0.1, and for an app signed with a Developer ID.
const RELEASE_DR = (id = ID, sha1 = SHA1) => `identifier "${id}" and certificate root = H"${sha1}"`;
const DEVELOPER_ID_DR = (id = ID, team = TEAM) =>
  `identifier "${id}" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = "${team}"`;
// The Developer ID requirement exactly as the bridge must apply it.
const DEV_REQ = (id, team = '24AGXWZ3H4') =>
  `identifier "${id}" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${team}"`;
const DEVELOPER_ID_REQUIREMENT = DEV_REQ(ID);

test('the signer config is the release certificate and VideoDB’s Apple team, as the release line approves', () => {
  assert.equal(SIGNERS.bundleId, 'com.videodb.record-md');
  assert.equal(SIGNERS.developerIdTeam, '24AGXWZ3H4');
  assert.match(SIGNERS.releaseCertificateSha1, /^[A-F0-9]{40}$/);
  const identity = require('../../build/release-identity.json');
  const line = require('../../package.json').version.split('.').slice(0, 2).join('.');
  assert.deepEqual(identity['3.0'].signingSha1, [SIGNERS.releaseCertificateSha1]);
  assert.deepEqual(identity[line].signingSha1, ['0F19B9C2117CEDAC309308BC49CAB7FCCC51A16A']);
  assert.equal(require('../../package.json').build.appId, SIGNERS.bundleId);
});

test('an installed release-signed copy accepts its own certificate or the Developer ID; nothing else is trusted', () => {
  assert.equal(developerIdRequirement(ID, TEAM), DEVELOPER_ID_REQUIREMENT);
  assert.equal(
    updateRequirement(RELEASE_DR()),
    `(${RELEASE_DR()}) or (${DEVELOPER_ID_REQUIREMENT})`,
  );
  // An installed Developer ID copy: the Developer ID alone, the old certificate no longer.
  assert.equal(updateRequirement(DEVELOPER_ID_DR()), DEVELOPER_ID_REQUIREMENT);
  assert.equal(updateRequirement(DEVELOPER_ID_DR().replace(`"${TEAM}"`, TEAM)), DEVELOPER_ID_REQUIREMENT);
  for (const installed of [
    null,
    undefined,
    '',
    'cdhash H"0123456789abcdef0123456789abcdef01234567"', // ad hoc
    RELEASE_DR(ID, 'b'.repeat(40)), // another certificate
    RELEASE_DR('com.example.other'),
    DEVELOPER_ID_DR(ID, 'ABCDE12345'), // another team
    DEVELOPER_ID_DR('com.example.other'),
    `${RELEASE_DR()} or anchor apple`, // more than Record.md's own
    'anchor apple generic',
  ])
    assert.equal(updateRequirement(installed), null, String(installed));
  // A config that is not one cannot widen it.
  assert.equal(updateRequirement(RELEASE_DR(), { ...SIGNERS, developerIdTeam: '' }), null);
  assert.equal(updateRequirement(RELEASE_DR(), { ...SIGNERS, releaseCertificateSha1: 'x' }), null);
});

// codesign as a function: the installed app's requirement, and whether the staged app meets a
// requirement. A staged signer satisfies a requirement when one of its alternatives is its own.
// The stand-ins say TEST_ID, so their signers are written for it.
const TEST_ID = 'com.videodb.record-md.updater-test';
const STAGED = {
  release: RELEASE_DR(TEST_ID),
  'developer-id': DEV_REQ(TEST_ID, TEAM),
  adhoc: null,
  'other-team': DEV_REQ(TEST_ID, 'ABCDE12345'),
  'other-id': DEV_REQ('com.example.other', TEAM),
  'other-certificate': RELEASE_DR(TEST_ID, 'c'.repeat(40)),
};
const INSTALLED = `designated => ${RELEASE_DR(TEST_ID)}`;
function fakeCodesign({ installed = INSTALLED, staged = 'release', seal = true } = {}) {
  const calls = [];
  const codesign = async (args) => {
    calls.push(args);
    if (args[0] === '-d') {
      const value = typeof installed === 'function' ? installed() : installed;
      if (value instanceof Error) throw value;
      return value;
    }
    if (!seal) throw new Error('a sealed resource is missing or invalid');
    const required = args.find((arg) => arg.startsWith('-R='));
    if (required) {
      const alternatives = required.slice(3).replace(/^\((.*)\)$/, '$1').split(') or (');
      if (!STAGED[staged] || !alternatives.includes(STAGED[staged]))
        throw new Error('test-requirement: code failed to satisfy specified code requirement(s)');
    }
    return '';
  };
  codesign.calls = calls;
  return codesign;
}

// An unsigned stand-in Record.md.app; codesign is never run on it.
function standIn(where, version) {
  const app = path.join(where, 'Record.md.app');
  fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
  fs.writeFileSync(
    path.join(app, 'Contents', 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.videodb.record-md.updater-test</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleExecutable</key><string>Record.md</string></dict></plist>`,
  );
  fs.writeFileSync(path.join(app, 'Contents', 'MacOS', 'Record.md'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return app;
}

// Serves signed feeds and zips from memory, and counts what is asked for.
function fakeFetch(routes) {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    const route = routes[url];
    if (route instanceof Error) throw route;
    if (route === undefined) return new Response(null, { status: 404 });
    if (route instanceof Response) return route.clone();
    return new Response(typeof route === 'string' || Buffer.isBuffer(route) ? route : JSON.stringify(route));
  };
  fetchImpl.asked = asked;
  return fetchImpl;
}

const MAC_FEED = 'https://feed.example/latest-mac.json';
function macSetup(t, { versions = ['2.3.11'] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-bridge-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'Applications'));
  const appPath = standIn(path.join(root, 'Applications'), '2.3.10');
  const zips = {};
  for (const version of versions) {
    const build = fs.mkdtempSync(path.join(root, 'build-'));
    const zip = path.join(root, `${version}.zip`);
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', standIn(build, version), zip]);
    const bytes = fs.readFileSync(zip);
    zips[version] = { bytes, entry: { url: `https://artifacts.example/${version}.zip`, sha256: sha256(bytes), size: bytes.length } };
  }
  const routes = {};
  for (const [version, { bytes }] of Object.entries(zips)) routes[`https://artifacts.example/${version}.zip`] = bytes;
  const make = (extra = {}) =>
    createUpdater({
      version: '2.3.10',
      appPath,
      updatesDir: path.join(root, 'updates'),
      getState: () => ({ phase: 'idle', pending: [], recordings: [] }),
      feedUrl: MAC_FEED,
      publicKey,
      arch: 'arm64',
      bundleId: 'com.videodb.record-md.updater-test',
      macVersion: () => '15.0',
      ...extra,
    });
  return { root, appPath, zips, routes, make };
}
const macOnly = { skip: process.platform !== 'darwin' && 'Requires macOS ditto and plutil' };

test('Mac: an update signed with the release certificate or VideoDB’s Developer ID is ready, checked against both', macOnly, async (t) => {
  for (const staged of ['release', 'developer-id']) {
    const s = macSetup(t);
    s.routes[MAC_FEED] = sign({ version: '2.3.11', files: { arm64: s.zips['2.3.11'].entry } });
    const codesign = fakeCodesign({ staged });
    const updater = s.make({ codesign, fetchImpl: fakeFetch(s.routes) });
    await updater.checkNow();
    assert.deepEqual(updater.shown(), { state: 'ready', version: '2.3.11' }, staged);
    const app = path.join(s.root, 'updates', '2.3.11', 'unpacked', 'Record.md.app');
    // The strict deep seal, then the signer, with Record.md's identifier in each alternative.
    assert.deepEqual(codesign.calls.slice(-3), [
      ['--verify', '--deep', '--strict', app],
      ['-d', '-r-', s.appPath],
      ['--verify', '--deep', '--strict', `-R=(${RELEASE_DR(TEST_ID)}) or (${DEV_REQ(TEST_ID, TEAM)})`, app],
    ]);
  }
});

test('Mac: ad hoc, another team, another identifier, another certificate or a broken seal is refused, logged and not downloaded again', macOnly, async (t) => {
  for (const [staged, seal] of [['adhoc', true], ['other-team', true], ['other-id', true], ['other-certificate', true], ['release', false]]) {
    const s = macSetup(t);
    s.routes[MAC_FEED] = sign({ version: '2.3.11', files: { arm64: s.zips['2.3.11'].entry } });
    const fetchImpl = fakeFetch(s.routes);
    const logs = [];
    const updater = s.make({
      codesign: fakeCodesign({ staged, seal }),
      fetchImpl,
      log: (line) => logs.push(line),
    });
    await updater.checkNow();
    assert.equal(updater.shown().state, 'failed', staged);
    assert.equal(updater.hasUpdate(), false);
    await updater.checkNow();
    assert.equal(fetchImpl.asked.filter((url) => url.endsWith('.zip')).length, 1, `${staged}: the same bytes are not fetched again`);
    assert.equal(logs.length, 2);
    for (const line of logs) assert.match(line, /^update refused: /, staged);
    // Not a failed install: nothing is counted against the version.
    updater.tidy();
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.root, 'updates', 'failures.json'))), {});
  }
});

test('Mac: an installed copy that is ad hoc, has no requirement or one that cannot be read downloads nothing', macOnly, async (t) => {
  for (const installed of [
    'designated => cdhash H"0123456789abcdef0123456789abcdef01234567"',
    'Executable=/Applications/Record.md.app/Contents/MacOS/Record.md',
    '',
    new Error('code object is not signed at all'),
    `designated => ${RELEASE_DR(TEST_ID, 'd'.repeat(40))}`,
    `designated => ${DEVELOPER_ID_DR(TEST_ID, 'ABCDE12345')}`,
  ]) {
    const s = macSetup(t);
    s.routes[MAC_FEED] = sign({ version: '2.3.11', files: { arm64: s.zips['2.3.11'].entry } });
    const fetchImpl = fakeFetch(s.routes);
    const logs = [];
    const updater = s.make({ codesign: fakeCodesign({ installed }), fetchImpl, log: (line) => logs.push(line) });
    await updater.checkNow();
    assert.equal(updater.shown().state, 'failed', String(installed));
    assert.deepEqual(fetchImpl.asked, [MAC_FEED], 'nothing downloaded');
    assert.match(logs[0], /^update refused: the installed Record.md/);
  }
});

test('Mac: once installed with the Developer ID, the old certificate is no longer accepted', macOnly, async (t) => {
  for (const [staged, state] of [['developer-id', 'ready'], ['release', 'failed']]) {
    const s = macSetup(t);
    s.routes[MAC_FEED] = sign({ version: '2.3.11', files: { arm64: s.zips['2.3.11'].entry } });
    const codesign = fakeCodesign({ installed: `designated => ${DEVELOPER_ID_DR(TEST_ID)}`, staged });
    const updater = s.make({ codesign, fetchImpl: fakeFetch(s.routes) });
    await updater.checkNow();
    assert.equal(updater.shown().state, state, staged);
    assert.ok(codesign.calls.some((args) => args.includes(`-R=${DEV_REQ(TEST_ID, TEAM)}`)));
  }
});

test('Mac: the signer is checked again at install, and a change in between leaves the old app in place', macOnly, async (t) => {
  const s = macSetup(t);
  s.routes[MAC_FEED] = sign({ version: '2.3.11', files: { arm64: s.zips['2.3.11'].entry } });
  let installed = INSTALLED;
  const spawned = [];
  const updater = s.make({
    codesign: fakeCodesign({ installed: () => installed }),
    fetchImpl: fakeFetch(s.routes),
    spawnImpl: (...args) => spawned.push(args),
  });
  await updater.checkNow();
  assert.equal(updater.hasUpdate(), true);
  installed = 'designated => cdhash H"0123456789abcdef0123456789abcdef01234567"';
  assert.equal(await updater.applyOnQuit({ reopen: true }), false);
  assert.equal(updater.hasUpdate(), false);
  assert.deepEqual(spawned, []);
});

test('steps in a signed Mac feed are believed only when well formed', () => {
  const good = { version: '3.1.0', platform: 'darwin-2', files: both(), steps: [{ below: '3.0.3', version: '3.0.3', files: both() }] };
  assert.deepEqual(verifiedPayload(sign(good), publicKey), good);
  // Changed after signing: the signature covers the steps.
  const tampered = sign(good);
  tampered.payload = tampered.payload.replace('"below":"3.0.3"', '"below":"9.0.0"');
  assert.equal(verifiedPayload(tampered, publicKey), null);
  const step = (extra) => ({ below: '3.0.3', version: '3.0.3', files: both(), ...extra });
  for (const [why, steps] of [
    ['not a list', {}],
    ['not a step', [null]],
    ['a bad version', [step({ version: '3.0' })]],
    ['a bad below', [step({ below: 'latest' })]],
    ['no x64', [step({ files: { arm64: file() } })]],
    ['a bad file', [step({ files: both({ sha256: 'x' }) })]],
    ['plain http', [step({ files: both({ url: 'http://evil.example/z.zip' }) })]],
    ['a Linux package hash', [step({ files: both({ packageSha256: 'a'.repeat(64) }) })]],
    ['the feed’s own version', [step({ below: '3.1.0', version: '3.1.0' })]],
    ['beyond the feed', [step({ below: '3.2.0', version: '3.2.0' })]],
    ['leaves a copy still below', [step({ below: '3.0.5', version: '3.0.3' })]],
    ['the same version twice', [step(), step({ below: '3.0.2' })]],
    ['too many', Array.from({ length: 17 }, (_, i) => step({ below: `3.0.${i}`, version: `3.0.${i}` }))],
  ])
    assert.equal(verifiedPayload(sign({ ...good, steps }), publicKey), null, why);
  // Windows and Linux feeds carry no steps.
  const win = { version: '3.1.0', platform: 'win32', files: { x64: file() } };
  assert.ok(verifiedPayload(sign(win), publicKey, 'win32'));
  assert.equal(verifiedPayload(sign({ ...win, steps: good.steps }), publicKey, 'win32'), null);
  const linux = { version: '3.1.0', platform: 'linux', files: { x64: file({ packageSha256: 'b'.repeat(64) }) } };
  assert.equal(verifiedPayload(sign({ ...linux, steps: good.steps }), publicKey, 'linux'), null);
});

test('a copy below a step takes the lowest step newer than itself, and otherwise the newest', () => {
  const steps = [
    { below: '3.0.6', version: '3.0.6', files: { arm64: file({ size: 6 }), x64: file() } },
    { below: '3.0.3', version: '3.0.3', files: { arm64: file({ size: 3 }), x64: file() } },
  ];
  const feed = { version: '3.1.0', platform: 'darwin-2', files: both(), steps };
  const pick = (installed) => target(feed, installed);
  assert.deepEqual(pick('3.0.1').payload, { version: '3.0.3', platform: 'darwin-2', files: steps[1].files });
  assert.equal(pick('3.0.1').step, true);
  assert.equal(pick('3.0.3').payload.version, '3.0.6', 'equal to below: not below it');
  assert.equal(pick('3.0.5').payload.version, '3.0.6');
  assert.deepEqual(pick('3.0.6'), { payload: feed, step: false });
  assert.equal(pick('3.1.0').payload.version, '3.1.0');
  assert.deepEqual(target({ version: '3.1.0', files: both() }, '3.0.1').payload.version, '3.1.0');
});

test('Mac: an installed copy below a step downloads the step, not the newest', macOnly, async (t) => {
  const s = macSetup(t);
  s.routes[MAC_FEED] = sign({
    version: '2.3.12',
    files: { arm64: file({ url: 'https://artifacts.example/newest.zip' }), x64: file() },
    steps: [{ below: '2.3.11', version: '2.3.11', files: { arm64: s.zips['2.3.11'].entry, x64: file() } }],
  });
  const fetchImpl = fakeFetch(s.routes);
  const updater = s.make({ codesign: fakeCodesign(), fetchImpl });
  await updater.checkNow();
  assert.deepEqual(updater.shown(), { state: 'ready', version: '2.3.11' });
  assert.ok(!fetchImpl.asked.includes('https://artifacts.example/newest.zip'));
});

test('Mac: a step that failed twice is tried again a day later; any other version that did is left', macOnly, async (t) => {
  const day = 24 * 60 * 60 * 1000;
  for (const [asStep, failedAgo, state] of [[true, day / 2, 'current'], [true, day + 1, 'ready'], [false, day * 10, 'current']]) {
    const s = macSetup(t);
    const entry = s.zips['2.3.11'].entry;
    s.routes[MAC_FEED] = sign(
      asStep
        ? { version: '2.3.12', files: { arm64: file() }, steps: [{ below: '2.3.11', version: '2.3.11', files: { arm64: entry, x64: entry } }] }
        : { version: '2.3.11', files: { arm64: entry } },
    );
    const now = Date.now();
    fs.mkdirSync(path.join(s.root, 'updates'), { recursive: true });
    fs.writeFileSync(
      path.join(s.root, 'updates', 'failures.json'),
      JSON.stringify({ '2.3.11': 2, lastFailedAt: { '2.3.11': now - failedAgo } }),
    );
    const updater = s.make({
      codesign: fakeCodesign(),
      fetchImpl: fakeFetch(s.routes),
      now: () => now,
    });
    await updater.checkNow();
    assert.equal(updater.shown().state, state, `step ${asStep}, ${failedAgo} ms ago`);
  }
});

// Feeds: which address each system reads.
function placeableRoot(t, platform) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-feeds-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let appPath;
  const extra = {};
  if (platform === 'darwin') {
    fs.mkdirSync(path.join(root, 'Applications', 'Record.md.app'), { recursive: true });
    appPath = path.join(root, 'Applications', 'Record.md.app');
  } else if (platform === 'win32') {
    appPath = path.join(root, 'Record.md');
    fs.mkdirSync(appPath);
    fs.writeFileSync(path.join(appPath, 'Uninstall Record.md.exe'), '');
  } else {
    appPath = path.join(root, 'opt');
    fs.mkdirSync(path.join(appPath, 'resources'), { recursive: true });
    fs.writeFileSync(path.join(appPath, 'resources', 'install-update'), '', { mode: 0o755 });
    fs.chmodSync(path.join(appPath, 'resources', 'install-update'), 0o755);
    extra.pkexecPath = path.join(appPath, 'resources', 'install-update');
    extra.rootUid = process.getuid();
  }
  return { appPath, updatesDir: path.join(root, 'updates'), ...extra };
}
const current = (platform) =>
  sign({
    version: '3.1.0',
    ...(platform === 'darwin' ? {} : { platform }),
    files: { x64: file(platform === 'linux' ? { packageSha256: 'b'.repeat(64) } : {}) },
  });
async function feedsRead(t, routes, { platform = 'darwin', ...extra } = {}) {
  const fetchImpl = fakeFetch(routes);
  const logs = [];
  const updater = createUpdater({
    version: '3.1.0',
    platform,
    arch: 'x64',
    getState: () => ({ phase: 'idle' }),
    publicKey,
    fetchImpl,
    log: (line) => logs.push(line),
    feedUrl: extra.feedUrl,
    codesign: fakeCodesign({ installed: `designated => ${RELEASE_DR()}` }),
    ...placeableRoot(t, platform),
  });
  await updater.checkNow();
  return { asked: fetchImpl.asked, state: updater.shown().state, logs };
}

test('Mac downloads only from a feed marked darwin-2', async t => {
  const update = { version: '3.1.1', files: both() };
  for (const platform of ['darwin', undefined, 'win32', 'linux', 'other']) {
    const read = await feedsRead(t, { [FEED_URL]: signAsIs({ ...update, platform }) });
    assert.deepEqual(read.asked, [FEED_URL], String(platform));
    assert.equal(read.state, 'failed');
  }
  const read = await feedsRead(t, { [FEED_URL]: sign({ ...update, platform: 'darwin-2' }) });
  assert.deepEqual(read.asked, [FEED_URL, update.files.x64.url]);
});

test('each system reads its one feed, and an unpublished or bad feed fails the check without reading another', async (t) => {
  assert.equal(FEED_URL, 'https://artifacts.videodb.io/record.md/latest-mac.json');
  const mac = await feedsRead(t, { [FEED_URL]: current('darwin') });
  assert.deepEqual(mac, { asked: [FEED_URL], state: 'current', logs: [] });
  // Nothing falls back to another feed, even one that is published beside it.
  const other = crypto.generateKeyPairSync('ed25519').privateKey;
  const accessDenied = '<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>';
  for (const [why, answer] of [
    ['not published', new Response(null, { status: 404 })],
    ['the 403 the artifacts host answers for a missing file', new Response(accessDenied, { status: 403 })],
    ['a bad signature', sign({ version: '3.1.0', files: { x64: file() } }, other)],
    ['a server error', new Response('', { status: 500 })],
    ['a network error', new TypeError('fetch failed')],
    ['not JSON', 'not json'],
  ]) {
    const read = await feedsRead(t, { [FEED_URL]: answer, [FEED_URL.replace('latest-mac.json', 'latest-mac-v2.json')]: current('darwin') });
    assert.deepEqual(read.asked, [FEED_URL], why);
    assert.equal(read.state, 'failed', why);
  }
  // A feed set for testing is the only one read, and Windows and Linux read their own.
  const local = 'http://127.0.0.1:9/latest-mac.json';
  assert.deepEqual((await feedsRead(t, { [local]: current('darwin') }, { feedUrl: local })).asked, [local]);
  const absent = await feedsRead(t, {}, { feedUrl: local });
  assert.deepEqual(absent, { asked: [local], state: 'failed', logs: absent.logs });
  assert.deepEqual((await feedsRead(t, { [WIN_FEED_URL]: current('win32') }, { platform: 'win32' })).asked, [WIN_FEED_URL]);
  assert.deepEqual((await feedsRead(t, { [LINUX_FEED_URL]: current('linux') }, { platform: 'linux' })).asked, [LINUX_FEED_URL]);
});

test('what an earlier copy left in the updates folder is ignored: older folders go uncounted, the check carries on', async (t) => {
  for (const saved of [JSON.stringify({ '3.0.1': 2, '3.1.0': 2, '3.1.1': 1, lastFailedAt: { '3.0.1': 1, '3.1.1': 2 } }), '[]', 'null', '7', 'not json']) {
    const where = placeableRoot(t, 'linux');
    const updates = where.updatesDir;
    // A 3.0 copy's update folders: one that failed to go in, one half tried, a stray file and a folder of another kind.
    fs.mkdirSync(path.join(updates, '3.0.1', 'unpacked', 'Record.md.app'), { recursive: true });
    fs.writeFileSync(path.join(updates, '3.0.1', 'result'), 'failed-1\n');
    fs.mkdirSync(path.join(updates, '3.1.0'));
    fs.writeFileSync(path.join(updates, '3.1.0', 'attempt'), '3.1.0');
    fs.writeFileSync(path.join(updates, '3.1.0', 'update.zip'), 'old');
    fs.writeFileSync(path.join(updates, '3.0.0'), 'not a folder');
    fs.mkdirSync(path.join(updates, 'other'));
    fs.writeFileSync(path.join(updates, 'failures.json'), saved);
    const logs = [];
    const updater = createUpdater({
      version: '3.1.0',
      platform: 'linux',
      arch: 'x64',
      getState: () => ({ phase: 'idle' }),
      publicKey,
      fetchImpl: fakeFetch({ [LINUX_FEED_URL]: current('linux') }),
      log: (line) => logs.push(line),
      ...where,
    });
    updater.tidy();
    assert.deepEqual(fs.readdirSync(updates).sort(), ['failures.json', 'other'], saved);
    const counts = JSON.parse(fs.readFileSync(path.join(updates, 'failures.json'), 'utf8'));
    assert.deepEqual(counts, saved.startsWith('{') ? { '3.1.1': 1, lastFailedAt: { '3.1.1': 2 } } : {}, saved);
    assert.deepEqual(logs, [], saved);
    await updater.checkNow();
    assert.equal(updater.shown().state, 'current', saved);
  }
});

test('a packaged release ignores RECORD_MD_UPDATE_FEED; a run from source and a test build read it', async (t) => {
  const local = 'http://127.0.0.1:9/latest-mac.json';
  const env = { RECORD_MD_UPDATE_FEED: local };
  assert.equal(feedOverride({ packaged: true, testBuild: false, env }), undefined);
  assert.equal(feedOverride({ packaged: false, testBuild: false, env }), local);
  assert.equal(feedOverride({ packaged: true, testBuild: true, env }), local);
  assert.equal(feedOverride({ packaged: true, testBuild: true, env: {} }), undefined);
  assert.equal(feedOverride({ packaged: false, testBuild: false, env: { RECORD_MD_UPDATE_FEED: '' } }), undefined);
  // The updater no longer reads the variable itself: only what it is given.
  const saved = process.env.RECORD_MD_UPDATE_FEED;
  process.env.RECORD_MD_UPDATE_FEED = local;
  try {
    const read = await feedsRead(t, { [FEED_URL]: current('darwin'), [local]: current('darwin') });
    assert.deepEqual(read.asked, [FEED_URL]);
  } finally {
    if (saved === undefined) delete process.env.RECORD_MD_UPDATE_FEED;
    else process.env.RECORD_MD_UPDATE_FEED = saved;
  }
  // Only test builds are stamped, and the app reads that stamp (src/main/flags.js).
  const root = path.join(__dirname, '..', '..');
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  assert.equal(require(path.join(root, 'package.json')).recordMdTestBuild, undefined, 'the checkout is not a test build');
  assert.match(read('build/dist.js'), /release\.test \? \['--config\.extraMetadata\.recordMdTestBuild=true'\] : \[\]/);
  for (const file of ['build/linux.cjs', 'build/windows.cjs'])
    assert.match(read(file), /if \(release\.test\) pkg\.recordMdTestBuild = true;/, file);
  assert.match(read('src/main/flags.js'), /TEST_BUILD_FIELD = 'recordMdTestBuild'/);
  assert.match(read('src/main/index.js'), /feedUrl: flags\.updateFeed\(\)/);
});

// Windows: the waiter around the silent installer.
test('Windows: the waiter writes a failure, and opens Record.md when a restart was asked for and did not happen', () => {
  assert.deepEqual(windowsOutcome({ exitCode: 0, relaunch: true, runningAgain: true }), { result: 'installed', open: false });
  assert.deepEqual(windowsOutcome({ exitCode: 0, relaunch: false, runningAgain: false }), { result: 'installed', open: false });
  assert.deepEqual(windowsOutcome({ exitCode: 0, relaunch: true, runningAgain: false }), { result: 'failed-not-reopened', open: true });
  assert.deepEqual(windowsOutcome({ exitCode: 2, relaunch: true, runningAgain: false }), { result: 'failed-2', open: true });
  assert.deepEqual(windowsOutcome({ exitCode: 1, relaunch: false, runningAgain: false }), { result: 'failed-1', open: false });
  // The script makes the same decisions, with each value from the environment.
  const lines = WIN_INSTALL_SCRIPT.split('\r\n');
  assert.ok(!/[A-Z]:\\/.test(WIN_INSTALL_SCRIPT), 'no path in the script');
  assert.ok(lines.includes('"%RMD_UPDATE_INSTALLER%" %RMD_FLAGS%'));
  assert.ok(lines.includes('if not "%RMD_CODE%"=="0" goto failed'));
  const block = (label) => lines.slice(lines.indexOf(`:${label}`) + 1, lines.findIndex((l, i) => i > lines.indexOf(`:${label}`) && l === 'exit /b 0'));
  assert.deepEqual(block('installed'), ['>"%RMD_UPDATE_RESULT%" echo installed']);
  assert.deepEqual(block('notreopened'), ['>"%RMD_UPDATE_RESULT%" echo failed-not-reopened', 'start "" "%RMD_UPDATE_APP%"']);
  assert.deepEqual(block('failed'), ['>"%RMD_UPDATE_RESULT%" echo failed-%RMD_CODE%', 'if "%RMD_UPDATE_RELAUNCH%"=="1" start "" "%RMD_UPDATE_APP%"']);
  assert.ok(lines.some((l) => l.startsWith('if %RMD_WAITED% GEQ %RMD_UPDATE_WAIT% goto notreopened')));
});

test('Windows: the installer is started through a detached waiter, with its paths in the environment', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-win-wait-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appPath = path.join(root, 'Programs', 'Record.md');
  fs.mkdirSync(appPath, { recursive: true });
  fs.writeFileSync(path.join(appPath, 'Uninstall Record.md.exe'), '');
  const work = fs.mkdtempSync(path.join(root, 'zip-'));
  fs.writeFileSync(path.join(work, 'record.md-2.4.91-win-x64.exe'), 'a stand-in installer');
  execFileSync('/usr/bin/zip', ['-j', '-X', '-q', path.join(work, 'out.zip'), path.join(work, 'record.md-2.4.91-win-x64.exe')]);
  const zip = fs.readFileSync(path.join(work, 'out.zip'));
  const url = 'https://artifacts.example/record.md-2.4.91-win-x64.zip';
  const feed = 'https://feed.example/latest-win.json';
  const spawned = [];
  const updater = createUpdater({
    version: '2.4.90',
    platform: 'win32',
    arch: 'x64',
    appPath,
    execPath: path.join(appPath, 'Record.md.exe'),
    updatesDir: path.join(root, 'updates'),
    getState: () => ({ phase: 'idle', pending: [], recordings: [] }),
    feedUrl: feed,
    publicKey,
    tarPath: '/usr/bin/tar',
    cmdPath: 'C:\\Windows\\System32\\cmd.exe',
    fetchImpl: fakeFetch({
      [feed]: sign({ version: '2.4.91', platform: 'win32', files: { x64: { url, sha256: sha256(zip), size: zip.length } } }),
      [url]: zip,
    }),
    spawnImpl: (command, args, options) => {
      spawned.push({ command, args, options });
      return Object.assign(new EventEmitter(), { unref() {} });
    },
  });
  await updater.checkNow();
  assert.equal(updater.shown().state, 'ready');
  assert.equal(await updater.applyOnQuit({ reopen: true }), true);
  const dir = path.join(root, 'updates', '2.4.91');
  const script = path.join(dir, 'install.cmd');
  assert.equal(spawned.length, 1);
  const [{ command, args, options }] = spawned;
  assert.equal(command, 'C:\\Windows\\System32\\cmd.exe');
  assert.deepEqual(args, ['/d', '/q', '/s', '/c', `""${script}""`]);
  assert.equal(options.detached, true);
  assert.equal(options.windowsHide, true);
  assert.equal(options.windowsVerbatimArguments, true);
  assert.equal(options.stdio, 'ignore');
  assert.equal(options.env.RMD_UPDATE_INSTALLER, path.join(dir, 'unpacked', 'record.md-2.4.91-win-x64.exe'));
  assert.equal(options.env.RMD_UPDATE_APP, path.join(appPath, 'Record.md.exe'));
  assert.equal(options.env.RMD_UPDATE_IMAGE, 'Record.md.exe');
  assert.equal(options.env.RMD_UPDATE_RESULT, path.join(dir, 'result'));
  assert.equal(options.env.RMD_UPDATE_RELAUNCH, '1');
  assert.equal(options.env.RMD_UPDATE_WAIT, '60');
  assert.equal(fs.readFileSync(script, 'utf8'), WIN_INSTALL_SCRIPT);
  assert.equal(fs.readFileSync(path.join(dir, 'attempt'), 'utf8'), '2.4.91');
});

test('Windows: what the waiter wrote is counted once, and an attempt whose waiter may still run is left', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-win-tidy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const updatesDir = path.join(root, 'updates');
  const dir = path.join(updatesDir, '2.4.91');
  let clock = Date.now();
  const logs = [];
  const tidy = () =>
    createUpdater({
      version: '2.4.90',
      platform: 'win32',
      appPath: root,
      updatesDir,
      getState: () => ({}),
      now: () => clock,
      log: (line) => logs.push(line),
    }).tidy();
  const counts = () => JSON.parse(fs.readFileSync(path.join(updatesDir, 'failures.json'), 'utf8'))['2.4.91'] || 0;
  const tried = (result) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'attempt'), '2.4.91');
    if (result) fs.writeFileSync(path.join(dir, 'result'), `${result}\r\n`);
  };
  // The installer failed; the waiter wrote it and opened the previous Record.md.
  tried('failed-2');
  tidy();
  assert.equal(counts(), 1);
  assert.match(logs.at(-1), /did not go in: failed-2/);
  tidy();
  assert.equal(counts(), 1, 'counted once, not again for the attempt');
  assert.equal(fs.existsSync(path.join(dir, 'attempt')), false);
  // No result yet, just after the attempt: the waiter may still be running.
  fs.rmSync(updatesDir, { recursive: true });
  tried();
  tidy();
  assert.equal(counts(), 0);
  assert.equal(fs.existsSync(path.join(dir, 'attempt')), true);
  // Its waiter then writes what happened: one failure, not two.
  fs.writeFileSync(path.join(dir, 'result'), 'failed-not-reopened\r\n');
  tidy();
  assert.equal(counts(), 1);
  // No result long after: the waiter never ran.
  tried();
  clock += 16 * 60 * 1000;
  tidy();
  assert.equal(counts(), 2);
  assert.match(logs.at(-1), /failed-not-installed/);
  assert.equal(fs.existsSync(dir), false, 'given up on after the second');
});
