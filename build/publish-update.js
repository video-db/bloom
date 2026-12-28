// Prepare all platforms locally. Upload and read-back are separate steps in the runbook.
const { preflight, checkAttemptSource, HOST } = require('./preflight');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { verifiedPayload } = require('../src/main/updater');
const { verifyDelivery } = require('./verify-mac-signature');
const { outputRoot, buildFolder, unfit, digest } = require('./source-stamp.cjs');
const { inventory, feeds, recordAttempt, refuseTestFolder, testMarker } = require('./release-files');
const { readFuses, checkFuseStates } = require('./fuses');

const ROOT = path.join(__dirname, '..');

function checksum(file) {
  const sha = digest(file);
  fs.writeFileSync(file + '.sha256', sha + '  ' + path.basename(file) + '\n');
  return sha;
}

function checkHeader(file, prefix) {
  const header = Buffer.alloc(prefix.length);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, header, 0, header.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (header.toString() !== prefix) throw new Error('Invalid installer: ' + path.basename(file));
}

function localBase(value) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/[^?#\\]*)?$/.test(value))
    throw new Error('Set an HTTP loopback base for test feeds.');
  return new URL(value).href.replace(/\/$/, '');
}

function writeFeed(folder, os, files, { version, key, test, publicKey }) {
  const platform = feeds[os];
  const payload = JSON.stringify({ version, platform, releasedAt: new Date().toISOString(), files });
  const signature = crypto.sign(null, Buffer.from(payload), key).toString('base64');
  const feed = { payload, signature };
  if (!verifiedPayload(feed, test ? publicKey : undefined, platform) ||
      (test && verifiedPayload(feed, undefined, platform)))
    throw new Error('Feed failed verification for the intended client.');
  fs.writeFileSync(path.join(folder, 'latest-' + os + '.json'), JSON.stringify(feed, null, 2) + '\n');
}

const macApp = (input, arch) => path.join(input, arch === 'arm64' ? 'mac-arm64' : 'mac', 'Record.md.app');

// Every package of a release must report Record.md's Electron fuses. The Mac apps are read
// directly (prepare then checks that each DMG and zip holds the same signed app); the Windows
// and Linux installers are compressed, so their stamps carry what the packed executable reported.
async function checkReleaseFuses(release, { root = ROOT, read } = {}) {
  for (const { os, arch, installer } of inventory(release.version).packages) {
    const input = buildFolder(root, release, os);
    const name = path.basename(installer);
    if (os === 'mac') {
      await readFuses(macApp(input, arch), 'mac', { read, label: name });
      continue;
    }
    let stamp;
    try {
      stamp = JSON.parse(fs.readFileSync(path.join(input, name) + '.build.json', 'utf8'));
    } catch {
      throw new Error(name + ' has no build stamp to read its Electron fuses from.');
    }
    checkFuseStates(stamp.fuses, os === 'win' ? 'windows' : 'linux', name);
  }
}

function prepare(release, {
  root = ROOT, git, verify = verifyDelivery, run = execFileSync, sign = writeFeed,
} = {}) {
  const { version, signer, test, only } = release;
  const host = test ? localBase(release.host) : HOST;
  if (test) {
    if (!['linux', 'win'].includes(only)) throw new Error('Choose a test platform.');
    release = { ...release, ...require('./test-identity').testIdentity(root) };
  }
  const plan = inventory(version);
  const dist = outputRoot(root, release);
  const output = path.join(dist, test ? 'test-feed' : 'release');
  if (!test) refuseTestFolder(output);
  const folder = fs.mkdtempSync(path.join(dist, 'preparing-'));
  try {
    if (test) fs.writeFileSync(path.join(folder, testMarker), 'Never publish this folder.\n');
    fs.mkdirSync(path.join(folder, 'v' + version));
    const updates = {};
    for (const { os, arch, installer, zip } of plan.packages) {
      if (test && only !== os) continue;
      const input = buildFolder(root, release, os);
      const source = path.join(input, path.basename(installer));
      const file = path.join(folder, installer);
      const archive = path.join(folder, zip);
      fs.copyFileSync(source, file);
      const reason = unfit(source, root, release, file);
      if (reason) throw new Error(reason);
      if (os === 'mac') {
        const app = macApp(input, arch);
        run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, archive]);
        const options = { version, arch, signer };
        if (verify(file, options) !== verify(archive, options))
          throw new Error('DMG and ZIP contain different Mac apps for ' + arch);
      } else {
        checkHeader(file, os === 'win' ? 'MZ' : '!<arch>\ndebian-binary');
        run('zip', ['-j', '-X', '-q', archive, file]);
      }
      const packageSha256 = checksum(file);
      updates[os] ??= {};
      updates[os][arch] = {
        url: host + '/' + zip, sha256: checksum(archive), size: fs.statSync(archive).size,
        ...(os === 'mac' ? {} : { packageSha256 }),
      };
    }
    // The branch may have advanced during the delivery checks.
    if (!test) checkAttemptSource(root, release, git);
    for (const [os, files] of Object.entries(updates)) sign(folder, os, files, release);
    fs.writeFileSync(path.join(folder, 'latest-version.txt'), version + '\n');
    if (!test) recordAttempt(folder, release);
    fs.rmSync(output, { recursive: true, force: true });
    fs.renameSync(folder, output);
    console.log((test ? 'TEST ONLY — never publish ' : 'Prepared ') + output);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

if (require.main === module) {
  if (process.argv.length !== 2) throw new Error('Publish takes no test options. See build/test-feed.js.');
  const release = preflight('publish');
  checkReleaseFuses(release).then(() => prepare(release)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { prepare, checkReleaseFuses };
