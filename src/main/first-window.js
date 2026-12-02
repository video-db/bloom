// What opens at launch. Setup is for the first run, or for when something is really
// pending. A returning person who opened Record.md gets the recorder bar; at login it stays in
// the tray, so nothing pops up as the computer starts.
async function openFirstWindow({
  engine,
  prefs,
  windows,
  flag,
  atLogin = () => false,
}) {
  const returning = flag('skip-onboarding') || prefs.all().onboardingComplete;
  if (returning) {
    // The saved key is still being checked right after launch. Deciding before the answer
    // arrives looks like "signed out" and would show setup on every launch.
    await engine.ready;
    // Setup at the pending step if the key or a permission needs attention, at login too.
    if (atLogin()) windows.settleAtLogin();
    else windows.showBar();
  } else {
    if (engine.getState().sample) {
      engine.command('setPermission', { key: 'screen', value: false });
      engine.command('setPermission', { key: 'mic', value: false });
    }
    windows.openOnboarding();
  }
  if (flag('open-preferences')) windows.openMain('settings');
  else if (flag('open-main')) windows.openMain('home');
}

module.exports = { openFirstWindow };
