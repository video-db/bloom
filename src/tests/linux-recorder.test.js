const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('build files contain no hardcoded recorder checksums', () => {
  const build = path.resolve(__dirname, '../../build');
  for (const name of fs.readdirSync(build, { recursive: true })) {
    const file = path.join(build, name);
    if (!fs.statSync(file).isFile()) continue;
    let text = fs.readFileSync(file, 'utf8');
    if (name === 'release-identity.json') {
      const identities = JSON.parse(text);
      for (const identity of Object.values(identities)) delete identity.updateSpkiSha256;
      text = JSON.stringify(identities);
    }
    assert.doesNotMatch(text, /[a-f0-9]{64}/i, 'Unexpected checksum in ' + name);
  }
});

test('Linux installs the exact archive verified against the SDK pin and refuses other bytes first', async t => {
  const { installRecorder } = require('../../build/linux.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linux-recorder-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archive = Buffer.from('stand-in recorder archive');
  const destination = path.join(dir, 'capture.tar.gz');
  const pin = createHash('sha256').update(archive).digest('hex');
  const installer = {
    getPlatformInfo: () => ({ platform: 'linux', arch: 'x64', platformKey: 'linux-x64' }),
    getExpectedChecksum: () => pin,
    async install(options) {
      assert.deepEqual(options, { force: true });
      await this.downloadFile('unused', destination);
    },
  };
  await installRecorder(installer, archive);
  assert.deepEqual(fs.readFileSync(destination), archive);

  const blocked = { ...installer, install: assert.fail };
  await assert.rejects(installRecorder(blocked, Buffer.from('wrong archive')), {
    message: 'The capture archive does not match the checksum the SDK pins',
  });
  await assert.rejects(installRecorder({ ...blocked, getExpectedChecksum: () => undefined }, archive), /no checksum/);
  await assert.rejects(installRecorder({
    ...blocked, getPlatformInfo: () => ({ platform: 'win32', arch: 'x64', platformKey: 'win32-x64' }),
  }, archive), /linux-x64/);
});
