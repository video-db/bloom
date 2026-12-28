const test = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');

// Resolve from the SDK because the build tools have their own copy of tar.
const sdk = createRequire(require.resolve('videodb-capture'));
for (const [name, minimum] of Object.entries({ axios: '1.22.0', lodash: '4.18.0', tar: '7.5.24' })) {
  test(`the SDK loads the minimum required version of ${name}`, () => {
    const { version } = sdk(`${name}/package.json`);
    assert.match(version, /^\d+\.\d+\.\d+$/);
    assert.ok(version.localeCompare(minimum, 'en', { numeric: true }) >= 0,
      `Expected ${name} >= ${minimum}, got ${version}`);
  });
}

test('both SDK installers extract the recorder from a local archive', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'recorder-sdk-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'fixture.tar.gz');
  fs.writeFileSync(path.join(root, 'capture'), 'fixture');
  await sdk('tar').create({ cwd: root, file, gzip: true }, ['capture']);

  // Use the Linux layout to avoid platform signing and replace only the download.
  const Installer = sdk('../lib/installer');
  const checksum = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const setup = new Installer({ baseUrl: 'file:', checksums: { 'linux-x64': checksum }, version: '1' });
  setup.platform = 'linux';
  setup.arch = 'x64';
  setup.binDir = path.join(root, 'setup');
  setup.downloadFile = async (_, dest) => fs.copyFileSync(file, dest);
  const skip = process.env.VIDEODB_SKIP_CAPTURE_INSTALL;
  delete process.env.VIDEODB_SKIP_CAPTURE_INSTALL;
  try {
    await setup.install();
  } finally {
    if (skip !== undefined) process.env.VIDEODB_SKIP_CAPTURE_INSTALL = skip;
  }
  assert.equal(setup.isInstalled(), true);
  assert.equal(fs.readFileSync(setup.getBinaryPath(), 'utf8'), 'fixture');

  const { RecorderInstaller } = require('videodb-capture');
  const dest = fs.mkdtempSync(path.join(root, 'runtime-'));
  await new RecorderInstaller().extractTarGz(file, dest);
  assert.equal(fs.readFileSync(path.join(dest, 'capture'), 'utf8'), 'fixture');
});
