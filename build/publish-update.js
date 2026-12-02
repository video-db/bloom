// Makes a release ready to upload, from what `npm run dist` just built:
//   node build/publish-update.js
// dist/release/ then holds exactly what goes to artifacts.videodb.io/record.md/, laid out as the
// host keeps it: v<version>/ with both DMGs, both update zips and a .sha256 beside each;
// and, at the top, latest-mac.json (the update feed, signed with the release key from
// build/update-key.js) and latest-version.txt (what the install script reads). When the Linux
// package built on Ubuntu (build/linux.cjs) is in dist/, it goes in v<version>/ too, with its own
// signed feed, latest-linux.json. A release carries every platform that is live; `--only linux`
// makes a Linux-only folder for testing an update, never for publishing. Publish it
// through binary-publish (docs/runbook.md, "Publish an update"), which writes the checksums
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
  `Release ${version} ready in ${RELEASE}. In binary-publish, publish ${version} with the ${count} files in v${version}/ and ${shipped.join(', ')}.` +
    (ONLY ? ' This is a test folder for one platform: never publish it.' : ''),
);
