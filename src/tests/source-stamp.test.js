const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeStamp, unfit } = require('../../build/source-stamp.cjs');

test('a release refuses a test copy, an unstamped one and one built from other code', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-stamp-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of ['src', 'build', 'vendor']) fs.mkdirSync(path.join(root, dir));
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  fs.writeFileSync(path.join(root, 'package-lock.json'), '{}');
  fs.writeFileSync(path.join(root, 'src', 'a.js'), 'one');
  const file = path.join(root, 'record.md-2.5.0-win-x64.exe');
  fs.writeFileSync(file, 'MZ');
  assert.match(unfit(file, root), /no .*build\.json/);
  writeStamp(file, { root });
  assert.equal(unfit(file, root), null);
  writeStamp(file, { root, test: '2.5.0' });
  assert.match(unfit(file, root), /test copy/);
  writeStamp(file, { root });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(`${file}.build.json`, 'utf8'))), ['source', 'test']);
  fs.writeFileSync(path.join(root, 'src', 'a.js'), 'two');
  assert.match(unfit(file, root), /other code/);
});
