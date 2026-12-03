// Builds Record.md for Ubuntu x64 as a Debian package, record.md-<version>-linux-x64.deb, on Ubuntu 22.04
// (so it also installs on newer Ubuntu), without modifying the checkout's SDK or lockfile:
//   node build/linux.cjs /path/to/capture-linux-x64.tar.gz
// The package holds the update helper in resources/install-update (root's once installed) and the
// password prompt's policy. Copy the .deb into dist/ on the release Mac; build/publish-update.js
// signs the Linux feed with the release key.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const recorderHash = '08ba4f62a2e1c138b7de7cbf5bc563636b71a70052ee741870345ec169e1ceb1';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function build() {
  if (process.platform !== 'linux' || process.arch !== 'x64' || process.argv.length !== 3)
    throw Error('Usage on Ubuntu x64: node build/linux.cjs capture-linux-x64.tar.gz');
  const native = fs.readFileSync(process.argv[2]);
  if (sha256(native) !== recorderHash)
    throw Error('The capture archive does not match the checksum SDK 0.4.3 pins');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-linux-build-'));
  const write = (file, value) => fs.writeFileSync(path.join(dir, file), value);
  const json = (file, value) => write(file, JSON.stringify(value, null, 2));
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: dir, stdio: 'inherit' });
  try {
    for (const folder of ['src', 'build', 'vendor'])
      fs.cpSync(path.join(root, folder), path.join(dir, folder), { recursive: true });
    const pkg = require(path.join(root, 'package.json'));
    const lock = require(path.join(root, 'package-lock.json'));
    json('package-lock.json', lock);
    // A test copy for trying an update gets its own version; it is never published.
    if (process.env.RECORD_MD_TEST_VERSION) {
      if (!/^\d+\.\d+\.\d+$/.test(process.env.RECORD_MD_TEST_VERSION)) throw Error('RECORD_MD_TEST_VERSION must be x.y.z');
      pkg.version = process.env.RECORD_MD_TEST_VERSION;
      // A test copy may use VideoDB's development servers; a release never can.
      if (process.env.RECORD_MD_TEST_SERVERS === 'dev') pkg.recordMdServers = 'dev';
    }
    if (process.env.RECORD_MD_TEST_SERVERS && !process.env.RECORD_MD_TEST_VERSION)
      throw Error('RECORD_MD_TEST_SERVERS is for test copies only: set RECORD_MD_TEST_VERSION too');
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
    run('npm', ['ci', '--no-audit', '--no-fund']);
    const { RecorderInstaller } = require(path.join(dir, 'node_modules/videodb-capture/dist/capture/installer'));
    const installer = new RecorderInstaller();
    if (installer.getExpectedChecksum() !== recorderHash) throw Error('SDK recorder checksum mismatch');
    // Supply our verified archive to the normal installer; it validates and stamps the bundle.
    installer.downloadFile = async (_url, destination) => fs.writeFileSync(destination, native);
    await installer.install({ force: true });
    run('npm', ['run', 'dist', '--', '--linux', 'deb', '--x64', '--publish', 'never']);
    const artifact = 'record.md-' + pkg.version + '-linux-x64.deb';
    fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
    fs.copyFileSync(path.join(dir, 'dist', artifact), path.join(root, 'dist', artifact));
    require('./source-stamp.cjs').writeStamp(path.join(root, 'dist', artifact), {
      root,
      test: process.env.RECORD_MD_TEST_VERSION,
      servers: process.env.RECORD_MD_TEST_SERVERS,
    });
    console.log(path.join(root, 'dist', artifact));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
build().catch(error => { console.error(error.message); process.exitCode = 1; });
