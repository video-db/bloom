// GET only. Each checkpoint repeats all previous checks before reading the next group.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { HOST } = require('./preflight');
const { inventory, feeds, refuseTestFolder } = require('./release-files');
const { digest } = require('./source-stamp.cjs');
const { verifiedPayload } = require('../src/main/updater');

async function verifyLive(version, through = 'pointer', {
  root = path.resolve(__dirname, '../dist/release'), get = fetch, verify = verifiedPayload,
} = {}) {
  refuseTestFolder(root);
  const plan = inventory(version);
  if (!['files', 'feeds', 'pointer'].includes(through)) throw new Error('Expected files, feeds or pointer.');
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const attempt = JSON.parse(read('attempt.json'));
  const names = [...plan.files, ...plan.feeds, plan.pointer];
  if (attempt.version !== version || Object.keys(attempt.files).length !== names.length)
    throw new Error('Wrong version or incomplete attempt.');
  for (const name of names) {
    const local = path.join(root, name);
    const expected = attempt.files[name];
    if (!expected || fs.statSync(local).size !== expected.size || digest(local) !== expected.sha256)
      throw new Error('Changed local file: ' + name);
    if (name.endsWith('.sha256')) {
      const file = name.slice(0, -7);
      if (read(name) !== attempt.files[file].sha256 + '  ' + path.basename(file) + '\n')
        throw new Error('Invalid checksum: ' + name);
    }
  }
  for (const [os, platform] of Object.entries(feeds)) {
    const payload = verify(JSON.parse(read('latest-' + os + '.json')), undefined, platform);
    const packages = plan.packages.filter(p => p.os === os);
    if (payload?.version !== version || Object.keys(payload.files).length !== packages.length)
      throw new Error('Invalid signed feed for ' + os);
    for (const { arch, installer, zip } of packages) {
      const entry = payload.files[arch];
      if (entry?.url !== HOST + '/' + zip || entry.size !== attempt.files[zip].size ||
          entry.sha256 !== attempt.files[zip].sha256 ||
          (os !== 'mac' && entry.packageSha256 !== attempt.files[installer].sha256))
        throw new Error('Feed mismatch for ' + zip);
    }
  }
  if (read(plan.pointer) !== version + '\n') throw new Error('Wrong local version pointer.');

  async function compare(name) {
    const response = await get(HOST + '/' + name, {
      method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(300000),
    });
    if (response.status !== 200) throw new Error(name + ' returned HTTP ' + response.status);
    const expected = attempt.files[name];
    const hash = crypto.createHash('sha256');
    let size = 0;
    for await (const bytes of response.body) {
      size += bytes.length;
      if (size > expected.size) throw new Error('Oversized live file: ' + name);
      hash.update(bytes);
    }
    if (size !== expected.size || hash.digest('hex') !== expected.sha256)
      throw new Error('Live file mismatch: ' + name);
  }
  for (const name of plan.files) await compare(name);
  if (through === 'files') return;
  for (const name of plan.feeds) await compare(name);
  if (through === 'feeds') return;
  await compare(plan.pointer);
}

module.exports = { verifyLive };
if (require.main === module) {
  const [, , version, through] = process.argv;
  verifyLive(version, through).then(
    () => console.log('Verified ' + version + ' through ' + (through || 'pointer')),
    error => { console.error(error.message); process.exitCode = 1; },
  );
}
