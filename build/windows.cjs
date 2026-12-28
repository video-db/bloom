// Builds Record.md for Windows on a Mac, as Call.md 2.0 does: a per-user installer,
// record.md-<version>-win-x64.exe, with its stamp in a dedicated build folder. Run from the checkout:
//   node build/windows.cjs
// A temporary copy of the checkout gets its packages (install scripts off: the Mac's capture
// program is not wanted), then the SDK's Windows capture program from the address and checksum
// the SDK pins, then electron-builder packs Electron for Windows and makes a one-click installer
// into %LOCALAPPDATA%\Programs\record-md that needs no administrator. The installer is not
// code-signed (there is no Windows certificate yet), so SmartScreen warns the first time.
// RECORD_MD_TEST_VERSION=x.y.z gives a test copy its own version for trying an update; never publish one.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');

async function build() {
  const release = require('./preflight').preflight('windows');
  if (process.platform !== 'darwin')
    throw Error('The Windows installer is built on the Mac that holds the release signing folder.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-windows-build-'));
  const run = (cmd, args, env = process.env) =>
    execFileSync(cmd, args, { cwd: dir, stdio: 'inherit', env });
  try {
    for (const folder of ['src', 'build', 'vendor'])
      fs.cpSync(path.join(root, folder), path.join(dir, folder), { recursive: true });
    fs.copyFileSync(path.join(root, 'package-lock.json'), path.join(dir, 'package-lock.json'));
    if (release.test) release.testKeyId = require('./test-identity').configureClient(root, dir);
    const pkg = require(path.join(root, 'package.json'));
    if (process.env.RECORD_MD_TEST_VERSION) {
      if (!/^\d+\.\d+\.\d+$/.test(process.env.RECORD_MD_TEST_VERSION))
        throw Error('RECORD_MD_TEST_VERSION must be x.y.z');
      pkg.version = process.env.RECORD_MD_TEST_VERSION;
    }
    // A test build reads a test update feed (src/main/flags.js); a release build never carries this.
    if (release.test) pkg.recordMdTestBuild = true;
    const name = `record.md-${pkg.version}-win-x64.exe`;
    pkg.build.win = {
      target: [{ target: 'nsis', arch: ['x64'] }],
      icon: 'build/icon.ico',
      executableName: 'Record.md',
      artifactName: name,
    };
    pkg.build.nsis = {
      oneClick: true,
      perMachine: false,
      allowElevation: false,
      runAfterFinish: true,
      createDesktopShortcut: false,
      createStartMenuShortcut: true,
      shortcutName: 'Record.md',
      // The person's recordings and sign-in stay unless they remove them.
      deleteAppDataOnUninstall: false,
      include: 'build/windows-uninstall.nsh', // removes the Open at login entry on uninstall
      artifactName: name,
    };
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2));
    run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error']);

    // The Windows capture program, checked against the SDK's own pin.
    const { RecorderInstaller } = require(path.join(dir, 'node_modules/videodb-capture/dist/capture/installer'));
    const installer = new RecorderInstaller();
    installer.getPlatformInfo = () => ({ platform: 'win32', arch: 'x64', platformKey: 'win32-x64' });
    installer.getBinaryPath = () => path.join(installer.binDir, 'capture.exe');
    if (!installer.getExpectedChecksum()) throw Error('The SDK pins no Windows capture program');
    fs.rmSync(installer.binDir, { recursive: true, force: true });
    await installer.install({ force: true });
    for (const file of ['capture.exe', 'recorder.dll'])
      if (!fs.existsSync(path.join(installer.binDir, file)))
        throw Error(`The Windows capture program has no ${file}`);

    // Usage data's settings from this Mac's environment, for a release build only.
    const analytics = require('./analytics-config').stageAnalytics(release);
    console.log(analytics.line);
    try {
      run(path.join(dir, 'node_modules/.bin/electron-builder'), ['--win', 'nsis', '--x64', '--publish', 'never'],
        { ...process.env, ...analytics.env });
    } finally {
      analytics.remove();
    }
    // The installer is compressed, so its stamp records the fuses the packed executable reports.
    const fuses = await require('./fuses').readFuses(path.join(dir, 'dist/win-unpacked/Record.md.exe'), 'windows');
    const output = require('./source-stamp.cjs').stageBuild(root, { ...release, version: pkg.version, fuses }, 'win', folder => {
      fs.copyFileSync(path.join(dir, 'dist', name), path.join(folder, name));
      return [name];
    });
    console.log(path.join(output, name));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
build().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
