// Prepare all platforms locally. Upload and read-back are separate steps in the runbook.
const { preflight, expectedSigner, checkAttemptSource, HOST } = require('./preflight');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { verifiedPayload } = require('../src/main/updater');
const { verifyDelivery } = require('./verify-mac-signature');
const { outputRoot, buildFolder, unfit, digest } = require('./source-stamp.cjs');
const { inventory, systems, feeds, feedFiles, checkMacFeed, recordAttempt, refuseTestFolder, testMarker } = require('./release-files');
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

// Mac stepping stones from build/update-steps.json: [{ below, version, files: { arm64, x64 } }],
// each file exactly as that version's own feed listed it (url, sha256, size). The version being
// published is left out of its own feed. Absent or empty: no steps.
function macSteps(root, version) {
  const file = path.join(root, 'build', 'update-steps.json');
  if (!fs.existsSync(file)) return [];
  const steps = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(steps)) throw new Error('build/update-steps.json must hold a list of steps.');
  return steps.filter(step => step?.version !== version);
}

// One signed payload per platform, written to its feed file.
function writeFeed(folder, os, files, { version, key, test, publicKey }, steps = []) {
  const platform = feeds[os];
  if (steps.length && os !== 'mac') throw new Error('Only the Mac feed carries steps.');
  const payload = JSON.stringify({
    version, platform, releasedAt: new Date().toISOString(), files, ...(steps.length ? { steps } : {}),
  });
  const signature = crypto.sign(null, Buffer.from(payload), key).toString('base64');
  const feed = { payload, signature };
  if (!verifiedPayload(feed, test ? publicKey : undefined, systems[os]) ||
      (test && verifiedPayload(feed, undefined, systems[os])))
    throw new Error('Feed failed verification for the intended client.');
  for (const name of feedFiles[os])
    fs.writeFileSync(path.join(folder, name), JSON.stringify(feed, null, 2) + '\n');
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

function checkOutput(folder, verifyFeed) {
  refuseTestFolder(folder);
  // A rehearsal copied without its marker still cannot be a release.
  for (const [os, names] of Object.entries(feedFiles)) for (const name of names) {
    const file = path.join(folder, name);
    if (fs.existsSync(file) && !verifyFeed(JSON.parse(fs.readFileSync(file)), undefined, systems[os]))
      throw new Error('Invalid signed feed: ' + name);
  }
}

function prepare(release, {
  root = ROOT, git, verify = verifyDelivery, run = execFileSync, sign = writeFeed, verifyFeed = verifiedPayload,
} = {}) {
  const { version, signer, test, only } = release;
  const host = test ? localBase(release.host) : HOST;
  if (test) {
    if (!['mac', 'linux', 'win'].includes(only)) throw new Error('Choose a test platform.');
    release = { ...release, ...require('./test-identity').testIdentity(root) };
  }
  const plan = inventory(version);
  const steps = test ? [] : macSteps(root, version);
  const dist = outputRoot(root, release);
  const output = path.join(dist, test ? 'test-feed' : 'release');
  if (!test) checkOutput(output, verifyFeed);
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
      if (test && os === 'mac' && !fs.existsSync(source)) continue;
      fs.copyFileSync(source, file);
      const reason = unfit(source, root, release, file);
      if (reason) throw new Error(reason);
      if (os === 'mac') {
        const app = macApp(input, arch);
        const options = { version, arch, signer: test ? expectedSigner(require('../package.json').version) : signer };
        const hash = verify(file, options);
        try {
          run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, archive], { stdio: 'pipe' });
        } catch {
          throw new Error('Cannot archive the Mac app for ' + arch);
        }
        if (hash !== verify(archive, options))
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
    if (test && !updates[only]) throw new Error('No test installer for this version.');
    // The branch may have advanced during the delivery checks.
    if (!test) checkAttemptSource(root, release, git);
    for (const [os, files] of Object.entries(updates)) sign(folder, os, files, release, os === 'mac' ? steps : []);
    if (!test) for (const name of feedFiles.mac)
      checkMacFeed(JSON.parse(fs.readFileSync(path.join(folder, name))), name);
    fs.writeFileSync(path.join(folder, 'latest-version.txt'), version + '\n');
    if (!test) recordAttempt(folder, release);
    fs.rmSync(output, { recursive: true, force: true });
    fs.renameSync(folder, output);
    console.log(test ? 'TEST ONLY — never publish this feed.' : 'Release prepared.');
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
module.exports = { prepare, writeFeed, macSteps, checkReleaseFuses };
