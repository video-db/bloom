// macOS ties Screen Recording to the app's signature. A differently signed build
// can appear allowed but fail to record, even after the old data folder is gone.
const { execFile } = require('node:child_process');
const { isLogCode } = require('./diagnostic-logs');

const BUNDLE_ID = 'com.videodb.record-md';

// Clear a stale entry on first setup too. Only show the update notice if
// setup was completed before.
function afterUpdate({
  version,
  prefs,
  packaged,
  platform = process.platform,
  screenStatus,
  execFileImpl = execFile,
  log,
}) {
  const { lastVersion, onboardingComplete } = prefs.all();
  if (lastVersion === version) return false;
  // Without a saved version we could clear the entry on every launch.
  if (!prefs.set('lastVersion', version)) return false;
  if (!packaged || platform !== 'darwin' || screenStatus() === 'granted') return false;
  resetScreen(execFileImpl, log);
  return !!onboardingComplete;
}

// Only Record.md's own entry, and only Screen Recording. Needs no administrator rights.
function resetScreen(run, log) {
  function report(error) {
    try {
      if (!error) log('info', 'screen recording entry cleared');
      else {
        const data = isLogCode(error.code) ? { code: error.code } : {};
        log('warn', 'screen recording entry could not be cleared', data);
      }
    } catch {
      // Logging must never interrupt startup.
    }
  }
  try {
    run('/usr/bin/tccutil', ['reset', 'ScreenCapture', BUNDLE_ID], report);
  } catch (error) {
    report(error);
  }
}

module.exports = { afterUpdate, BUNDLE_ID };
