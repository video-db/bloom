const fs = require('node:fs');
const path = require('node:path');
const { digest } = require('./source-stamp.cjs');
const { MAC_FEED_PLATFORM } = require('../src/main/updater');

const systems = { mac: 'darwin', win: 'win32', linux: 'linux' };
const feeds = { ...systems, mac: MAC_FEED_PLATFORM };
// Each platform's signed feed file, as src/main/updater.js reads it, in upload order.
const feedFiles = {
  mac: ['latest-mac.json'],
  win: ['latest-win.json'],
  linux: ['latest-linux.json'],
};
const pointer = 'latest-version.txt';

function checkMacFeed(feed, name) {
  if (JSON.parse(feed.payload)?.platform !== feeds.mac)
    throw new Error(`${name} must have platform ${feeds.mac}.`);
}

const testMarker = 'TEST-ONLY';
function refuseTestFolder(folder) {
  if (fs.existsSync(path.join(folder, testMarker))) throw new Error('Refusing a test feed folder.');
}

function inventory(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected version x.y.z.');
  const packages = [];
  for (const [os, arch, ext] of [
    ['mac', 'arm64', 'dmg'], ['mac', 'x64', 'dmg'], ['win', 'x64', 'exe'], ['linux', 'x64', 'deb'],
  ]) {
    const base = `v${version}/record.md-${version}-${os}-${arch}`;
    packages.push({ os, arch, installer: base + '.' + ext, zip: base + '.zip' });
  }
  const files = packages.flatMap(({ installer, zip }) => [installer, installer + '.sha256', zip, zip + '.sha256']);
  return { packages, files, feeds: Object.values(feedFiles).flat(), pointer };
}

function recordAttempt(root, { version, attempt, branch, sha, signer, dir }) {
  const files = {};
  function add(name, architecture, signedBy) {
    const file = path.join(root, name);
    files[name] = { size: fs.statSync(file).size, sha256: digest(file), signer: signedBy, architecture };
  }
  for (const { os, arch, installer, zip } of inventory(version).packages) {
    for (const name of [installer, zip]) {
      add(name, arch, os === 'mac' ? signer : null);
      add(name + '.sha256', arch, null);
    }
  }
  for (const [os, names] of Object.entries(feedFiles))
    for (const name of names)
      add(name, os === 'mac' ? ['arm64', 'x64'] : ['x64'], 'Ed25519 (bundled update key)');
  add(pointer, null, null);
  const data = JSON.stringify({ version, attempt, branch, sha, utc: new Date().toISOString(), files }, null, 2) + '\n';
  for (const folder of [dir, root]) fs.writeFileSync(path.join(folder, 'attempt.json'), data, { flag: 'wx' });
}

module.exports = { refuseTestFolder, testMarker, inventory, systems, feeds, feedFiles, checkMacFeed, recordAttempt };
