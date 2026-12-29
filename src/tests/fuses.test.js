const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FuseV1Options } = require('@electron/fuses');
const { SENTINEL, FuseState } = require('@electron/fuses/dist/constants');
const { fuseSettings, fuseConfig, readFuses, applyFuses } = require('../../build/fuses');
const { checkReleaseFuses } = require('../../build/publish-update');
const { buildFolder, writeStamp } = require('../../build/source-stamp.cjs');
const afterPack = require('../../build/afterPack');

// Electron 45.8.2's own wire: RunAsNode, NODE_OPTIONS, --inspect, file:// privileges and
// WebAssembly trap handlers on; the rest off.
const ELECTRON_DEFAULT = '101100011';

function fakeElectron(file, wire = ELECTRON_DEFAULT) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([
    Buffer.from('binary'), Buffer.from(SENTINEL), Buffer.from([1, wire.length]), Buffer.from(wire), Buffer.from('rest'),
  ]));
}

function wireOf(file) {
  const bytes = fs.readFileSync(file);
  const at = bytes.indexOf(SENTINEL) + SENTINEL.length;
  return bytes.subarray(at + 2, at + 2 + bytes[at + 1]).toString('latin1');
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-fuses-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const quiet = (t) => t.mock.method(console, 'log', () => {});

test('a release turns off running as Node, NODE_OPTIONS, the inspector and cookie encryption on every platform', () => {
  const common = {
    RunAsNode: false,
    EnableCookieEncryption: false,
    EnableNodeOptionsEnvironmentVariable: false,
    EnableNodeCliInspectArguments: false,
    OnlyLoadAppFromAsar: true,
    GrantFileProtocolExtraPrivileges: true,
  };
  // Only the Mac gets the app.asar hash from electron-builder 24.
  assert.deepEqual(fuseSettings('mac'), { ...common, EnableEmbeddedAsarIntegrityValidation: true });
  assert.deepEqual(fuseSettings('windows'), { ...common, EnableEmbeddedAsarIntegrityValidation: false });
  assert.deepEqual(fuseSettings('linux'), { ...common, EnableEmbeddedAsarIntegrityValidation: false });
  // The wire positions @electron/fuses writes; 6 (V8 snapshot) and 8 keep Electron's default.
  assert.deepEqual(fuseConfig('mac'), { version: '1', 0: false, 1: false, 2: false, 3: false, 4: true, 5: true, 7: true });
  assert.deepEqual(fuseConfig('linux'), { version: '1', 0: false, 1: false, 2: false, 3: false, 4: false, 5: true, 7: true });
  assert.throws(() => fuseSettings('darwin'), /Unknown fuse platform/);
});

test('the packaging hook sets the fuses in the Windows and Linux executables', async (t) => {
  quiet(t);
  for (const [platform, executable] of [['linux', 'record-md'], ['windows', 'Record.md.exe']]) {
    const appOutDir = tempDir(t);
    fakeElectron(path.join(appOutDir, executable));
    await afterPack({
      appOutDir,
      packager: { platform: { name: platform }, executableName: 'record-md', appInfo: { productFilename: 'Record.md' } },
    });
    assert.equal(wireOf(path.join(appOutDir, executable)), '000001011', platform);
  }
});

test('the Mac fuses are written to the Electron framework, before the app is signed', async (t) => {
  quiet(t);
  const app = path.join(tempDir(t), 'Record.md.app');
  const framework = path.join(app, 'Contents/Frameworks/Electron Framework.framework/Electron Framework');
  fakeElectron(framework);
  assert.equal((await applyFuses(app, 'mac')).RunAsNode, false);
  assert.equal(wireOf(framework), '000011011');
  // Writing a fuse changes the binary, so it must come before finishApp seals the bundle.
  const hook = fs.readFileSync(require.resolve('../../build/afterPack'), 'utf8');
  assert.ok(hook.indexOf('await fuses(appPath)') > 0);
  assert.ok(hook.indexOf('await fuses(appPath)') < hook.indexOf('await finishApp(appPath'));
});

test('a packaged binary whose fuses did not take fails the build', async (t) => {
  quiet(t);
  const file = path.join(tempDir(t), 'record-md');
  fakeElectron(file);
  await assert.rejects(applyFuses(file, 'linux', { flip: async () => 1 }), /RunAsNode is on/);
  fakeElectron(file, '00r');
  await assert.rejects(readFuses(file, 'linux'), /EnableNodeOptionsEnvironmentVariable is not set/);
});

test('publish refuses a release whose packages do not report the fuses', async (t) => {
  const root = tempDir(t);
  for (const dir of ['src', 'build', 'vendor']) fs.mkdirSync(path.join(root, dir));
  for (const file of ['package.json', 'package-lock.json']) fs.writeFileSync(path.join(root, file), '{}');
  const release = { version: '3.1.0', attempt: 1, test: false };
  const good = { version: '1' };
  for (const [name, on] of Object.entries(fuseSettings('mac')))
    good[FuseV1Options[name]] = on ? FuseState.ENABLE : FuseState.DISABLE;
  const stamp = (platform, folder, fuses) => {
    const dir = buildFolder(root, release, folder);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `record.md-3.1.0-${folder}-x64.${folder === 'win' ? 'exe' : 'deb'}`);
    fs.writeFileSync(file, 'package');
    writeStamp(file, { root, fuses: fuses && { ...fuseSettings(platform), ...fuses } });
  };
  const read = (wire) => async () => wire;
  stamp('windows', 'win', {});
  stamp('linux', 'linux', {});
  await checkReleaseFuses(release, { root, read: read(good) });

  const runAsNode = { ...good, 0: FuseState.ENABLE };
  await assert.rejects(checkReleaseFuses(release, { root, read: read(runAsNode) }),
    /fuses are not set in record\.md-3\.1\.0-mac-arm64\.dmg: RunAsNode is on/);
  await assert.rejects(checkReleaseFuses(release, { root, read: read({ ...good, 4: FuseState.DISABLE }) }),
    /EnableEmbeddedAsarIntegrityValidation is off/);

  stamp('windows', 'win', { RunAsNode: true });
  await assert.rejects(checkReleaseFuses(release, { root, read: read(good) }), /win-x64\.exe does not report Electron fuse RunAsNode off/);
  stamp('windows', 'win', {});
  stamp('linux', 'linux', { EnableNodeCliInspectArguments: true });
  await assert.rejects(checkReleaseFuses(release, { root, read: read(good) }), /EnableNodeCliInspectArguments off/);
  // A stamp made before the fuses were set records none.
  stamp('linux', 'linux', null);
  await assert.rejects(checkReleaseFuses(release, { root, read: read(good) }), /linux-x64\.deb does not report/);
  fs.rmSync(buildFolder(root, release, 'linux'), { recursive: true });
  await assert.rejects(checkReleaseFuses(release, { root, read: read(good) }), /no build stamp/);
});
