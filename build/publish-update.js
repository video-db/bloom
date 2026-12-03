// Makes a release ready to upload, from what `npm run dist` just built:
//   node build/publish-update.js
// dist/release/ then holds exactly what goes to artifacts.videodb.io/record.md/, laid out as the
// host keeps it: v<version>/ with both DMGs, both update zips and a .sha256 beside each;
// and, at the top, latest-mac.json (the update feed, signed with the release key from
// build/update-key.js) and latest-version.txt (what the install script reads). When the Linux
// package built on Ubuntu (build/linux.cjs) is in dist/, it goes in v<version>/ too, with its own
// signed feed, latest-linux.json. A release carries every platform that is live, and is made only
// from a clean checkout of origin/main (checked below); `--only linux|win32` makes a one-platform
// folder for testing an update, never for publishing. Publish it
// through VideoDB's artifacts publisher (docs/runbook.md, "Publish an update"), which writes the checksums
// and latest-version.txt itself and moves the pointers last.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { KEY_FILE } = require('./update-key');
const { verifiedPayload } = require('../src/main/updater');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const HOST =
  process.env.RECORD_MD_UPDATE_BASE || 'https://artifacts.videodb.io/record.md';
// A test feed (`--only <platform>`) may name a test copy's version (RECORD_MD_TEST_VERSION); a release
// always uses package.json's.
const version =
  process.argv.includes('--only') && process.env.RECORD_MD_TEST_VERSION
    ? process.env.RECORD_MD_TEST_VERSION
    : require('../package.json').version;
const BUILDS = { arm64: 'mac-arm64', x64: 'mac' };
const RELEASE = path.join(DIST, 'release');
const FOLDER = path.join(RELEASE, `v${version}`);

const plist = (app, key) =>
  execFileSync('/usr/bin/plutil', [
    '-extract',
    key,
    'raw',
    '-o',
    '-',
    path.join(app, 'Contents', 'Info.plist'),
  ])
    .toString()
    .trim();

// As the host keeps them: "<sha256>  <name>" on one line, beside the file.
function checksum(file) {
  const sha = crypto
    .createHash('sha256')
    .update(fs.readFileSync(file))
    .digest('hex');
  fs.writeFileSync(`${file}.sha256`, `${sha}  ${path.basename(file)}\n`);
  return sha;
}

const ONLY = process.argv.includes('--only')
  ? process.argv[process.argv.indexOf('--only') + 1]
  : null;
// A release (not a `--only` test folder) is built from the merged commit and carries every
// platform ever shipped: a version without latest-win.json or latest-linux.json removes that feed,
// and those copies would never find an update again (learned on Call.md).
if (!ONLY) {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT }).toString().trim();
  git('fetch', '-q', 'origin', 'main');
  if (git('status', '--porcelain'))
    throw new Error('The checkout has changes: release files are built from a clean checkout of origin/main.');
  if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main'))
    throw new Error('This checkout is not origin/main: release files are built only from the merged main.');
  const header = (file, bytes) => {
    const head = Buffer.alloc(bytes.length);
    const fd = fs.openSync(file, 'r');
    try {
      fs.readSync(fd, head, 0, head.length, 0);
    } finally {
      fs.closeSync(fd);
    }
    return head.equals(bytes);
  };
  const deb = path.join(DIST, `record.md-${version}-linux-x64.deb`);
  const exe = path.join(DIST, `record.md-${version}-win-x64.exe`);
  const missing = [deb, exe].filter((f) => !fs.existsSync(f)).map((f) => path.basename(f));
  if (missing.length)
    throw new Error(`A release carries every platform: ${missing.join(' and ')} not in dist/. Build them from this commit (build/linux.cjs on Ubuntu, build/windows.cjs here).`);
  if (!header(deb, Buffer.from('!<arch>\ndebian-binary', 'latin1')))
    throw new Error(`${path.basename(deb)} is not a Debian package.`);
  if (!header(exe, Buffer.from('MZ', 'latin1')))
    throw new Error(`${path.basename(exe)} is not a Windows program.`);
  for (const file of [deb, exe]) {
    const reason = require('./source-stamp.cjs').unfit(file, ROOT);
    if (reason) throw new Error(reason);
  }
}
const key = crypto.createPrivateKey(fs.readFileSync(KEY_FILE));
// Signs a feed's payload and checks that the app accepts it with the key it ships with.
function writeFeed(name, platform, files) {
  const payload = JSON.stringify({
    version,
    platform,
    releasedAt: new Date().toISOString(),
    files,
  });
  const feed = {
    payload,
    signature: crypto
      .sign(null, Buffer.from(payload, 'utf8'), key)
      .toString('base64'),
  };
  if (!verifiedPayload(feed, undefined, platform))
    throw new Error('The feed does not verify with src/main/update-key.js.');
  fs.writeFileSync(path.join(RELEASE, name), JSON.stringify(feed, null, 2) + '\n');
}

fs.rmSync(RELEASE, { recursive: true, force: true });
fs.mkdirSync(FOLDER, { recursive: true });
const shipped = [];
const files = {};
for (const [arch, folder] of ONLY ? [] : Object.entries(BUILDS)) {
  const app = path.join(DIST, folder, 'Record.md.app');
  const dmg = path.join(DIST, `record.md-${version}-mac-${arch}.dmg`);
  for (const needed of [app, dmg])
    if (!fs.existsSync(needed))
      throw new Error(`No ${arch} build at ${needed}; run npm run dist first.`);
  if (plist(app, 'CFBundleShortVersionString') !== version)
    throw new Error(`The ${arch} build is not version ${version}; build again.`);
  const shippedDmg = path.join(FOLDER, path.basename(dmg));
  fs.copyFileSync(dmg, shippedDmg);
  checksum(shippedDmg);
  // ditto keeps the app's signature, links and permissions as a Mac copy would.
  const name = `record.md-${version}-mac-${arch}.zip`;
  const zip = path.join(FOLDER, name);
  execFileSync('/usr/bin/ditto', [
    '-c',
    '-k',
    '--sequesterRsrc',
    '--keepParent',
    app,
    zip,
  ]);
  files[arch] = {
    url: `${HOST}/v${version}/${name}`,
    sha256: checksum(zip),
    size: fs.statSync(zip).size,
  };
}

if (!ONLY) {
  writeFeed('latest-mac.json', 'darwin', files);
  shipped.push('latest-mac.json');
}

// VideoDB's artifacts publisher takes only zips as update packages, so on Windows and Linux the
// update is a zip holding the installer or the package alone; the bare file ships too, for people
// to download.
function updateZip(shipped) {
  const zip = shipped.replace(/\.(exe|deb)$/, '.zip');
  fs.rmSync(zip, { force: true });
  execFileSync('/usr/bin/zip', ['-j', '-X', '-q', zip, shipped]);
  return {
    x64: {
      url: `${HOST}/v${version}/${path.basename(zip)}`,
      sha256: checksum(zip),
      size: fs.statSync(zip).size,
      // The installer's or package's own: Linux's root helper checks the package against it.
      packageSha256: checksum(shipped),
    },
  };
}

// Linux: the package, zipped, is the update; the helper checks the package again before apt
// installs it.
const deb = path.join(DIST, `record.md-${version}-linux-x64.deb`);
if ((!ONLY || ONLY === 'linux') && fs.existsSync(deb)) {
  const shippedDeb = path.join(FOLDER, path.basename(deb));
  fs.copyFileSync(deb, shippedDeb);
  checksum(shippedDeb);
  writeFeed('latest-linux.json', 'linux', updateZip(shippedDeb));
  shipped.push('latest-linux.json');
} else if (ONLY === 'linux') {
  throw new Error(`No Linux package at ${deb}; build it on Ubuntu with build/linux.cjs.`);
}

// Windows: the installer, zipped, is the update; it runs silently over the installed Record.md on quit.
const exe = path.join(DIST, `record.md-${version}-win-x64.exe`);
if ((!ONLY || ONLY === 'win32') && fs.existsSync(exe)) {
  const shippedExe = path.join(FOLDER, path.basename(exe));
  fs.copyFileSync(exe, shippedExe);
  checksum(shippedExe);
  writeFeed('latest-win.json', 'win32', updateZip(shippedExe));
  shipped.push('latest-win.json');
} else if (ONLY === 'win32') {
  throw new Error(`No Windows installer at ${exe}; build it with build/windows.cjs.`);
}

fs.writeFileSync(path.join(RELEASE, 'latest-version.txt'), `${version}\n`);
const count = fs.readdirSync(FOLDER).length;
console.log(
  `Release ${version} ready in ${RELEASE}. In VideoDB's artifacts publisher, publish ${version} with the ${count} files in v${version}/ and ${shipped.join(', ')}.` +
    (ONLY ? ' This is a test folder for one platform: never publish it.' : ''),
);
