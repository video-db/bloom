// Which engine commands each window may send. The engine checks every command's arguments
// (engine/*/validate.js); this checks who sends it, so a window can only do what its own
// controls do, and a compromised page cannot delete recordings, sign out or sign in from a
// window that has no such button. Each list is what that surface's files send (src/ui/<surface>/,
// the shared source chooser and actions.js); src/tests/renderer-bridge.test.js checks them.
const RECORDING = ['start', 'stop', 'pause', 'resume', 'mark'];
const SOURCES = [
  'setSource',
  'setMuted',
  'setCamera',
  'setWindowHidden',
  'refreshWindows',
  'chooseWindow',
  'switchWindow',
];
const PRACTICE = ['setPractice', 'setPracticeGoal'];

const SENDS = {
  // Setup: sign-in, permissions, the recorder's retry, and a first recording.
  onboarding: [
    'signInWithBrowser',
    'cancelSignIn',
    'signOut',
    'checkConnection',
    'checkPermission',
    'setPermission',
    'prepareRecorder',
    'start',
  ],
  // The recorder bar: the recording's controls, its sources, AI Assist, Discard and Start over.
  bar: [
    ...RECORDING,
    ...SOURCES,
    ...PRACTICE,
    'discardRecording',
    'muteCoach',
    'showLastTip',
  ],
  // The tray panel: the same controls, and the checks of the connection and permissions.
  panel: [
    ...RECORDING,
    ...SOURCES,
    ...PRACTICE,
    'checkConnection',
    'checkPermission',
    'setPermission',
  ],
  // camera, coach and card only show something: they send no commands.
};

// The main window holds every page (the library, a recording's Make, Settings) and the recorder
// bar docked in its title bar, so it may send any command the engine accepts.
function maySend(role, name) {
  if (role === 'main') return true;
  return Object.hasOwn(SENDS, role) && SENDS[role].includes(name);
}

module.exports = { maySend, SENDS };
