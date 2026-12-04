// What opens at launch. Setup is for the first run, or for when something is really
// pending. A returning person who opened Record.md gets the recorder bar; at login it stays in
// the tray, so nothing pops up as the computer starts.
const { controlsAvailable } = require('./access');

const settled = (promise) => Promise.resolve(promise).then(() => {}, () => {});

// Resolves once the saved key has an answer (signed in, refused or offline), or the engine has
// finished starting, whichever comes first.
function keyChecked(engine) {
  const answered = (state) => !!state?.account && state.account.status !== 'checking';
  if (answered(engine.getState())) return Promise.resolve();
  return new Promise((resolve) => {
    let off = null;
    const done = () => {
      off?.();
      off = () => {};
      resolve();
    };
    off = engine.onState?.((state) => answered(state) && done()) || null;
    Promise.resolve(engine.ready).then(done, done);
  });
}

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
    // arrives looks like "signed out" and would show setup on every launch. The bar waits for
    // that answer only, not for the recorder to start and the library to load after it, which
    // take several seconds.
    await keyChecked(engine);
    // Signed in is not yet set up: on Linux and Windows the permissions are known only once the
    // recorder has started. Unless everything is in place already, wait for the start to finish,
    // or setup would open on every launch.
    if (!controlsAvailable(engine.getState(), prefs.all())) await settled(engine.ready);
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
