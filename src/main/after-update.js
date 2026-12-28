// Starting after an update. Builds are not yet signed with a stable certificate, so macOS
// ties Screen Recording to each build's own signature and forgets it at every update, while
// System Settings goes on showing Record.md ticked. Record.md clears its own stale entry so the
// permissions step can ask afresh, and setup says why. Remove once builds keep one signature.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const BUNDLE_ID = 'com.videodb.record-md';

// True when this launch follows an update and Screen Recording no longer works, after
// clearing the stale entry. The version run last is noted either way.
function afterUpdate({
  version,
  prefs,
  packaged,
  screenStatus,
  reset = resetScreen,
}) {
  const { lastVersion, onboardingComplete } = prefs.all();
  if (lastVersion !== version) prefs.set('lastVersion', version);
  // A version from before this was noted counts as different, once setup has been done.
  const updated = onboardingComplete && lastVersion !== version;
  if (!updated || !packaged || screenStatus() === 'granted') return false;
  reset();
  return true;
}

// Only Record.md's own entry, and only Screen Recording. Needs no administrator rights.
function resetScreen() {
  execFile('/usr/bin/tccutil', ['reset', 'ScreenCapture', BUNDLE_ID], () => {});
}

// Bloom, which Record.md replaces. Once Bloom is no longer installed (Bloom 2.4.1 moves itself
// to the Trash after installing Record.md), what it left is removed: its permission entries,
// which System Settings goes on showing switched on, its app in the Trash, which the launcher
// goes on listing, and its own folders. Nothing while Bloom is still installed.
const BLOOM_ID = 'com.videodb.bloom';
const BLOOM_SERVICES = ['ScreenCapture', 'Microphone', 'Camera']; // what Bloom asked for
const LSREGISTER =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

const run = (file, args) =>
  new Promise((resolve) =>
    execFile(file, args, { timeout: 10000 }, (error, stdout) => resolve(error ? null : String(stdout))),
  );

const bundleIdOf = async (app, exec = run) =>
  (await exec('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(app, 'Contents', 'Info.plist')]))?.trim() || null;

// Bloom's apps on this Mac, as { installed, trashed }: Spotlight, then the Applications folders
// and the Trash, each checked by its bundle ID.
async function findBloom({ home = os.homedir(), exec = run } = {}) {
  const trash = path.join(home, '.Trash');
  const candidates = new Set();
  const hits = await exec('/usr/bin/mdfind', [`kMDItemCFBundleIdentifier == "${BLOOM_ID}"`]);
  for (const line of (hits || '').split('\n')) if (line.trim().endsWith('.app')) candidates.add(line.trim());
  for (const dir of ['/Applications', path.join(home, 'Applications'), trash]) {
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((n) => n.endsWith('.app') && /bloom/i.test(n));
    } catch {
      continue;
    }
    for (const name of names) candidates.add(path.join(dir, name));
  }
  const found = { installed: [], trashed: [] };
  for (const app of candidates) {
    if (!fs.existsSync(app) || (await bundleIdOf(app, exec)) !== BLOOM_ID) continue;
    (app.startsWith(trash + path.sep) ? found.trashed : found.installed).push(app);
  }
  return found;
}

// Bloom's own folders, by its name and bundle ID. Its application-support folder is taken only
// when it holds what Bloom wrote there, so another app called Bloom keeps its data: the VideoDB
// folders of Bloom 2.3 and later, or the recorder database and config of earlier Bloom.
const BLOOM_MARKS = ['videodb-prod', 'videodb-dev', 'async-recorder.db'];
// What may be in that folder, by name: what Bloom wrote (async-recorder.db is earlier Bloom's
// list of recordings already in VideoDB, not a queue of unsent ones), and what Electron writes
// for any app. Only these go. Anything else stays, and so does the folder with it.
const BLOOM_SUPPORT_ENTRIES = new Set([
  ...BLOOM_MARKS,
  'config.json',
  'app.log',
  'bin',
  'prefs.json',
  'logs',
  'updates',
  '.DS_Store',
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GrShaderCache',
  'GraphiteDawnCache',
  'ShaderCache',
  'Local Storage',
  'Session Storage',
  'IndexedDB',
  'Service Worker',
  'WebStorage',
  'blob_storage',
  'databases',
  'Crashpad',
  'Network',
  'Shared Dictionary',
  'SharedStorage',
  'SharedStorage-wal',
  'Cookies',
  'Cookies-journal',
  'Network Persistent State',
  'TransportSecurity',
  'Trust Tokens',
  'Trust Tokens-journal',
  'Preferences',
  'Local State',
  'VideoDecodeStats',
  'QuotaManager',
  'QuotaManager-journal',
  'Dictionaries',
  'shared_proto_db',
  'DIPS',
  'DIPS-journal',
  'DIPS-wal',
  'SingletonCookie',
  'SingletonLock',
  'SingletonSocket',
]);
const bloomSupport = (home) => path.join(home, 'Library', 'Application Support', 'Bloom');
function bloomFolders(home) {
  const lib = path.join(home, 'Library');
  const support = bloomSupport(home);
  const isBloomsSupport = BLOOM_MARKS.some((d) => fs.existsSync(path.join(support, d)));
  let inSupport = [];
  try {
    if (isBloomsSupport)
      inSupport = fs
        .readdirSync(support)
        .filter((name) => BLOOM_SUPPORT_ENTRIES.has(name))
        .map((name) => path.join(support, name));
  } catch {
    inSupport = [];
  }
  return [
    ...inSupport,
    path.join(lib, 'Caches', BLOOM_ID),
    path.join(lib, 'Caches', `${BLOOM_ID}.ShipIt`),
    path.join(lib, 'Preferences', `${BLOOM_ID}.plist`),
    path.join(lib, 'Saved Application State', `${BLOOM_ID}.savedState`),
    path.join(lib, 'HTTPStorages', BLOOM_ID),
    path.join(lib, 'HTTPStorages', `${BLOOM_ID}.binarycookies`),
    path.join(lib, 'WebKit', BLOOM_ID),
    path.join(lib, 'Logs', 'Bloom'),
  ].filter((p) => fs.existsSync(p));
}

// The application-support folder itself goes only once nothing is left in it.
function removeIfEmpty(folder) {
  try {
    if (fs.readdirSync(folder).length) return false;
    fs.rmdirSync(folder);
    return true;
  } catch {
    return false;
  }
}

// On the Mac, in a packaged Record.md, until it has run once with Bloom gone. Resolves to
// 'kept' (Bloom is still installed or running: nothing removed, asked again next launch),
// 'skipped', or the list of what was removed. Bloom's files and folders go to the Trash, so
// its data (the last copy of its notes and versions) can still be put back; only where the
// Trash refuses one is it deleted. Bloom's app is already in the Trash and is deleted from it.
async function cleanUpBloom({
  checked,
  packaged,
  markChecked,
  platform = process.platform,
  ownId = BUNDLE_ID,
  home = os.homedir(),
  find = findBloom,
  exec = run,
  running = async () => !!(await exec('/usr/bin/pgrep', ['-f', 'Bloom.app/Contents/MacOS/Bloom']))?.trim(),
  remove = (p) => fs.rmSync(p, { recursive: true, force: true }),
  trash = (p) => require('electron').shell.trashItem(p),
}) {
  if (checked || !packaged || platform !== 'darwin' || ownId === BLOOM_ID) return 'skipped';
  const { installed, trashed } = await find({ home, exec });
  if (installed.length || (await running())) return 'kept';
  const removed = [];
  for (const service of BLOOM_SERVICES) await exec('/usr/bin/tccutil', ['reset', service, BLOOM_ID]);
  for (const app of trashed) {
    await exec(LSREGISTER, ['-u', app]);
    remove(app);
    removed.push(app);
  }
  const folders = bloomFolders(home);
  for (const folder of folders) {
    try {
      await trash(folder);
    } catch {
      remove(folder);
    }
    removed.push(folder);
  }
  const support = bloomSupport(home);
  if (folders.some((p) => path.dirname(p) === support) && removeIfEmpty(support)) removed.push(support);
  markChecked();
  return removed;
}

module.exports = { afterUpdate, cleanUpBloom, findBloom, bloomFolders, BUNDLE_ID, BLOOM_ID };
