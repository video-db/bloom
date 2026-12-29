// The capture engine is the only part of the new app that talks to capture and VideoDB.
// Everything else (tray, panel, windows) reads one state object and sends named commands:
//
//   getState()            -> state
//   onState(listener)     -> unsubscribe
//   command(name, args)   -> boolean   false when the name is unknown or the arguments are
//                                       malformed; the command did not run
//   dispose()                          stops every timer the engine started
//   userId()              -> string|null  the signed-in VideoDB user, for main's usage data
//                                       only; never in state
//   working()             -> boolean  work a quit would lose that state does not show (an AI
//                                       Assist review still to come); in memory only
//
// The commands are listed, with their arguments, in videodb/validate.js; a name not there is
// refused. The sample engine (sample/, tests and design only, not packaged) implements a subset.
//
// The main process always selects the real engine; the sample engine backs the main-process tests.
//
// State also carries `capabilities` (see capabilities.js): windows hide what a build cannot do.
function createEngine(options = {}) {
  if (options.mode === 'videodb') {
    const path = require('node:path');
    const { createVideoDBBoundary, dataFolder } = require('./videodb');
    const { createVideoDBEngine } = require('./videodb/engine');
    const { createLocalRecorder } = require('./videodb/local-recorder');
    const { createRecordingCache } = require('./videodb/cache');
    const { CaptureClient } = require('videodb-capture/capture');
    const service = createVideoDBBoundary(options);
    const directory = dataFolder(options.dataDir);
    const recorder = createLocalRecorder({
      CaptureClient,
      service,
      permissionStatus: options.permissionStatus,
      permissionDecided: options.permissionDecided,
      askMicrophone: options.askMicrophone,
    });
    const { createBrowserSignIn } = require('./videodb/browser-sign-in');
    const browserSignIn = options.openExternal
      ? createBrowserSignIn({
          apiUrl: service.apiUrl,
          openExternal: options.openExternal,
          registrationFile: path.join(directory, 'sign-in-client.json'),
        })
      : null;
    return createVideoDBEngine({
      service,
      recorder,
      browserSignIn,
      cache: createRecordingCache(path.join(directory, 'library.json')),
      tipsHidden: options.tipsHidden,
      practiceOptions: { goals: options.goals },
      // The saved library is read, and the SDK loaded, once the first window is under way.
      beforeLibrary: () => new Promise((resolve) => setImmediate(resolve)),
    });
  }
  // Not packaged with the app: tests and design only.
  return require('./sample').createSampleEngine(options);
}

// Rules main also needs, from the engine's own code, so the two never disagree.
const { canStart, canSignOut, IDLE_PHASES, LIVE_PHASES, CAPTURING_PHASES } = require('./videodb/model');
const { mediaUrl } = require('./videodb/library');

module.exports = { createEngine, canStart, canSignOut, mediaUrl, IDLE_PHASES, LIVE_PHASES, CAPTURING_PHASES };
