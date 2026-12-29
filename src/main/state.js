const { controlsAvailable } = require('./access');
// The state flow: every engine change reaches the tray, the notifications and each open window,
// joined with preferences. Also applies the preferences that change the app itself.
function createAppState({
  engine,
  prefs,
  theme,
  tray,
  notifications,
  windows,
  floating = null,
  loginSupported = false,
  version = '',
  livePreviews = false,
  updated = false, // started after an update with Screen Recording no longer on
  usageData = false, // this build can send usage data: Settings shows Share usage data
  syncMenu = () => {},
}) {
  let prefError = ''; // why the last preference save failed; windows show it until one succeeds
  let hint = ''; // 'first-recording' from the end of setup until a recording starts
  let update; // what the updater says for Settings; none in a build that does not update

  // Preferences that change the app itself rather than a window.
  function applyPrefs() {
    const p = prefs.all();
    theme.follow(p.appearance);
    engine.command('configure', {
      sources: {
        mic: p.defaultMic,
        systemAudio: p.defaultSystemAudio,
        camera: p.defaultCamera,
      },
      autoTranscribe: p.autoTranscribe,
      quality: p.recordingQuality,
      lastDisplay: p.lastDisplay,
    });
  }

  // What every window gets besides the engine's state.
  function windowPrefs() {
    const { practiceGoal, ...settings } = prefs.all();
    return settings;
  }
  const extras = () => ({
    prefs: windowPrefs(),
    camCorner: floating?.camera?.corner?.() ?? null,
    prefError,
    loginSupported,
    version,
    livePreviews, // onboarding may show the screen and microphone working
    usageData,
    updated,
    hint,
    ...(update ? { update } : {}),
  });
  const withPrefs = (state) => ({ ...state, ...extras() });

  // What a person would see go wrong, and where a recording is, go to the log: without it a
  // start that failed left no trace (seen on Windows, 30 Nov).
  let logged = { phase: null, problem: null };
  function logChanges(state) {
    if (state.phase !== logged.phase) {
      if (logged.phase !== null) console.log(`[engine] phase ${logged.phase} -> ${state.phase}`);
      logged.phase = state.phase;
    }
    const problem = state.problem
      ? `${state.problem.kind || 'problem'}: ${state.problem.message || ''}`
      : null;
    if (problem !== logged.problem) {
      if (problem) console.warn(`[engine] ${problem}`);
      logged.problem = problem;
    }
  }

  // The last state sent whole, and what went with it.
  let sent = null;
  let sentExtras = '';
  // Only the recording's clock has moved since the last state sent: the engine passes the
  // same parts again, so this compares references, not contents.
  const clockOnly = (state) =>
    !!sent &&
    state !== sent &&
    Object.keys(state).length === Object.keys(sent).length &&
    Object.keys(state).every((key) => key === 'elapsed' || state[key] === sent[key]);

  function broadcast(state) {
    logChanges(state);
    if (hint && !['idle', 'finished'].includes(state.phase)) hint = '';
    tray.setAvailable(controlsAvailable(state, prefs.all()));
    syncMenu(state);
    windows.syncAccess(state);
    tray.paint(state);
    notifications.observe(state);
    const added = extras();
    const key = JSON.stringify(added);
    // Once a second while recording: the windows that show the clock get the time alone,
    // not the whole state with the library in it.
    if (clockOnly(state) && key === sentExtras && windows.sendClock) {
      windows.sendClock(state.elapsed);
      floating?.sync(state);
      sent = state;
      return;
    }
    const whole = { ...state, ...added };
    windows.send('bloom:state', whole);
    floating?.sync(state);
    floating?.send('bloom:state', whole);
    sent = state;
    sentExtras = key;
  }

  return {
    applyPrefs,
    withPrefs,
    broadcast,
    setPrefError(message) {
      prefError = message;
    },
    setHint(value) {
      hint = value;
    },
    setUpdate(value) {
      update = value;
    },
  };
}

module.exports = { createAppState };
