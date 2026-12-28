// Builds Record.md for Ubuntu x64 as a Debian package, record.md-<version>-linux-x64.deb, on Ubuntu 22.04
// (so it also installs on newer Ubuntu), without modifying the checkout's SDK or lockfile:
//   node build/linux.cjs /path/to/capture-linux-x64.tar.gz
// The package holds the update helper in resources/install-update (root's once installed) and the
// password prompt's policy. Transfer the entire linux folder to the Mac that holds the release signing folder; build/publish-update.js
// signs the Linux feed with the release key.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');

async function installRecorder(installer, archive) {
  if (installer.getPlatformInfo().platformKey !== 'linux-x64')
    throw Error('Expected the linux-x64 recorder installer');
  const expected = installer.getExpectedChecksum();
  if (!expected) throw Error('The SDK pins no checksum for linux-x64');
  if (createHash('sha256').update(archive).digest('hex') !== expected)
    throw Error('The capture archive does not match the checksum the SDK pins');

  // Supply the same bytes to the SDK for its own verification, extraction and stamp.
  installer.downloadFile = async (_url, destination) => fs.writeFileSync(destination, archive);
  await installer.install({ force: true });
}

// The root update helper checks the signed feed with its own copy of the update key, the one this
// build's src/main/update-key.js holds (a test build's own key, once configureClient has run).
const HELPER_KEY = /^UPDATE_KEY='-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----'$/m;
function writeHelperKey(copy) {
  const helper = path.join(copy, 'build/linux/install-update');
  const file = path.join(copy, 'src/main/update-key.js');
  const { PUBLIC_KEY } = require(file);
  delete require.cache[require.resolve(file)];
  const script = fs.readFileSync(helper, 'utf8');
  if (!HELPER_KEY.test(script)) throw Error('The update helper holds no update key to replace');
  const pem = PUBLIC_KEY.trim();
  if (!/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PUBLIC KEY-----$/.test(pem))
    throw Error('Unexpected update key format');
  fs.writeFileSync(helper, script.replace(HELPER_KEY, () => `UPDATE_KEY='${pem}'`));
}

async function build() {
  const release = require('./preflight').preflight('linux');
  if (process.platform !== 'linux' || process.arch !== 'x64' || process.argv.length !== 3)
    throw Error('Usage on Ubuntu x64: node build/linux.cjs capture-linux-x64.tar.gz');
  const native = fs.readFileSync(process.argv[2]);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-linux-build-'));
  const write = (file, value) => fs.writeFileSync(path.join(dir, file), value);
  const json = (file, value) => write(file, JSON.stringify(value, null, 2));
  const run = (cmd, args, env = process.env) => execFileSync(cmd, args, { cwd: dir, stdio: 'inherit', env });
  try {
    for (const folder of ['src', 'build', 'vendor'])
      fs.cpSync(path.join(root, folder), path.join(dir, folder), { recursive: true });
    if (release.test) release.testKeyId = require('./test-identity').configureClient(root, dir);
    writeHelperKey(dir);
    const pkg = require(path.join(root, 'package.json'));
    const lock = require(path.join(root, 'package-lock.json'));
    json('package-lock.json', lock);
    // A test copy for trying an update gets its own version; it is never published.
    if (process.env.RECORD_MD_TEST_VERSION) {
      if (!/^\d+\.\d+\.\d+$/.test(process.env.RECORD_MD_TEST_VERSION)) throw Error('RECORD_MD_TEST_VERSION must be x.y.z');
      pkg.version = process.env.RECORD_MD_TEST_VERSION;
    }
    // A test build reads a test update feed (src/main/flags.js); a release build never carries this.
    if (release.test) pkg.recordMdTestBuild = true;
    pkg.homepage = 'https://github.com/video-db/bloom';
    pkg.build.extraResources = [{ from: 'build/linux/install-update', to: 'install-update' }];
    pkg.build.linux = {
      target: ['deb'], category: 'AudioVideo', maintainer: 'VideoDB',
      icon: 'icon.png', artifactName: 'record.md-${version}-linux-x64.${ext}',
    };
    // The password prompt names Record.md when the updater runs its helper through pkexec.
    // dpkg installs files with the mode they have here; the prompt's policy must not be writable by others.
    fs.chmodSync(path.join(dir, 'build/linux/com.videodb.record-md.update.policy'), 0o644);
    fs.chmodSync(path.join(dir, 'build/linux/install-update'), 0o755);
    pkg.build.deb = {
      fpm: [`${path.join(dir, 'build/linux/com.videodb.record-md.update.policy')}=/usr/share/polkit-1/actions/com.videodb.record-md.update.policy`],
    };
    // The checked-in Windows icon contains the approved mark as a single 256px PNG.
    const ico = fs.readFileSync(path.join(root, 'build/icon.ico'));
    const offset = ico.readUInt32LE(18);
    const png = ico.subarray(offset, offset + ico.readUInt32LE(14));
    if (png.toString('ascii', 1, 4) !== 'PNG') throw Error('Expected PNG in build/icon.ico');
    write('icon.png', png);
    json('package.json', pkg);
    // The SDK install script would download a recorder before we check the supplied archive.
    run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
    const { RecorderInstaller } = require(path.join(dir, 'node_modules/videodb-capture/dist/capture/installer'));
    await installRecorder(new RecorderInstaller(), native);
    // Usage data's settings from this machine's environment, for a release build only.
    const analytics = require('./analytics-config').stageAnalytics(release);
    console.log(analytics.line);
    try {
      run(path.join(dir, 'node_modules/.bin/electron-builder'), ['--linux', 'deb', '--x64', '--publish', 'never'],
        { ...process.env, ...analytics.env });
    } finally {
      analytics.remove();
    }
    const artifact = 'record.md-' + pkg.version + '-linux-x64.deb';
    // The package is compressed, so its stamp records the fuses the packed executable reports.
    const fuses = await require('./fuses').readFuses(path.join(dir, 'dist/linux-unpacked', pkg.name), 'linux');
    const output = require('./source-stamp.cjs').stageBuild(root, { ...release, version: pkg.version, fuses }, 'linux', folder => {
      fs.copyFileSync(path.join(dir, 'dist', artifact), path.join(folder, artifact));
      return [artifact];
    });
    console.log(path.join(output, artifact));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
module.exports = { installRecorder, writeHelperKey };
if (require.main === module) build().catch(error => { console.error(error.message); process.exitCode = 1; });
