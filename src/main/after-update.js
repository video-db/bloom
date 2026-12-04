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

// Bloom, which Record.md replaces. Its permission entries stay switched on in System Settings
// under its own name after Record.md takes over, beside Record.md's own; they are cleared once.
const BLOOM_ID = 'com.videodb.bloom';
const BLOOM_SERVICES = ['ScreenCapture', 'Microphone', 'Camera']; // what Bloom asked for

const run = (file, args) =>
  new Promise((resolve) =>
    execFile(file, args, { timeout: 5000 }, (error, stdout) => resolve(error ? null : String(stdout))),
  );

// Whether Bloom is on this Mac or in its Trash (Bloom 2.4.1 moves itself there after
// installing Record.md): Spotlight first, then the Applications folders and the Trash.
async function findBloom({ home = os.homedir() } = {}) {
  const hits = await run('/usr/bin/mdfind', [`kMDItemCFBundleIdentifier == "${BLOOM_ID}"`]);
  if (hits && hits.trim()) return true;
  for (const dir of ['/Applications', path.join(home, 'Applications'), path.join(home, '.Trash')]) {
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((n) => n.endsWith('.app') && /bloom/i.test(n));
    } catch {
      continue;
    }
    for (const name of names) {
      const id = await run('/usr/bin/plutil', [
        '-extract', 'CFBundleIdentifier', 'raw', '-o', '-',
        path.join(dir, name, 'Contents', 'Info.plist'),
      ]);
      if (id && id.trim() === BLOOM_ID) return true;
    }
  }
  return false;
}

async function resetBloomEntries() {
  for (const service of BLOOM_SERVICES) await run('/usr/bin/tccutil', ['reset', service, BLOOM_ID]);
}

// Once, on the Mac, in a packaged Record.md: if Bloom is there, its Screen Recording,
// Microphone and Camera entries are cleared, without asking. Bloom's app and data stay.
// Resolves to true when it cleared them.
async function clearBloom({
  checked,
  packaged,
  markChecked,
  platform = process.platform,
  ownId = BUNDLE_ID,
  found = findBloom,
  reset = resetBloomEntries,
}) {
  if (checked || !packaged || platform !== 'darwin' || ownId === BLOOM_ID) return false;
  const present = await found();
  markChecked();
  if (!present) return false;
  await reset();
  return true;
}

module.exports = { afterUpdate, clearBloom, findBloom, BUNDLE_ID, BLOOM_ID };
