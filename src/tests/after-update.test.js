// Starting after an update: Record.md clears its own stale Screen Recording entry only when it
// was updated, is installed, and can no longer record the screen; setup then says why.
const test = require('node:test');
const assert = require('node:assert/strict');
const { afterUpdate } = require('../main/after-update');

const prefsWith = (values) => {
  const saved = { ...values };
  return {
    all: () => ({ ...saved }),
    set: (key, value) => (saved[key] = value),
  };
};
const run = (
  values,
  { packaged = true, screen = 'denied', version = '2.3.10' } = {},
) => {
  const prefs = prefsWith(values);
  let resets = 0;
  const updated = afterUpdate({
    version,
    prefs,
    packaged,
    screenStatus: () => screen,
    reset: () => resets++,
  });
  return { updated, resets, lastVersion: prefs.all().lastVersion };
};

test('after an update with Screen Recording gone, the stale entry is cleared once', () => {
  assert.deepEqual(run({ onboardingComplete: true, lastVersion: '2.3.9' }), {
    updated: true,
    resets: 1,
    lastVersion: '2.3.10',
  });
  // From a build that did not note its version: still an update, once setup was done.
  assert.equal(
    run({ onboardingComplete: true, lastVersion: '' }).updated,
    true,
  );
});

test('nothing is cleared when it is not needed', () => {
  // Same version as last time: a restart, not an update.
  assert.deepEqual(run({ onboardingComplete: true, lastVersion: '2.3.10' }), {
    updated: false,
    resets: 0,
    lastVersion: '2.3.10',
  });
  // Screen Recording still works after the update.
  assert.equal(
    run(
      { onboardingComplete: true, lastVersion: '2.3.9' },
      { screen: 'granted' },
    ).resets,
    0,
  );
  // First run: setup asks anyway, and there is nothing stale.
  const first = run({ onboardingComplete: false, lastVersion: '' });
  assert.equal(first.resets, 0);
  assert.equal(
    first.lastVersion,
    '2.3.10',
    'the version is noted for next time',
  );
  // From source: never touch the permissions of the installed app.
  assert.equal(
    run({ onboardingComplete: true, lastVersion: '2.3.9' }, { packaged: false })
      .resets,
    0,
  );
});

test('setup says why the permission is needed again, until it is on', async () => {
  const { permissions } = await import('../ui/onboarding/views.js');
  const flow = {
    screenAsked: false,
    screenReturned: false,
    micAsking: false,
    micDenied: false,
  };
  const state = (extra) => ({
    permissions: { screen: false, mic: true },
    recorder: { status: 'ready' },
    prefs: {},
    livePreviews: false,
    ...extra,
  });
  const notice = /Record.md has been updated\. Turn on Screen Recording again/;
  assert.match(permissions(state({ updated: true }), flow), notice);
  assert.doesNotMatch(permissions(state({ updated: false }), flow), notice);
  assert.doesNotMatch(
    permissions(
      state({ updated: true, permissions: { screen: true, mic: true } }),
      flow,
    ),
    notice,
    'gone once Screen Recording is on',
  );
});

test("Bloom's residue goes once Bloom is no longer installed; nothing while it is, nothing outside its own names", async (t) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { cleanUpBloom, findBloom } = require('../main/after-update');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-bloom-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const make = (rel, file = 'x') => {
    const full = path.join(home, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, file);
    return full;
  };
  const app = (dir, name, id) => {
    make(path.join(dir, name, 'Contents', 'Info.plist'), id);
    return path.join(home, dir, name);
  };
  // A stand-in plutil reads the "plist" as the bundle id; nothing else is run for real.
  const calls = [];
  const exec = async (file, args) => {
    calls.push([path.basename(file), ...args]);
    if (file.endsWith('plutil')) return fs.readFileSync(args[args.length - 1], 'utf8');
    return '';
  };
  const trashed = app('.Trash', 'Bloom.app', 'com.videodb.bloom');
  const otherBloom = app('Applications', 'Bloom Painter.app', 'com.other.bloom');
  make('Library/Application Support/Bloom/videodb-prod/library.json');
  make('Library/Caches/com.videodb.bloom/data');
  make('Library/Preferences/com.videodb.bloom.plist');
  make('Library/Saved Application State/com.videodb.bloom.savedState/x');
  make('Library/Logs/Bloom/bloom.log');
  const unrelated = make('Library/Application Support/Bloom Painter/settings.json');
  // A stand-in Trash beside the home: what goes there is moved, not deleted.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-bloom-trash-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  let binned = 0;
  const trash = async (p) => fs.renameSync(p, path.join(bin, `${binned++}-${path.basename(p)}`));
  const run = (opts = {}) => {
    let marked = 0;
    return cleanUpBloom({ checked: false, packaged: true, platform: 'darwin', home, exec, trash, running: async () => false, markChecked: () => marked++, ...opts })
      .then((result) => ({ result, marked }));
  };
  // Bloom still installed: nothing removed, asked again next launch.
  const installed = app('Applications', 'Bloom.app', 'com.videodb.bloom');
  assert.deepEqual(await run(), { result: 'kept', marked: 0 });
  assert.ok(fs.existsSync(trashed) && fs.existsSync(path.join(home, 'Library/Caches/com.videodb.bloom')));
  fs.rmSync(installed, { recursive: true });
  // Running from the Trash (opened at login): kept too.
  assert.deepEqual(await run({ running: async () => true }), { result: 'kept', marked: 0 });
  assert.deepEqual(await findBloom({ home, exec }), { installed: [], trashed: [trashed] });
  calls.length = 0;
  const { result, marked } = await run();
  assert.equal(marked, 1);
  assert.equal(result.length, 7, 'the trashed app, what was in Bloom’s folder, four other folders and the emptied folder');
  assert.equal(fs.existsSync(trashed), false);
  assert.equal(binned, 5, 'Bloom’s data went to the Trash; its app, already there, was deleted from it');
  for (const rel of ['Library/Application Support/Bloom', 'Library/Caches/com.videodb.bloom', 'Library/Preferences/com.videodb.bloom.plist', 'Library/Saved Application State/com.videodb.bloom.savedState', 'Library/Logs/Bloom'])
    assert.equal(fs.existsSync(path.join(home, rel)), false, rel);
  assert.ok(fs.existsSync(otherBloom) && fs.existsSync(unrelated), 'another app called Bloom keeps its app and data');
  assert.deepEqual(calls.filter(([f]) => f === 'tccutil').map((c) => c[2]), ['ScreenCapture', 'Microphone', 'Camera']);
  assert.ok(calls.some(([f, flag, p]) => f === 'lsregister' && flag === '-u' && p === trashed), 'out of the launcher');
  // Once; never from source, off the Mac, or as Bloom itself.
  for (const opts of [{ checked: true }, { packaged: false }, { platform: 'linux' }, { ownId: 'com.videodb.bloom' }])
    assert.deepEqual(await run(opts), { result: 'skipped', marked: 0 });
});

test("Bloom's application-support folder is taken only when Bloom's own VideoDB folders are in it", (t) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { bloomFolders } = require('../main/after-update');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-bloom-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, 'Library/Application Support/Bloom'), { recursive: true });
  assert.deepEqual(bloomFolders(home), [], 'a Bloom folder without VideoDB data is not ours');
});

test("earlier Bloom's application-support folder (recorder database and config, no VideoDB folders) is Bloom's too", (t) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { bloomFolders } = require('../main/after-update');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-bloom-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const support = path.join(home, 'Library/Application Support/Bloom');
  fs.mkdirSync(path.join(support, 'bin'), { recursive: true });
  for (const f of ['config.json', 'app.log', 'async-recorder.db']) fs.writeFileSync(path.join(support, f), '');
  // Folders beside it that only start with the name are not Bloom's data.
  fs.mkdirSync(path.join(home, 'Library/Application Support/bloom-release'), { recursive: true });
  assert.deepEqual(
    bloomFolders(home).sort(),
    ['app.log', 'async-recorder.db', 'bin', 'config.json'].map((n) => path.join(support, n)),
  );
});

test("Bloom's application-support folder loses only what Bloom and Electron put there; anything else keeps the folder", async (t) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { cleanUpBloom } = require('../main/after-update');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-bloom-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const support = path.join(home, 'Library/Application Support/Bloom');
  const make = (rel) => {
    const full = path.join(support, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, 'x');
    return full;
  };
  for (const rel of ['videodb-prod/library.json', 'async-recorder.db', 'config.json', 'Local Storage/leveldb/x', 'Cookies'])
    make(rel);
  // Not Bloom's, or not known to be: a recording, a list of files, something the person put there.
  const unexpected = ['recordings/take.mp4', 'local-recordings.json', 'notes.txt'].map(make);
  // A dry run: Bloom is gone, nothing is run for real, the home is a throwaway folder, and the
  // Trash is a stand-in that refuses one item, which is then deleted instead.
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-bloom-trash-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  const trashed = [];
  const removed = [];
  const result = await cleanUpBloom({
    checked: false,
    packaged: true,
    platform: 'darwin',
    home,
    find: async () => ({ installed: [], trashed: [] }),
    exec: async () => '',
    running: async () => false,
    markChecked: () => {},
    trash: async (p) => {
      if (path.basename(p) === 'Cookies') throw new Error('the Trash refused it');
      trashed.push(path.relative(support, p));
      fs.renameSync(p, path.join(bin, path.basename(p)));
    },
    remove: (p) => {
      removed.push(path.relative(support, p));
      fs.rmSync(p, { recursive: true, force: true });
    },
  });
  assert.deepEqual(trashed.sort(), ['Local Storage', 'async-recorder.db', 'config.json', 'videodb-prod']);
  assert.deepEqual(removed, ['Cookies'], 'deleted only where the Trash refused');
  assert.ok(fs.existsSync(path.join(bin, 'videodb-prod', 'library.json')), 'Bloom’s library can be put back');
  assert.equal(result.includes(support), false, 'the folder itself stays');
  for (const file of unexpected) assert.ok(fs.existsSync(file), path.relative(support, file));
  assert.deepEqual(fs.readdirSync(support).sort(), ['local-recordings.json', 'notes.txt', 'recordings']);
});
