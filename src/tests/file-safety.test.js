// What Record.md writes itself (the recorder writes the recordings): preferences, the sign-in,
// the library and pending work. Each is written whole or not at all, only this user can read it,
// a link is never followed into another file, and a data folder replaced while Record.md runs
// (moved away and another put in its place, or made a link elsewhere) is never written in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { atomicWrite, pinFolder } = require('../engine/videodb/files');
const { createPrefs } = require('../main/prefs');
const { createCredentialStore } = require('../engine/videodb/credentials');
const { createRecordingCache } = require('../engine/videodb/cache');
const { createOperationJournal } = require('../engine/videodb/journal');

const links = process.platform !== 'win32'; // making a link needs an administrator on Windows
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const scope = 'a'.repeat(64);
// Another folder, with a file Record.md must never touch.
const elsewhere = (root) => {
  const dir = path.join(root, 'elsewhere');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'library.json'), 'not Record.md’s');
  return dir;
};

test('preferences are written whole, for this user only, and never through a link at the old fixed name', { skip: !links }, (t) => {
  const root = temp(t);
  const data = path.join(root, 'Record.md');
  fs.mkdirSync(data);
  const file = path.join(data, 'prefs.json');
  const other = path.join(root, 'other.txt');
  fs.writeFileSync(other, 'kept');
  // Earlier versions wrote prefs.json.tmp and renamed it: a link left there was written through.
  fs.symlinkSync(other, `${file}.tmp`);
  const prefs = createPrefs(file);
  assert(prefs.set('speakerNotes', 'private words'));
  assert.equal(fs.readFileSync(other, 'utf8'), 'kept');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).speakerNotes, 'private words');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'speaker notes are this user’s alone');
  assert.deepEqual(fs.readdirSync(data).sort(), ['prefs.json', 'prefs.json.tmp'], 'no temporary file is left');
});

test('a data folder replaced by another while Record.md runs is not written in', (t) => {
  const root = temp(t);
  const data = path.join(root, 'videodb-prod');
  fs.mkdirSync(data);
  const cache = createRecordingCache(path.join(data, 'library.json'));
  const journal = createOperationJournal(path.join(data, 'operations.json'));
  const credentials = createCredentialStore({ file: path.join(data, 'credentials.json') });
  cache.save(scope, [{ id: 'r1', title: 'Mine' }]);
  // Moved away, and another copy's folder put in its place (a restore, a sync).
  fs.renameSync(data, path.join(root, 'moved'));
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'library.json'), 'another copy’s');
  assert.throws(() => cache.save(scope, [{ id: 'r2', title: 'Mine' }]), { code: 'storage' });
  assert.throws(
    () => journal.put({ scopeId: scope, key: 'k', kind: 'rename', state: 'pending', title: 't' }),
    { code: 'storage' },
  );
  assert.throws(() => credentials.writeToken({ token: 'synthetic', userId: 'u-1' }), { code: 'credential-storage' });
  assert.deepEqual(fs.readdirSync(data), ['library.json']);
  assert.equal(fs.readFileSync(path.join(data, 'library.json'), 'utf8'), 'another copy’s');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'moved', 'library.json'))).scopes[scope][0].id, 'r1');
});

test('a data folder made a link to somewhere else is not followed', { skip: !links }, (t) => {
  const root = temp(t);
  const data = path.join(root, 'videodb-prod');
  fs.mkdirSync(data);
  const file = path.join(data, 'library.json');
  atomicWrite(file, '{}');
  const away = elsewhere(root);
  fs.rmSync(data, { recursive: true });
  fs.symlinkSync(away, data);
  assert.throws(() => atomicWrite(file, '{"mine":true}'), { code: 'EFOLDERMOVED' });
  assert.equal(fs.readFileSync(path.join(away, 'library.json'), 'utf8'), 'not Record.md’s');
  assert.deepEqual(fs.readdirSync(away), ['library.json']);
});

test('a folder that is a link from the start keeps working; one that is gone is made again where it was', { skip: !links }, (t) => {
  const root = temp(t);
  const real = path.join(root, 'real');
  fs.mkdirSync(real);
  const data = path.join(root, 'linked');
  fs.symlinkSync(real, data);
  pinFolder(data);
  atomicWrite(path.join(data, 'library.json'), '1');
  atomicWrite(path.join(data, 'library.json'), '2');
  assert.equal(fs.readFileSync(path.join(real, 'library.json'), 'utf8'), '2');
  // Gone (the person deleted it): made again in the same place, owner only.
  const plain = path.join(root, 'Record.md', 'videodb-prod');
  atomicWrite(path.join(plain, 'operations.json'), '1');
  fs.rmSync(path.join(root, 'Record.md'), { recursive: true });
  atomicWrite(path.join(plain, 'operations.json'), '2');
  assert.equal(fs.readFileSync(path.join(plain, 'operations.json'), 'utf8'), '2');
  assert.equal(fs.statSync(plain).mode & 0o777, 0o700);
  // Gone, with a link put where its parent was: not followed.
  const away = elsewhere(root);
  fs.rmSync(path.join(root, 'Record.md'), { recursive: true });
  fs.symlinkSync(away, path.join(root, 'Record.md'));
  assert.throws(() => atomicWrite(path.join(plain, 'operations.json'), '3'), { code: 'EFOLDERMOVED' });
  assert.deepEqual(fs.readdirSync(away), ['library.json']);
});

test('the files’ names are fixed: a title never becomes a path', (t) => {
  const data = path.join(temp(t), 'videodb-prod');
  const cache = createRecordingCache(path.join(data, 'library.json'));
  const journal = createOperationJournal(path.join(data, 'operations.json'));
  const title = `..${path.sep}..${path.sep}escaped`;
  cache.save(scope, [{ id: 'r1', title }]);
  journal.put({ scopeId: scope, key: 'rename:r1', kind: 'rename', state: 'pending', title });
  assert.deepEqual(fs.readdirSync(data).sort(), ['library.json', 'operations.json']);
  assert.deepEqual(fs.readdirSync(path.dirname(data)), ['videodb-prod']);
});
