// Packaging and platform checks that keep Record.md's access, its root update helper, its
// dependencies and its pages locked down.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { PUBLIC_KEY } = require('../main/update-key');
const { writeHelperKey } = require('../../build/linux.cjs');

const ROOT = path.join(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// macOS entitlements: Electron's JIT, the microphone and the camera, and nothing that lets
// another process load code into Record.md or its recorder.
test('Record.md and its recorder are signed with only the entitlements they use', () => {
  const plist = read('build/entitlements.mac.plist');
  const keys = [...plist.matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map((m) => m[1]);
  assert.deepEqual(keys.sort(), [
    'com.apple.security.cs.allow-jit',
    'com.apple.security.device.audio-input',
    'com.apple.security.device.camera',
  ]);
  assert.equal(/<false\/>|<string>|<array>/.test(plist), false, 'every entitlement is a plain true');
  for (const gone of ['allow-dyld-environment-variables', 'disable-library-validation', 'allow-unsigned-executable-memory'])
    assert.equal(plist.includes(`<key>com.apple.security.cs.${gone}</key>`), false, gone);
  // The one plist, for the app and everything nested in it.
  const { mac } = JSON.parse(read('package.json')).build;
  assert.equal(mac.entitlements, 'build/entitlements.mac.plist');
  assert.equal(mac.entitlementsInherit, 'build/entitlements.mac.plist');
  const afterPack = read('build/afterPack.js');
  assert.match(afterPack, /entitlements: path\.join\(__dirname, 'entitlements\.mac\.plist'\)/);
  // The release certificate signs without the hardened runtime; library validation is never turned off.
  assert.match(afterPack, /hardenedRuntime: false/);
  if (process.platform === 'darwin')
    execFileSync('/usr/bin/plutil', ['-lint', path.join(ROOT, 'build/entitlements.mac.plist')]);
});

// npm ci installs exactly the bytes the lockfile names.
test('every package in the lockfile has its address and integrity', () => {
  const lock = JSON.parse(read('package-lock.json'));
  const missing = [];
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (!key || entry.link) continue;
    if (!entry.resolved || !/^sha512-[A-Za-z0-9+/]+=*$/.test(entry.integrity || '')) missing.push(key);
    else if (!entry.resolved.startsWith('https://registry.npmjs.org/') && !entry.resolved.startsWith('file:vendor/'))
      missing.push(`${key} (${entry.resolved})`);
  }
  assert.deepEqual(missing, []);
});

// The pages' Content Security Policy.
test('the pages run only Record.md’s own code and load no plugins or other base address', () => {
  const html = read('src/ui/app.html');
  const csp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)[1];
  const rules = Object.fromEntries(
    csp.split(';').map((rule) => rule.trim().split(/\s+/)).map(([name, ...values]) => [name, values]),
  );
  assert.deepEqual(rules['default-src'], ["'self'"]);
  assert.deepEqual(rules['script-src'], ["'self'"]);
  assert.deepEqual(rules['object-src'], ["'none'"]);
  assert.deepEqual(rules['base-uri'], ["'none'"]);
  assert.deepEqual(rules['font-src'], ["'self'"]);
  // hls.js runs without a worker (workspace/player.js), so no worker may be made from a blob.
  assert.equal(rules['worker-src'], undefined);
  assert.match(read('src/ui/workspace/player.js'), /enableWorker: false/);
  for (const file of execFileSync('git', ['ls-files', 'src/ui'], { cwd: ROOT, encoding: 'utf8' }).split('\n'))
    if (file.endsWith('.js')) assert.equal(/new (Shared)?Worker\(/.test(read(file)), false, file);
  // No inline script anywhere, and the style rule stays as the pages' style attributes need it.
  assert.equal(/<script(?![^>]*\bsrc=)/.test(html), false);
  assert.deepEqual(rules['style-src'], ["'self'", "'unsafe-inline'"]);
  assert.equal(execFileSync('git', ['ls-files', '*.html'], { cwd: ROOT, encoding: 'utf8' }).trim(), 'src/ui/app.html');
});

// Linux: the root update helper takes nothing on trust from its caller.
test('the update helper holds the update key the app holds', () => {
  const helper = read('build/linux/install-update');
  const key = helper.match(/^UPDATE_KEY='([^']+)'$/m)[1];
  assert.equal(key, PUBLIC_KEY.trim());
  assert.ok(crypto.createPublicKey(key).equals(crypto.createPublicKey(PUBLIC_KEY)));
  // The caller passes the package and the signed feed, never a hash or a version.
  assert.match(helper, /^deb="\$\{1:-\}"; feed="\$\{2:-\}"$/m);
  assert.equal(/\$\{3/.test(helper), false);
});

// An OpenSSL 3 command, for Ed25519 as Ubuntu 22.04 and later have it.
function openssl3() {
  const onPath = spawnSync('/bin/sh', ['-c', 'command -v openssl'], { encoding: 'utf8' }).stdout.trim();
  for (const candidate of [
    onPath,
    '/opt/homebrew/bin/openssl',
    '/usr/local/bin/openssl',
    '/opt/homebrew/opt/openssl@3/bin/openssl',
    '/usr/local/opt/openssl@3/bin/openssl',
    '/usr/bin/openssl',
  ]) {
    if (!path.isAbsolute(candidate || '')) continue;
    const out = spawnSync(candidate, ['version'], { encoding: 'utf8' });
    if (out.status === 0 && /^OpenSSL [3-9]\./.test(out.stdout)) return candidate;
  }
  return null;
}
const OPENSSL = openssl3();
const helperTest =
  OPENSSL && spawnSync('python3', ['-c', '1']).status === 0 && fs.existsSync('/bin/bash')
    ? test
    : (name, fn) => test(name, { skip: 'needs bash, python3 and OpenSSL 3' }, fn);

function helperSetup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-helper-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // The helper as a build writes it, with this test's own key.
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const copy = path.join(root, 'copy');
  fs.mkdirSync(path.join(copy, 'build/linux'), { recursive: true });
  fs.mkdirSync(path.join(copy, 'src/main'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'build/linux/install-update'), path.join(copy, 'build/linux/install-update'));
  fs.writeFileSync(
    path.join(copy, 'src/main/update-key.js'),
    'exports.PUBLIC_KEY = ' + JSON.stringify(publicKey.export({ type: 'spki', format: 'pem' })) + ';\n',
  );
  writeHelperKey(copy);
  const helper = path.join(copy, 'build/linux/install-update');
  assert.ok(fs.readFileSync(helper, 'utf8').includes(publicKey.export({ type: 'spki', format: 'pem' }).trim()));
  // Stand-ins for dpkg and apt; the real python3, sha256sum and OpenSSL.
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const calls = path.join(root, 'calls');
  const fields = path.join(root, 'fields');
  const installed = path.join(root, 'installed');
  // Each tool the helper runs first writes down the modes of the helper's work folder and its files.
  const modesLog = path.join(root, 'modes');
  const modesScript = path.join(root, 'modes.cjs');
  fs.writeFileSync(
    modesScript,
    `const fs = require('fs'), path = require('path');
const root = ${JSON.stringify(root)};
for (const name of fs.readdirSync(root)) {
  const dir = path.join(root, name);
  if (!/^tmp\\./.test(name) || !fs.statSync(dir).isDirectory()) continue;
  const files = Object.fromEntries(fs.readdirSync(dir).map((f) => [f, fs.statSync(path.join(dir, f)).mode & 0o777]));
  fs.appendFileSync(${JSON.stringify(modesLog)}, JSON.stringify({ tool: process.argv[2], dir: fs.statSync(dir).mode & 0o777, files }) + '\\n');
}
`,
  );
  const real = (name) => spawnSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).stdout.trim();
  const tool = (name, body) =>
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n"${process.execPath}" "${modesScript}" ${name}\n${body}\n`, { mode: 0o755 });
  tool('dpkg-deb', `grep "^$3=" "${fields}" | cut -d= -f2`);
  tool('dpkg-query', `[ -s "${installed}" ] || exit 1; cat "${installed}"`);
  tool('dpkg', `"${process.execPath}" -e 'const [a,b]=[process.argv[1],process.argv[3]].map(v=>v.split(".").map(Number));for(let i=0;i<3;i++)if(a[i]!==b[i])process.exit(a[i]>b[i]?0:1);process.exit(1)' "$2" "$3" "$4"`);
  tool('apt-get', `echo "apt-get $*" >> "${calls}"`);
  tool('openssl', `exec "${OPENSSL}" "$@"`);
  tool('python3', `exec "${real('python3')}" "$@"`);
  // The real mktemp, in this test's folder (macOS's ignores TMPDIR).
  tool('mktemp', `exec "${real('mktemp')}" -d "${root}/tmp.XXXXXXXX"`);
  const sha256sum = real('sha256sum');
  tool('sha256sum', sha256sum ? `exec "${sha256sum}" "$@"` : 'exec shasum -a 256 "$@"');
  const deb = path.join(root, 'record.md-3.2.0-linux-x64.deb');
  fs.writeFileSync(deb, 'a stand-in Debian package');
  const debSha = crypto.createHash('sha256').update(fs.readFileSync(deb)).digest('hex');
  const feedFile = path.join(root, 'feed.json');
  const writeFeed = (payload, key = privateKey, text = JSON.stringify(payload)) =>
    fs.writeFileSync(
      feedFile,
      JSON.stringify({ payload: text, signature: crypto.sign(null, Buffer.from(text, 'utf8'), key).toString('base64') }),
    );
  const payload = (extra = {}) => ({
    version: '3.2.0',
    platform: 'linux',
    files: { x64: { url: 'https://artifacts.videodb.io/record.md/v3.2.0/u.zip', sha256: 'a'.repeat(64), size: 10, packageSha256: debSha } },
    ...extra,
  });
  const setFields = (pkg = 'record-md', version = '3.2.0', arch = 'amd64') =>
    fs.writeFileSync(fields, `Package=${pkg}\nVersion=${version}\nArchitecture=${arch}\n`);
  setFields();
  fs.writeFileSync(installed, '3.1.0');
  const modes = () =>
    fs.existsSync(modesLog) ? fs.readFileSync(modesLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
  const run = (...args) => {
    fs.rmSync(calls, { force: true });
    fs.rmSync(modesLog, { force: true });
    const out = spawnSync('/bin/bash', [helper, ...args], {
      encoding: 'utf8',
      env: { PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: root, TMPDIR: root },
    });
    return {
      code: out.status,
      error: out.stderr.trim(),
      installed: fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim() : null,
    };
  };
  return { root, deb, debSha, feedFile, writeFeed, payload, setFields, installed, run, modes };
}

helperTest('Linux: the root helper installs a package only as Record.md’s signed feed names it', (t) => {
  const s = helperSetup(t);
  s.writeFeed(s.payload());
  const good = s.run(s.deb, s.feedFile);
  assert.equal(good.code, 0, good.error);
  assert.match(good.installed, /^apt-get install -y -q .+\/update\.deb$/);
});

helperTest('Linux: nothing the root helper copies is readable by others until the package has passed every check', (t) => {
  const s = helperSetup(t);
  const closed = (why, tools) => {
    const before = s.modes().filter((m) => m.tool !== 'apt-get');
    assert.deepEqual(before.map((m) => m.tool), tools, why);
    for (const { tool, dir, files } of before) {
      assert.equal(dir & 0o077, 0, `${why}: the work folder, when ${tool} runs`);
      for (const [file, mode] of Object.entries(files))
        assert.equal(mode & 0o077, 0, `${why}: ${file}, when ${tool} runs`);
    }
  };
  // A file only its owner may read, passed as both the package and the feed: refused, never opened to others.
  const secret = path.join(s.root, 'secret');
  fs.writeFileSync(secret, JSON.stringify({ payload: 'x', signature: 'eA==' }), { mode: 0o600 });
  const refused = s.run(secret, secret);
  assert.equal(refused.code, 3, refused.error);
  assert.equal(refused.installed, null);
  closed('a file the caller chose', ['python3', 'openssl']);
  assert.equal(s.modes().some((m) => 'update.deb' in m.files), false, 'not copied before the feed is checked');
  // A real feed, but the caller's own file as the package: refused at the SHA-256, still closed.
  s.writeFeed(s.payload());
  assert.equal(s.run(secret, s.feedFile).code, 3);
  closed('a package the feed does not name', ['python3', 'openssl', 'python3', 'sha256sum']);
  assert.ok(s.modes().some((m) => 'update.deb' in m.files));
  // The real update: closed through every check, and opened for apt only at the end.
  fs.chmodSync(s.deb, 0o644);
  const good = s.run(s.deb, s.feedFile);
  assert.equal(good.code, 0, good.error);
  closed('the real update', ['python3', 'openssl', 'python3', 'sha256sum', 'dpkg-deb', 'dpkg-deb', 'dpkg-deb', 'dpkg-query', 'dpkg']);
  const apt = s.modes().filter((m) => m.tool === 'apt-get');
  assert.equal(apt.length, 1);
  assert.equal(apt[0].dir, 0o755);
  assert.equal(apt[0].files['update.deb'], 0o644);
  for (const [file, mode] of Object.entries(apt[0].files))
    if (file !== 'update.deb') assert.equal(mode & 0o077, 0, `${file}, when apt runs`);
});

helperTest('Linux: the root helper refuses a hash, version or feed the caller makes up', (t) => {
  const s = helperSetup(t);
  const refused = (why, result, code = 3) => {
    assert.equal(result.code, code, `${why}: ${result.error}`);
    assert.equal(result.installed, null, why);
  };
  // The old call: a version and the caller's own SHA-256 of its own package.
  refused('a version and SHA-256 from the caller', s.run(s.deb, '9.9.9', s.debSha), 2);
  // A feed signed with any other key.
  s.writeFeed(s.payload(), crypto.generateKeyPairSync('ed25519').privateKey);
  refused('a feed signed with another key', s.run(s.deb, s.feedFile));
  // A real signature over other words.
  const signed = JSON.parse(fs.readFileSync(s.feedFile, 'utf8'));
  s.writeFeed(s.payload());
  const real = JSON.parse(fs.readFileSync(s.feedFile, 'utf8'));
  fs.writeFileSync(s.feedFile, JSON.stringify({ payload: real.payload.replace('3.2.0', '9.9.9'), signature: real.signature }));
  refused('a signed payload that was changed', s.run(s.deb, s.feedFile));
  fs.writeFileSync(s.feedFile, JSON.stringify({ payload: real.payload, signature: signed.signature }));
  refused('another key’s signature on the real payload', s.run(s.deb, s.feedFile));
  for (const junk of ['not json', '[]', '{"payload":1,"signature":"x"}', JSON.stringify({ payload: real.payload, signature: '***' })]) {
    fs.writeFileSync(s.feedFile, junk);
    refused(`not a feed: ${junk.slice(0, 20)}`, s.run(s.deb, s.feedFile));
  }
  // Signed, but not what this package is.
  s.writeFeed(s.payload({ files: { x64: { ...s.payload().files.x64, packageSha256: 'b'.repeat(64) } } }));
  refused('a package the feed does not name', s.run(s.deb, s.feedFile));
  s.writeFeed(s.payload({ platform: undefined }));
  refused('the Mac’s feed', s.run(s.deb, s.feedFile));
  s.writeFeed({ ...s.payload(), files: { arm64: s.payload().files.x64 } });
  refused('no x64 package', s.run(s.deb, s.feedFile));
  s.writeFeed(s.payload({ version: '3.2' }));
  refused('not a version', s.run(s.deb, s.feedFile));
  // Signed and named, but not this Record.md, or not newer.
  s.writeFeed(s.payload());
  s.setFields('call-md');
  refused('another package', s.run(s.deb, s.feedFile));
  s.setFields('record-md', '3.2.1');
  refused('another version', s.run(s.deb, s.feedFile));
  s.setFields('record-md', '3.2.0', 'arm64');
  refused('another architecture', s.run(s.deb, s.feedFile));
  s.setFields();
  fs.writeFileSync(s.installed, '3.2.0');
  refused('not newer than the installed one', s.run(s.deb, s.feedFile), 4);
  // Links and missing files are not followed.
  fs.writeFileSync(s.installed, '3.1.0');
  const link = path.join(s.root, 'link.json');
  fs.symlinkSync(s.feedFile, link);
  refused('a linked feed', s.run(s.deb, link), 2);
  refused('no feed', s.run(s.deb), 2);
  refused('no package', s.run(path.join(s.root, 'none.deb'), s.feedFile), 2);
  assert.equal(s.run(s.deb, s.feedFile).code, 0, 'and the real one still goes in');
});

test('a Linux build fails when the helper has no update key to replace', (t) => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-helper-key-'));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  fs.mkdirSync(path.join(copy, 'build/linux'), { recursive: true });
  fs.mkdirSync(path.join(copy, 'src/main'), { recursive: true });
  fs.writeFileSync(path.join(copy, 'build/linux/install-update'), '#!/bin/bash\nexit 0\n');
  fs.copyFileSync(path.join(ROOT, 'src/main/update-key.js'), path.join(copy, 'src/main/update-key.js'));
  assert.throws(() => writeHelperKey(copy), /no update key/);
});
