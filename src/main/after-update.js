// macOS ties Screen Recording to the app's signature. A differently signed build
// can appear allowed but fail to record, even after the old data folder is gone.
const { execFile } = require('node:child_process');

const BUNDLE_ID = 'com.videodb.record-md';

// Clear a stale entry on first setup too. Only show the update notice if
// setup was completed before.
function afterUpdate({
  version,
  prefs,
  packaged,
  platform = process.platform,
  screenStatus,
  reset = resetScreen,
}) {
  const { lastVersion, onboardingComplete } = prefs.all();
  if (lastVersion === version) return false;
  // Without a saved version we could clear the entry on every launch.
  if (!prefs.set('lastVersion', version)) return false;
  if (!packaged || platform !== 'darwin' || screenStatus() === 'granted') return false;
  reset();
  return !!onboardingComplete;
}

// Only Record.md's own entry, and only Screen Recording. Needs no administrator rights.
function resetScreen() {
  execFile('/usr/bin/tccutil', ['reset', 'ScreenCapture', BUNDLE_ID], () => {});
}

module.exports = { afterUpdate, BUNDLE_ID };
