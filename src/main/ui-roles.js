// Which window messages (bloom:ui) and which preferences each window may send, as
// command-roles.js does for engine commands: a window can do only what its own controls do, so a
// compromised page cannot finish setup, turn Share usage data back on, start a download or quit
// from a window with no such control. Each list is what that surface's files send; the main
// window also draws the recorder bar docked in its title bar. src/tests/renderer-bridge.test.js
// checks them against the renderers in both directions.

// Preferences each window's controls set (set-pref). Never one main keeps for itself:
// onboardingComplete (setup's own end, onboarding-done), lastVersion, usageGeneration (the
// consent's ID, usage-data.js), or one main writes from what a window did (barAt, camAt,
// lastDisplay, practiceGoal, the camera's choices).
const PREFS = {
  // Settings, and the docked recorder bar's speaker notes.
  main: [
    'defaultMic',
    'defaultSystemAudio',
    'recordingQuality',
    'autoTranscribe',
    'floatingControl',
    'startChime',
    'controlsInRecording',
    'whenFinished',
    'practiceTips',
    'notifyLinkReady',
    'nudgeMinutes',
    'appearance',
    'openAtLogin',
    'shareUsage',
    'speakerNotes',
  ],
  bar: ['speakerNotes'],
  // Setup's switch, the microphone default when setup goes on without one, and that the Ready
  // step's one line about usage data has been shown (onboarding/index.js).
  onboarding: ['openAtLogin', 'defaultMic', 'usageNoticeShown'],
};

const ALL = ['main', 'bar', 'panel', 'onboarding', 'camera', 'coach', 'card'];
const DRAWN = ['main', 'bar', 'panel', 'onboarding']; // windows with menus, links and the keyboard

// Who may send each message. A name not here is never acted on.
const ASKS = {
  'set-pref': Object.keys(PREFS),
  'reduced-motion': ALL,
  // Settings ▸ AI apps, Check for updates and Restart to update, a collection's menu, a download.
  'main-ready': ['main'],
  'collection-menu': ['main'],
  'check-update': ['main'],
  'install-update': ['main'],
  'open-link': ['main'],
  download: ['main'],
  'dock-slot': ['main'],
  'get-api-key': ['main', 'onboarding'],
  // The menus of the bar (floating or docked) and the panel.
  'open-main': ['main', 'bar', 'panel'],
  'copy-link': ['main', 'bar', 'panel'],
  quit: ['main', 'bar', 'panel'],
  'show-panel': ['main', 'bar'],
  'open-onboarding': ['main', 'panel'],
  'open-settings': ['main', 'panel', 'onboarding'],
  // ⌘, from any window that draws controls, and the panel's Settings button.
  'open-preferences': DRAWN,
  'close-panel': ['panel'],
  'panel-height': ['panel'],
  'onboarding-done': ['onboarding'],
  relaunch: ['onboarding'],
  // The recorder bar's own window, and the controls it shares with the docked bar.
  'bar-drag': ['bar'],
  'bar-keyboard': ['bar'],
  'bar-close': ['bar'],
  'bar-hidden': ['bar'],
  'bar-pointer': ['bar'],
  'bar-reach': ['bar'],
  'bar-note': ['main', 'bar'],
  'bar-count': ['main', 'bar'],
  'camera-place': ['main', 'bar'],
  'camera-set': ['main', 'bar'],
  'camera-pick': ['main', 'bar'],
  // The camera picture moves and sizes itself; the corner card's buttons.
  'camera-drag': ['camera'],
  'camera-drop': ['camera'],
  'camera-size': ['camera'],
  'camera-menu': ['camera'],
  card: ['card'],
};

function mayAsk(role, name, args = {}) {
  if (!Object.hasOwn(ASKS, name) || !ASKS[name].includes(role)) return false;
  if (name !== 'set-pref') return true;
  return typeof args?.key === 'string' && PREFS[role].includes(args.key);
}

module.exports = { mayAsk, ASKS, PREFS };
