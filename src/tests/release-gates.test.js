const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { preflight, expectedSigner, checkKey, reserve, HOST } = require('../../build/preflight');
const { selectIdentity } = require('../../build/signing-identity');
const { verifyDelivery, verifyMacSignature } = require('../../build/verify-mac-signature');
const { inventory } = require('../../build/release-files');
const { writeStamp, digest, buildFolder, stageBuild } = require('../../build/source-stamp.cjs');
const { prepare, writeFeed, macSteps } = require('../../build/publish-update');
const { verifyLive } = require('../../build/verify-live');

const version = '3.1.0';
const branch = 'release/' + version;
const sha = 'a'.repeat(40);
const remote = 'refs/remotes/origin/' + branch;
const signer = expectedSigner(version);
const other = 'B'.repeat(40);

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of ['build', 'vendor', 'src/main', 'dist']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  const write = (name, data) => fs.writeFileSync(path.join(root, name), data);
  const dependencies = { 'videodb-capture': 'file:vendor/sdk.tgz' };
  const pkg = { version, dependencies };
  const pin = { resolved: dependencies['videodb-capture'],
    integrity: 'sha512-' + crypto.createHash('sha512').update('sdk').digest('base64') };
  const lock = { version, packages: { '': pkg, 'node_modules/videodb-capture': pin } };
  write('vendor/sdk.tgz', 'sdk');
  write('package.json', JSON.stringify(pkg));
  write('package-lock.json', JSON.stringify(lock));
  fs.copyFileSync(require.resolve('../main/update-key'), path.join(root, 'src/main/update-key.js'));
  const calls = [];
  function git(...args) {
    calls.push(args);
    if (args[0] === 'fetch') {
      assert.deepEqual(args, ['fetch', '-q', 'origin', '+refs/heads/' + branch + ':' + remote]);
      return '';
    }
    if (args[0] === 'status') return '';
    assert.equal(args[0], 'rev-parse');
    assert.ok(['HEAD', remote].includes(args[1]));
    return sha;
  }
  const options = { root, platform: 'darwin', git, identity: hash => ({ hash }), history: () => {},
    env: { RECORD_MD_ATTEMPT: '1', RECORD_MD_NOTARY_PROFILE: crypto.randomUUID() } };
  return { root, write, calls, options, lock };
}

test('fetches the package release branch and reserves each target once', t => {
  const { options, calls, root } = fixture(t);
  assert.throws(() => preflight('mac', { ...options, env: {} }), /ATTEMPT/);
  const release = preflight('mac', options);
  assert.equal(calls[0][0], 'fetch');
  assert.deepEqual(calls.slice(2, 4), [['rev-parse', 'HEAD'], ['rev-parse', remote]]);
  assert.equal(release.branch, branch);
  assert.equal(release.sha, sha);
  assert.equal(release.signer, signer);
  assert.throws(() => preflight('mac', options), /EEXIST/);
  const linux = preflight('linux', { ...options, platform: 'linux', identity: assert.fail });
  assert.equal(linux.key, undefined);
  const dist = path.join(root, 'dist');
  fs.mkdirSync(path.join(dist, 'release'));
  fs.writeFileSync(path.join(dist, 'release/attempt.json'), JSON.stringify({ version, attempt: 1 }));
  assert.throws(() => reserve(dist, release, 'publish'), /already exists/);
});

test('rejects inconsistent lock versions and SDK bytes even in explicit test mode', t => {
  const { options, write, lock } = fixture(t);
  options.env = { RECORD_MD_TEST_BUILD: '1' };
  for (const obj of [lock, lock.packages['']]) {
    obj.version = '3.0.0';
    write('package-lock.json', JSON.stringify(lock));
    assert.throws(() => preflight('linux', options), /versions/);
    obj.version = version;
  }
  write('package-lock.json', JSON.stringify(lock));
  write('vendor/sdk.tgz', 'changed');
  assert.throws(() => preflight('mac', options), /SHA-512/);
});

test('test variables require labelled mode, which cannot publish', t => {
  const { options, calls } = fixture(t);
  for (const name of ['RECORD_MD_TEST_SERVERS', 'RECORD_MD_TEST_VERSION', 'RECORD_MD_UPDATE_BASE',
    'RECORD_MD_UPDATE_FEED', 'RECORD_MD_FIXTURE', 'RECORD_MD_DOCK_TEST_DIR', 'RECORD_MD_TEST_OTHER']) {
    for (const value of ['', 'http://localhost:8000']) {
      options.env = { [name]: value };
      for (const target of ['mac', 'windows', 'linux', 'publish'])
        assert.throws(() => preflight(target, options), new RegExp(name));
    }
  }
  options.env = { RECORD_MD_TEST_BUILD: '1', RECORD_MD_TEST_VERSION: '1.2.3' };
  assert.equal(preflight('windows', options).test, true);
  assert.throws(() => preflight('publish', options), /refuses test mode/);
  assert.deepEqual(calls, []);
});

test('requires the Ed25519 public key and a matching private key at publish', t => {
  const { root, options } = fixture(t);
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = key => key.export({ type: 'spki', format: 'pem' });
  const file = path.join(root, 'test-key');
  assert.throws(() => checkKey('invalid'));
  assert.throws(() => checkKey(pem(crypto.generateKeyPairSync('x25519').publicKey)), /Ed25519/);
  options.env.RECORD_MD_UPDATE_KEY = file;
  assert.equal(preflight('windows', options).key, undefined);
  assert.throws(() => preflight('publish', options), /RECORD_MD_UPDATE_KEY/);
  fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  assert.throws(() => preflight('publish', options), /does not match/);
  assert.throws(() => checkKey(pem(publicKey) + '\n', file), /does not match/);
  assert.equal(checkKey(pem(publicKey), file).asymmetricKeyType, 'ed25519');
});

test('Ubuntu rejects an unrelated Ed25519 public key without reading private material', t => {
  const { options, write } = fixture(t);
  const { publicKey } = crypto.generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  write('src/main/update-key.js', 'exports.PUBLIC_KEY = ' + JSON.stringify(pem));
  options.env.RECORD_MD_UPDATE_KEY = path.join(options.root, 'absent');
  assert.throws(() => preflight('linux', { ...options, platform: 'linux', identity: assert.fail }), /approved release line/);
  assert.throws(() => preflight('windows', options), /approved release line/);
  assert.throws(() => preflight('publish', options), /approved release line/);
});

test('release line pins the valid identity even with identical display names', t => {
  const { options } = fixture(t);
  const first = '  1) ' + other + ' "Same name"\n';
  assert.throws(() => selectIdentity(first, signer), /No matching/);
  assert.equal(selectIdentity(first + '  2) ' + signer + ' "Same name"\n', signer), signer);
  assert.throws(() => expectedSigner('999.0.0'), /approved/);
  assert.throws(() => expectedSigner(version, other), /approved/);
  for (const identity of [() => null, () => ({ hash: other })])
    assert.throws(() => preflight('mac', { ...options, identity }), /signing identity/);
});

test('checks the codesign leaf requirement, seal, version and CPU and detaches on failure', () => {
  const details = 'CodeDirectory v=20500 flags=0x10000(runtime)\nTimestamp=now\nIdentifier=com.videodb.record-md\nInfo.plist entries=20\nSealed Resources version=2\nCDHash=abcdef\n';
  const display = () => ({ status: 0, stderr: details });
  let detached = 0;
  function run(cmd, args) {
    if (cmd === 'codesign' && args[1].startsWith('-R=certificate'))
      assert.equal(args[1], '-R=certificate leaf = H"' + signer + '"');
    if (cmd === 'hdiutil' && args[0] === 'detach') detached++;
    if (cmd === 'hdiutil' && args[0] === 'attach') fs.mkdirSync(path.join(args.at(-2), 'Record.md.app'));
    if (cmd === 'ditto') fs.mkdirSync(path.join(args.at(-1), 'Record.md.app'));
    if (cmd === 'plutil') return args[1] === 'CFBundleExecutable' ? 'Record.md' : version;
    if (cmd === 'lipo') return 'arm64';
  }
  const options = { run, display, signer, version, arch: 'arm64' };
  assert.equal(verifyDelivery('one.zip', options), 'abcdef');
  assert.throws(() => verifyDelivery('one.dmg', { ...options, signer: other }), /wrong signer fingerprint/);
  assert.throws(() => verifyDelivery('one.dmg', { ...options, arch: 'x64' }), /architecture/);
  assert.throws(() => verifyDelivery('one.zip', { ...options, version: '0.0.1' }), /version/);
  assert.equal(detached, 1); // A wrong DMG signer stops before mounting.
  for (const [stderr, reason] of [[details + 'Signature=adhoc\n', /Ad hoc/], ['', /signature must bind/]])
    assert.throws(() => verifyMacSignature('app', { ...options, display: () => ({ status: 0, stderr }) }), reason);
});

function rehearsal(t, omit, before = () => {}) {
  const { root, options } = fixture(t);
  before(root);
  const release = preflight('mac', options);
  release.dir = reserve(path.join(root, 'dist'), release, 'publish');
  const plan = inventory(version);
  for (const { os, installer } of plan.packages) {
    if (os === omit) continue;
    const dir = buildFolder(root, release, os);
    fs.mkdirSync(dir, { recursive: true });
    const source = path.join(dir, path.basename(installer));
    fs.writeFileSync(source, { mac: 'disk', win: 'MZ', linux: '!<arch>\ndebian-binary' }[os]);
    writeStamp(source, { root, ...release });
  }
  const events = [];
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const verifyFeed = (feed, _, system) => verifiedPayload(feed, publicKey, system);
  const fake = {
    root, git: options.git,
    run(cmd, args) {
      fs.writeFileSync(cmd === 'ditto' ? args.at(-1) : args.at(-2), 'archive');
    },
    verifyFeed: feed => feed,
    verify(file) { events.push(path.basename(file)); return 'same'; },
    sign(folder, os, files, _release, steps) {
      events.push(os);
      writeFeed(folder, os, files, { version, test: true, key: privateKey, publicKey }, steps);
    },
  };
  return { release, plan, events, fake, verifyFeed, privateKey, output: path.join(root, 'dist/release') };
}

test('even the last Mac delivery can block all feed signing', t => {
  const { release, events, fake, output } = rehearsal(t);
  assert.throws(() => prepare(release, {
    ...fake, verify(file) { fake.verify(file); return events.length === 4 ? 'different' : 'same'; },
  }), /different Mac apps/);
  assert.deepEqual(events.map(name => path.extname(name)), ['.dmg', '.zip', '.dmg', '.zip']);
  assert.equal(fs.existsSync(output), false);
});

function approval(release) {
  return {
    RECORD_MD_ATTEMPT: String(release.attempt),
    RECORD_MD_APPROVED_SHA: release.sha,
    RECORD_MD_APPROVED_MANIFEST: digest(path.join(release.dir, 'attempt.json')),
  };
}

test('missing, dirty and mismatched release heads fail before building, signing or reading artifacts', async t => {
  const { options } = fixture(t);
  const { release, fake, output } = rehearsal(t);
  const moved = 'b'.repeat(40);
  const cases = [
    ['fetch', () => { throw new Error('missing remote branch'); }, /missing remote branch/],
    ['status', () => '?? untracked', /clean checkout/],
    [remote, () => moved, /HEAD must match fetched origin\/release\/3\.1\.0/],
    ['HEAD', () => moved, /HEAD must match fetched/],
  ];
  for (const [arg, result, reason] of cases) {
    const git = (...args) => args.includes(arg) ? result() : options.git(...args);
    for (const target of ['linux', 'mac', 'windows', 'publish'])
      assert.throws(() => preflight(target, { ...options, git }), reason);
    assert.throws(() => prepare(release, { ...fake, git, sign: assert.fail }), reason);
  }
  prepare(release, fake);
  const local = { root: output, get: assert.fail, env: approval(release) };
  for (const [arg, result, reason] of cases) {
    const git = (...args) => args.includes(arg) ? result() : options.git(...args);
    await assert.rejects(verifyLive(version, 'files', { ...local, git }), reason);
  }
});

test('a matching local and remote head must still match the recorded branch, SHA and package', async t => {
  const { release, fake, output } = rehearsal(t);
  const moved = (...args) => args[0] === 'rev-parse' ? 'b'.repeat(40) : fake.git(...args);
  assert.throws(() => prepare(release, { ...fake, git: moved, sign: assert.fail }), /fetched release branch/);
  prepare(release, fake);
  const local = { root: output, get: assert.fail, env: approval(release) };
  await assert.rejects(verifyLive(version, 'files', { ...local, git: moved }), /fetched release branch/);
  const file = path.join(output, 'attempt.json');
  const record = JSON.parse(fs.readFileSync(file));
  record.branch = 'release/9.9.9';
  fs.writeFileSync(file, JSON.stringify(record));
  fs.copyFileSync(file, path.join(release.dir, 'attempt.json'));
  const check = () => verifyLive(version, 'files', { ...local, git: fake.git, env: approval(release) });
  await assert.rejects(check(), /fetched release branch/);
  fs.writeFileSync(path.join(fake.root, 'package.json'), JSON.stringify({ version: '9.9.9' }));
  await assert.rejects(check(), /match package.json/);
});

test('no GET precedes matching the selected archive, approval and all attempt metadata', async t => {
  const { release, fake, output, plan } = rehearsal(t);
  prepare(release, fake);
  const env = approval(release);
  const local = { root: output, git: fake.git, get: assert.fail, env };
  const check = overrides => verifyLive(version, 'files', { ...local, env: { ...env, ...overrides } });
  for (const name of Object.keys(env)) await assert.rejects(check({ [name]: '' }), /Supply the approved/);
  await assert.rejects(check({ RECORD_MD_APPROVED_SHA: 'b'.repeat(40) }), /release commit/);
  await assert.rejects(check({ RECORD_MD_ATTEMPT: '2' }), /ENOENT/);
  const file = path.join(output, 'attempt.json');
  const bytes = fs.readFileSync(file);
  const archive = path.join(release.dir, 'attempt.json');
  for (const change of [
    record => { record.attempt++; }, record => { record.sha = 'c'.repeat(40); },
    record => { record.utc = 'different'; },
    record => { record.files[plan.files[0]].signer = other; },
    record => { record.files[plan.files[0]].architecture = 'x64'; },
  ]) {
    const record = JSON.parse(bytes);
    change(record);
    fs.writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
    await assert.rejects(check(), /metadata/);
  }
  fs.copyFileSync(file, archive);
  await assert.rejects(check(), /metadata/);
  fs.writeFileSync(file, bytes);
  fs.writeFileSync(archive, bytes);
  const stale = path.join(release.dir, '..', '2');
  fs.mkdirSync(stale);
  fs.copyFileSync(archive, path.join(stale, 'attempt.json'));
  await assert.rejects(check({ RECORD_MD_ATTEMPT: '2' }), /attempt or release/);
});

const macName = 'latest-mac.json';
function signedMac(folder, privateKey, platform) {
  const feed = JSON.parse(fs.readFileSync(path.join(folder, macName)));
  const payload = JSON.stringify({ ...JSON.parse(feed.payload), platform });
  const signature = crypto.sign(null, Buffer.from(payload), privateKey).toString('base64');
  return JSON.stringify({ payload, signature }, null, 2) + '\n';
}

test('preparation refuses a Mac feed signed with platform darwin', t => {
  const { release, fake, privateKey, output } = rehearsal(t);
  assert.throws(() => prepare(release, { ...fake, sign(folder, os, ...args) {
    fake.sign(folder, os, ...args);
    if (os === 'mac') fs.writeFileSync(path.join(folder, macName), signedMac(folder, privateKey, 'darwin'));
  } }), /latest-mac\.json.*darwin-2/);
  assert.equal(fs.existsSync(output), false);
  assert.equal(fs.existsSync(path.join(release.dir, 'attempt.json')), false);
});

test('an earlier prepared release can be replaced only when its Mac feed has platform darwin-2', t => {
  const { release, fake, privateKey, verifyFeed, output } = rehearsal(t);
  prepare(release, fake);
  const again = () => {
    fs.rmSync(path.join(release.dir, 'attempt.json'));
    prepare(release, { ...fake, verifyFeed });
  };
  again();
  fs.writeFileSync(path.join(output, macName), signedMac(output, privateKey, 'darwin'));
  assert.throws(again, /Invalid signed feed: latest-mac\.json/);
});

test('live verification requires darwin-2 on the server and in the approved local release', async t => {
  const { release, fake, privateKey, verifyFeed, output } = rehearsal(t);
  prepare(release, fake);
  const old = signedMac(output, privateKey, 'darwin');
  const local = { root: output, git: fake.git, verify: verifyFeed, env: approval(release) };
  const get = async url => {
    const name = url.slice(HOST.length + 1);
    return new Response(name === macName ? old : fs.readFileSync(path.join(output, name)));
  };
  await assert.rejects(verifyLive(version, 'feeds', { ...local, get }), /latest-mac\.json.*darwin-2/);

  const file = path.join(output, macName);
  fs.writeFileSync(file, old);
  const manifest = path.join(output, 'attempt.json');
  const record = JSON.parse(fs.readFileSync(manifest));
  Object.assign(record.files[macName], { size: fs.statSync(file).size, sha256: digest(file) });
  fs.writeFileSync(manifest, JSON.stringify(record));
  fs.copyFileSync(manifest, path.join(release.dir, 'attempt.json'));
  await assert.rejects(verifyLive(version, 'files', { ...local, get: assert.fail, env: approval(release) }),
    /latest-mac\.json.*darwin-2/);
});

test('records the full set and reads back 16 files, three feeds and pointer in order', async t => {
  const { release, plan, events, fake, verifyFeed, output } = rehearsal(t);
  prepare(release, fake);
  assert.deepEqual(events.slice(4), ['mac', 'win', 'linux']);
  const mac = JSON.parse(fs.readFileSync(path.join(output, macName)));
  assert.equal(verifyFeed(mac, undefined, 'darwin').platform, 'darwin-2');
  const record = JSON.parse(fs.readFileSync(path.join(output, 'attempt.json')));
  assert.equal(record.branch, branch);
  assert.equal(record.sha, sha);
  assert.equal(record.attempt, 1);
  assert.equal(record.version, version);
  assert.match(record.utc, /Z$/);
  assert.equal(Object.keys(record.files).length, 20);
  assert.deepEqual(plan.feeds, ['latest-mac.json', 'latest-win.json', 'latest-linux.json']);
  for (const name of plan.feeds) assert.equal(record.files[name].signer, 'Ed25519 (bundled update key)');
  assert.deepEqual(record.files['latest-mac.json'].architecture, ['arm64', 'x64']);
  assert.equal(record.files[plan.files[0]].signer, signer);
  assert.equal(record.files[plan.files[0]].architecture, 'arm64');
  assert.equal(record.files[plan.files[8]].signer, null);
  const names = [...plan.files, ...plan.feeds, plan.pointer];
  const seen = [];
  const get = async (url, options) => {
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(url, HOST + '/' + names[seen.length]);
    const name = names[seen.length];
    seen.push(name);
    return new Response(fs.readFileSync(path.join(output, name)));
  };
  const local = { root: output, git: fake.git, get, verify: verifyFeed, env: approval(release) };
  for (const [through, count] of [['files', 16], ['feeds', 19], [undefined, 20]]) {
    seen.length = 0;
    await verifyLive(version, through, local);
    assert.deepEqual(seen, names.slice(0, count));
  }
  for (const index of [0, 1, 16, 17, 19]) {
    seen.length = 0;
    await assert.rejects(verifyLive(version, undefined, { ...local, get: async (...args) => {
      const body = Buffer.from(await (await get(...args)).arrayBuffer());
      if (seen.length === index + 1) body[0] ^= 1;
      return new Response(body);
    } }), /Live file mismatch/);
    assert.equal(seen.length, index + 1);
  }
  await assert.rejects(verifyLive(version, undefined, { ...local, get: async () => new Response(null, { status: 404 }) }), /404/);
  await assert.rejects(verifyLive(version, undefined, { root: output, git: fake.git, get: assert.fail, env: approval(release) }), /Invalid signed feed/);
  fs.appendFileSync(path.join(output, plan.files[0]), 'changed');
  await assert.rejects(verifyLive(version, undefined, local), /Changed local file/);
});

const { init, configureClient, testIdentity } = require('../../build/test-identity');
const { verifiedPayload } = require('../main/updater');

test('the Mac feed holds the payload signed with the update key, with the committed steps', t => {
  const keys = crypto.generateKeyPairSync('ed25519'); // a test key only
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'feeds-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const entry = (v, arch) => ({ url: HOST + `/v${v}/record.md-${v}-mac-${arch}.zip`, sha256: 'a'.repeat(64), size: 10 });
  const files = { arm64: entry('3.1.0', 'arm64'), x64: entry('3.1.0', 'x64') };
  const steps = [{ below: '3.0.3', version: '3.0.3', files: { arm64: entry('3.0.3', 'arm64'), x64: entry('3.0.3', 'x64') } }];
  const signing = { version: '3.1.0', key: keys.privateKey, test: true, publicKey: keys.publicKey };
  writeFeed(folder, 'mac', files, signing, steps);
  const mac = fs.readFileSync(path.join(folder, 'latest-mac.json'), 'utf8');
  const payload = verifiedPayload(JSON.parse(mac), keys.publicKey, 'darwin');
  assert.equal(payload.platform, 'darwin-2');
  assert.deepEqual(payload.steps, steps);
  assert.deepEqual(payload.files, files);
  // Without steps the payload has none; Windows and Linux never carry them.
  writeFeed(folder, 'mac', files, signing);
  assert.equal('steps' in verifiedPayload(JSON.parse(fs.readFileSync(path.join(folder, 'latest-mac.json'))), keys.publicKey), false);
  const win = { x64: { ...entry('3.1.0', 'x64'), packageSha256: 'b'.repeat(64) } };
  assert.throws(() => writeFeed(folder, 'win', win, signing, steps), /Only the Mac/);
  writeFeed(folder, 'win', win, signing);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['latest-mac.json', 'latest-win.json']);
  // A step the bridge would refuse is refused here, before any feed is written.
  const empty = fs.mkdtempSync(path.join(folder, 'bad-'));
  for (const bad of [[{ ...steps[0], below: '3.1.0', version: '3.1.0' }], [{ ...steps[0], files: { arm64: steps[0].files.arm64 } }]])
    assert.throws(() => writeFeed(empty, 'mac', files, signing, bad), /verification/);
  assert.deepEqual(fs.readdirSync(empty), []);
});

test('steps come from build/update-steps.json, without the version being published, for the Mac only', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'steps-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(macSteps(root, '3.1.0'), [], 'no file');
  fs.mkdirSync(path.join(root, 'build'));
  const write = data => fs.writeFileSync(path.join(root, 'build', 'update-steps.json'), JSON.stringify(data));
  write([]);
  assert.deepEqual(macSteps(root, '3.1.0'), []);
  const file = { url: HOST + '/step.zip', sha256: 'a'.repeat(64), size: 10 };
  const stone = { below: '3.0.1', version: '3.0.1', files: { arm64: file, x64: file } };
  write([stone]);
  assert.deepEqual(macSteps(root, '3.1.0'), [stone]);
  assert.deepEqual(macSteps(root, stone.version), [], 'a step is not in its own feed');
  write({ steps: [stone] });
  assert.throws(() => macSteps(root, '3.1.0'), /list of steps/);
  // The committed file has none yet.
  assert.deepEqual(macSteps(path.join(__dirname, '..', '..'), require('../../package.json').version), []);
  write([stone]);
  const { release, fake } = rehearsal(t, undefined, at =>
    fs.copyFileSync(path.join(root, 'build', 'update-steps.json'), path.join(at, 'build', 'update-steps.json')));
  const given = {};
  prepare(release, { ...fake, sign: (folder, os, files, r, steps) => { given[os] = steps; fake.sign(folder, os, files, r, steps); } });
  assert.deepEqual(given, { mac: [stone], win: [], linux: [] });
});
const localFeed = { version, test: true, only: 'win', host: 'http://127.0.0.1:8000' };

test('test feeds reject missing and non-loopback hosts before reading keys or signing', t => {
  const { fake } = rehearsal(t);
  for (const host of [undefined, '', HOST, 'https://localhost', 'http://localhost.example.com',
    'http://127.0.0.1@other.example.com', 'http://localhost:80?target=other', 'file://server/share'])
    assert.throws(() => prepare({ ...localFeed, host }, fake), /loopback/);
});

test('release and test preparation require matching, explicit stamps before signing', t => {
  const { fake, plan, release, events } = rehearsal(t);
  const { root } = fake;
  init(root);
  const name = path.basename(plan.packages[2].installer);
  const source = path.join(buildFolder(root, release, 'win'), name);
  const file = path.join(buildFolder(root, localFeed, 'win'), name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(source, file);
  writeStamp(file, { root, ...release });
  assert.throws(() => prepare(localFeed, fake), /test stamp/);
  writeStamp(file, { root, test: true, testKeyId: 'another' });
  assert.throws(() => prepare(localFeed, fake), /test stamp/);
  writeStamp(source, { root, test: true });
  assert.throws(() => prepare(release, fake), /test copy/);
  fs.unlinkSync(source + '.build.json');
  fs.unlinkSync(file + '.build.json');
  for (const config of [release, localFeed])
    assert.throws(() => prepare(config, fake), /no .*build.json/);
  assert.equal(events.some(event => ['mac', 'win', 'linux'].includes(event)), false);
});

test('the production key cannot be configured as a test identity', t => {
  const { root, write } = fixture(t);
  init(root);
  write('dist-test/test-keys/public.pem', require('../main/update-key').PUBLIC_KEY);
  assert.throws(() => testIdentity(root), /separate/);
});

test('only the isolated test client trusts the local fixture and marked folders cannot ship', async t => {
  const { fake, output, release, plan } = rehearsal(t);
  const { root, run } = fake;
  init(root);
  const copy = path.join(root, 'copy');
  fs.mkdirSync(path.join(copy, 'src/main'), { recursive: true });
  const testKeyId = configureClient(root, copy);
  const { PUBLIC_KEY } = require(path.join(copy, 'src/main/update-key.js'));
  const name = path.basename(plan.packages[2].installer);
  stageBuild(root, { ...localFeed, testKeyId }, 'win', folder => {
    fs.writeFileSync(path.join(folder, name), 'MZtest');
    return [name];
  });
  fs.mkdirSync(output);
  fs.writeFileSync(path.join(output, 'marker'), 'keep');
  for (const host of [localFeed.host, 'http://localhost:9000/test/']) {
    prepare({ ...localFeed, host }, { root, run });
    const feed = JSON.parse(fs.readFileSync(path.join(root, 'dist-test/test-feed/latest-win.json')));
    assert.equal(verifiedPayload(feed, undefined, 'win32'), null);
    const payload = verifiedPayload(feed, PUBLIC_KEY, 'win32');
    assert.equal(payload.files.x64.url, host.replace(/\/$/, '') + '/' + plan.packages[2].zip);
  }
  assert.equal(fs.readFileSync(path.join(output, 'marker'), 'utf8'), 'keep');
  fs.cpSync(path.join(root, 'dist-test/test-feed'), output, { recursive: true });
  assert.throws(() => prepare(release, fake), /test feed folder/);
  await assert.rejects(verifyLive(version, undefined, { root: output, git: fake.git, get: assert.fail }), /test feed folder/);
});

for (const platform of ['win', 'linux']) {
  test(platform + ' rehearsal between release copy and stamp cannot replace release bytes', t => {
    const { release, plan, fake, output } = rehearsal(t, platform);
    const { root } = fake;
    const { installer } = plan.packages.find(p => p.os === platform);
    const name = path.basename(installer);
    const header = platform === 'win' ? 'MZ' : '!<arch>\ndebian-binary';
    const rehearsalConfig = { version, test: true, testKeyId: 'rehearsal' };
    // Pause after the release copy. A complete same-version test build finishes before stamping resumes.
    const folder = stageBuild(root, release, platform, pending => {
      fs.writeFileSync(path.join(pending, name), header + 'release');
      stageBuild(root, rehearsalConfig, platform, other => {
        fs.writeFileSync(path.join(other, name), header + 'rehearsal');
        return [name];
      });
      return [name];
    });
    const source = path.join(folder, name);
    const testFile = path.join(buildFolder(root, rehearsalConfig, platform), name);
    prepare(release, fake);
    assert.equal(fs.readFileSync(path.join(output, installer), 'utf8'), header + 'release');
    assert.equal(fs.readFileSync(testFile, 'utf8'), header + 'rehearsal');
    assert.equal(JSON.parse(fs.readFileSync(testFile + '.build.json')).test, true);
    // Even an out-of-band substitution after handoff cannot reach the first signature.
    fs.copyFileSync(testFile, source);
    assert.throws(() => prepare(release, { ...fake, sign: assert.fail }), /changed after building/);
  });
}

test('an incomplete platform stays private and test output never creates dist', t => {
  const { root } = fixture(t);
  fs.rmdirSync(path.join(root, 'dist'));
  init(root);
  const name = 'fixture.dmg';
  const config = { version, test: true };
  const dest = buildFolder(root, config, 'mac');
  assert.throws(() => stageBuild(root, config, 'mac', pending => {
    fs.writeFileSync(path.join(pending, name), 'partial');
    assert.equal(fs.existsSync(dest), false);
    return [name, 'missing.dmg'];
  }), /ENOENT/);
  assert.equal(fs.existsSync(dest), false);
  assert.deepEqual(fs.readdirSync(path.dirname(dest)), []);
  stageBuild(root, config, 'mac', pending => {
    fs.writeFileSync(path.join(pending, name), 'complete');
    assert.equal(fs.existsSync(dest), false);
    return [name];
  });
  assert.deepEqual(fs.readdirSync(dest).sort(), [name, name + '.build.json']);
  assert.equal(fs.existsSync(path.join(root, 'dist')), false);
});

test('Mac release checks the approved identity, profile and service before reserving an attempt', t => {
  const { root, options } = fixture(t);
  const env = options.env;
  const previous = expectedSigner('3.0.2');
  for (const value of [previous, other, '-', ''])
    assert.throws(() => preflight('mac', { ...options, env: { ...env, RECORD_MD_SIGNING_SHA1: value } }), /approved/);
  assert.throws(() => preflight('mac', { ...options, identity: () => null }), /signing identity/);
  assert.throws(() => preflight('mac', { ...options, env: { RECORD_MD_ATTEMPT: '1' } }), /NOTARY_PROFILE/);
  const offline = () => { throw new Error('offline'); };
  assert.throws(() => preflight('mac', { ...options, history: offline }), /offline/);
  assert.equal(fs.existsSync(path.join(root, 'dist/attempts')), false);
  assert.equal(preflight('mac', options).attempt, 1);
  for (const target of ['windows', 'linux'])
    assert.equal(preflight(target, { ...options, identity: assert.fail, history: assert.fail }).signer, null);
});

test('Mac tests require both Developer ID settings or neither, including standalone verification', t => {
  const { options } = fixture(t);
  const { configuredSigner } = require('../../build/verify-mac-signature');
  const env = { RECORD_MD_TEST_BUILD: '1' };
  const selected = { RECORD_MD_SIGNING_SHA1: signer };
  const profile = { RECORD_MD_NOTARY_PROFILE: crypto.randomUUID() };
  for (const choose of [
    variables => preflight('mac', { ...options, env: variables }).signer,
    configuredSigner,
  ]) {
    assert.equal(choose(env), null);
    assert.throws(() => choose({ ...env, ...profile }), /both/);
    assert.throws(() => choose({ ...env, ...selected }), /both/);
    assert.throws(() => choose({ ...env, ...profile, RECORD_MD_SIGNING_SHA1: other }), /approved/);
    assert.equal(choose({ ...env, ...selected, ...profile }), signer);
  }
  const signed = { ...options, env: { ...env, ...selected, ...profile } };
  assert.throws(() => preflight('mac', { ...signed, identity: () => null }), /identity/);
  assert.throws(() => preflight('mac', { ...signed, history() { throw Error('offline'); } }), /offline/);
  assert.throws(() => preflight('publish', signed), /refuses test mode/);
});

test('missing update key stops creation and publish before signing or reservation', t => {
  const { root, options } = fixture(t);
  const { create } = require('../../build/update-key');
  for (const value of [undefined, '', '  ']) {
    const env = { ...options.env, RECORD_MD_UPDATE_KEY: value };
    assert.throws(() => create(env), /RECORD_MD_UPDATE_KEY/);
    assert.throws(() => preflight('publish', { ...options, env, identity: assert.fail, history: assert.fail }), /RECORD_MD_UPDATE_KEY/);
    assert.equal(fs.existsSync(path.join(root, 'dist/attempts')), false);
  }
});

for (const archs of [['arm64'], ['x64'], ['arm64', 'x64']]) {
  test('Mac rehearsal uses an isolated client and feed for ' + archs.join(' and '), async t => {
    const { root, options } = fixture(t);
    init(root);
    fs.mkdirSync(path.join(root, 'node_modules'));
    const { publicKey, testKeyId } = testIdentity(root);
    const readKey = cwd => fs.readFileSync(path.join(cwd, 'src/main/update-key.js'), 'utf8');
    const before = readKey(root);
    const env = { ...options.env, RECORD_MD_TEST_BUILD: '1', RECORD_MD_SIGNING_SHA1: signer, RECORD_MD_TEST_VERSION: '3.1.2' };
    const config = preflight('mac', { ...options, env });
    const testVersion = env.RECORD_MD_TEST_VERSION;
    const feed = { ...localFeed, version: testVersion, only: 'mac' };
    const names = archs.map(arch => `record.md-${testVersion}-mac-${arch}.dmg`);
    const { build } = require('../../build/dist');
    const folder = build(config, ['--mac', 'dmg', ...archs.map(a => '--' + a)], {
      root, env,
      pack(copy, args, vars) {
        assert.notEqual(copy, root);
        assert.equal(readKey(root), before);
        assert.equal(require(path.join(copy, 'src/main/update-key.js')).PUBLIC_KEY, publicKey);
        assert.equal(vars.RECORD_MD_SIGNING_SHA1, signer);
        assert.ok(args.includes('--config.extraMetadata.recordMdTestBuild=true'));
        assert.ok(args.includes('--config.extraMetadata.version=' + testVersion));
        const output = args.find(arg => arg.startsWith('--config.directories.output=')).split('=')[1];
        for (const name of names) {
          fs.writeFileSync(path.join(output, name), 'image');
          fs.writeFileSync(path.join(output, name + '.blockmap'), 'obsolete');
        }
      },
      finish(file) { fs.appendFileSync(file, ' stapled'); },
    });
    assert.equal(readKey(root), before);
    assert.equal(folder, buildFolder(root, feed, 'mac'));
    for (const name of names) {
      const file = path.join(folder, name);
      const stamp = JSON.parse(fs.readFileSync(file + '.build.json'));
      assert.equal(stamp.test, true);
      assert.equal(stamp.testKeyId, testKeyId);
      assert.equal(stamp.sha256, digest(file));
      assert.equal(fs.existsSync(file + '.blockmap'), false);
    }
    const events = [];
    const run = (cmd, args) => {
      events.push('zip');
      fs.writeFileSync(args.at(-1), 'archive');
    };
    const verify = (file, settings) => {
      events.push(path.extname(file));
      assert.equal(settings.signer, signer);
      assert.equal(settings.version, testVersion);
      return 'same';
    };
    assert.throws(() => prepare({ ...feed, host: HOST }, { root, run, verify }), /loopback/);
    prepare(feed, { root, run, verify });
    assert.deepEqual(events, archs.flatMap(() => ['.dmg', 'zip', '.zip']));
    const output = path.join(root, 'dist-test/test-feed');
    const signed = JSON.parse(fs.readFileSync(path.join(output, 'latest-mac.json')));
    assert.ok(fs.existsSync(path.join(output, 'TEST-ONLY')));
    assert.equal(verifiedPayload(signed), null);
    const payload = verifiedPayload(signed, publicKey);
    assert.deepEqual(Object.keys(payload.files), archs);
    assert.equal(payload.version, testVersion);
    for (const arch of archs) assert.ok(payload.files[arch].url.startsWith(feed.host + '/'));
    const release = preflight('mac', options);
    const live = path.join(root, 'dist/release');
    fs.cpSync(output, live, { recursive: true });
    for (const marked of [true, false]) {
      if (!marked) fs.unlinkSync(path.join(live, 'TEST-ONLY'));
      assert.throws(() => prepare(release, { root, sign: assert.fail }), marked ? /test feed folder/ : /Invalid signed feed/);
      await assert.rejects(verifyLive(version, 'files', { root: live, env: {}, get: assert.fail }),
        marked ? /test feed folder/ : /approved attempt/);
    }
    writeStamp(path.join(folder, names[0]), { root, test: true, testKeyId: 'different' });
    assert.throws(() => prepare(feed, { root, run, verify, sign: assert.fail }), /test stamp/);
  });
}

test('neither ad hoc nor Developer ID Mac test images can be prepared with or without their stamps', t => {
  const { release, fake, plan } = rehearsal(t);
  const { root } = fake;
  const name = path.basename(plan.packages[0].installer);
  const file = path.join(buildFolder(root, release, 'mac'), name);
  for (const selected of [null, signer]) {
    fs.writeFileSync(file, selected ? 'Developer ID test' : 'ad hoc test');
    writeStamp(file, { root, test: true, testKeyId: 'test' });
    const attempt = () => prepare(release, { ...fake, verify: assert.fail, sign: assert.fail });
    assert.throws(attempt, /test copy/);
    fs.unlinkSync(file + '.build.json');
    assert.throws(attempt, /no .*build.json/);
  }
});

test('an approved manifest cannot make a rehearsal signature valid for a release', async t => {
  const { fake, output, release } = rehearsal(t);
  init(fake.root);
  const keys = testIdentity(fake.root);
  prepare(release, {
    ...fake,
    sign(folder, os, files, config) {
      writeFeed(folder, os, files, { ...config, ...keys, test: true });
    },
  });
  const feed = JSON.parse(fs.readFileSync(path.join(output, 'latest-mac.json')));
  assert.ok(verifiedPayload(feed, keys.publicKey));
  assert.equal(verifiedPayload(feed), null);
  await assert.rejects(verifyLive(version, 'files', {
    root: output, git: fake.git, env: approval(release), get: assert.fail,
  }), /Invalid signed feed: latest-mac.json/);
  assert.throws(() => prepare(release, { ...fake, verifyFeed: verifiedPayload, sign: assert.fail }), /Invalid signed feed/);
});
