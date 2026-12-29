// How Record.md ends. A quit the person asks for (the menu, ⌘Q, the Dock, Settings' restart)
// asks first while something is being captured. An exit the system asks for never asks:
// Windows ending the session (sign out, restart, shut down), a signal (what a Linux logout or
// `kill` sends), or the system shutting down. Those save what they can within a deadline and
// exit with code 0, and never install an update or reopen Record.md. Kept apart from Electron so
// each path can be tested with stand-ins (src/tests/lifecycle.test.js).
const {
  recordingQuitPrompt,
  quitsQuietly,
  settledWithin,
  QUIET_SHUTDOWN_MS,
} = require('./quit-guard');

// After a signal, the system shutting down or the session's final end: what is left of the
// time the system gives (Windows ends a process a few seconds after the session ends; a Linux
// logout does not wait for long either). A recording not saved by then is left on this
// computer, and the next launch finishes it.
const SYSTEM_EXIT_MS = 4000;
// Windows asked first whether the session may end and waits while Record.md says no: the time
// a recording gets to stop and be saved before Record.md exits and lets the session go on.
const SESSION_SAVE_MS = 20000;
// Asleep at least this long during a recording, it is stopped and saved on waking: what the
// recorder had open rarely survives so long a sleep, and the time asleep is not recorded.
const LONG_SLEEP_MS = 15 * 60 * 1000;

const { LIVE_PHASES: LIVE } = require('../engine');

// app: Electron's app (quit, exit, relaunch). dialog: its dialog. getEngine, getUpdater,
// getQuitGuard: what start() has built so far (none of it before the app is ready).
// dispose(): lets the tray, windows, shortcuts and engine go; run once, as Record.md ends.
// flushUsage(): the last usage events go, waited for at most 2.5 s, once, as a quit goes
// through; a promise while they are sent, or nothing when usage data is off.
function createLifecycle({
  app,
  dialog,
  getEngine = () => null,
  getUpdater = () => null,
  getQuitGuard = () => null,
  dispose = () => {},
  flushUsage = null,
  log = () => {},
  timers = globalThis,
  now = Date.now,
  systemExitMs = SYSTEM_EXIT_MS,
  sessionSaveMs = SESSION_SAVE_MS,
  quietMs = QUIET_SHUTDOWN_MS,
}) {
  let quitting = false, // the quit is going through: nothing stops it now
    shutdownPending = false, // the engine is being shut down before the quit
    reopen = false, // Record.md was asked to reopen once it has quit
    systemExit = null, // why the system is ending Record.md: 'signal', 'session-end', 'shutdown'
    exiting = false,
    usageSent = false, // the quit's last usage events have been sent, or tried
    interrupts = 0, // SIGINTs received (Ctrl+C)
    sessionSave = null; // Windows asked whether the session may end: the recording being saved

  // An account change may have started a recorder after shutdown. Electron
  // can ask us to quit again after the usage send or the update finishes.
  let abandoned = false;
  function abandonOnce() {
    if (abandoned) return;
    abandoned = true;
    getEngine()?.abandon?.();
  }

  const sample = (engine) => !!engine?.getState().sample;
  const sleep = (ms) => new Promise((resolve) => timers.setTimeout(resolve, ms));
  // Settles when `work` does or after `ms`, whichever is first; never rejects.
  const within = (work, ms) =>
    new Promise((resolve) => {
      const timer = timers.setTimeout(resolve, ms);
      Promise.resolve(work)
        .catch(() => {})
        .then(() => {
          timers.clearTimeout(timer);
          resolve();
        });
    });

  function quitCancelled() {
    reopen = false;
    getUpdater()?.quitCancelled?.();
  }

  // Quit with nothing being captured: the recorder gets a moment to stop, and is ended if it
  // has not, so it never outlives Record.md. Recordings on this computer are picked up on the
  // next launch.
  function quitQuietly() {
    const engine = getEngine();
    shutdownPending = true;
    let stopped = false;
    settledWithin(
      engine.shutdown({ suspend: true }).then(() => {
        stopped = true;
      }),
      quietMs,
    ).then(() => {
      if (!stopped) abandonOnce();
      quitting = true;
      app.quit();
    });
  }

  // The engine shut down by the system's deadline: a capture still starting or stopping is
  // waited for (the engine refuses to shut down in between), a recording is stopped and its
  // file kept, processing and sending are left to the next launch. True when it all finished.
  async function shutDownWithin(engine, ms) {
    const end = now() + ms;
    let done = false;
    const attempt = async () => {
      for (;;) {
        try {
          await engine.shutdown({ suspend: true });
          done = true;
          return;
        } catch (error) {
          if (error?.code !== 'busy' || now() >= end) return;
          await sleep(200);
        }
      }
    };
    await within(attempt(), ms);
    return done;
  }

  // The end: app.exit, not app.quit, so no question, window or update can hold it up; the
  // will-quit clean-up is run here instead.
  function exitNow() {
    if (exiting) return;
    exiting = true;
    quitting = true;
    try {
      abandonOnce();
      getUpdater()?.stop();
      dispose();
    } catch (error) {
      log('warn', 'clean-up before exit failed', { error: String(error?.message || error) });
    }
    app.exit(0);
  }

  // The system is ending Record.md. Never asks, never installs an update, never reopens.
  async function endForSystem(why, ms = systemExitMs) {
    if (systemExit) return; // already ending: the save under way finishes within its deadline
    systemExit = why;
    shutdownPending = true;
    reopen = false;
    const engine = getEngine();
    log('info', 'the system is ending Record.md', { why, phase: engine?.getState().phase || 'none' });
    if (!engine || sample(engine)) return exitNow();
    const saved = await shutDownWithin(engine, ms);
    if (!saved) log('warn', 'not finished in time: the next launch finishes what was left', { why });
    exitNow();
  }

  // Windows asks whether the session may end. Nothing being captured: the answer is yes and
  // nothing changes, so a sign-out that is then cancelled leaves Record.md as it was. While
  // capturing: Windows is asked to wait, the recording is stopped and saved, and Record.md then
  // exits as for the session's end, so Windows goes on by itself and an unattended shutdown is
  // never left waiting. Windows says nothing when a sign-out is cancelled, so it cannot be told
  // from one still under way; a cancel leaves Record.md closed with the recording saved. Every
  // window is asked, and each one answers.
  function sessionQuery(event) {
    if (systemExit) return;
    if (sessionSave) return event?.preventDefault?.();
    const engine = getEngine();
    if (!engine || sample(engine) || quitsQuietly(engine.getState())) return;
    event?.preventDefault?.();
    log('info', 'the session may end: saving the recording', { phase: engine.getState().phase });
    let off = null;
    const saved = new Promise((resolve) => {
      off = engine.onState((state) => quitsQuietly(state) && resolve());
    });
    // One Stop: a capture already stopping or being written is only waited for.
    if (!['stopping', 'saving'].includes(engine.getState().phase)) engine.command('stop');
    sessionSave = within(saved, sessionSaveMs).then(() => {
      off?.();
      log('info', 'the session may end: saved', { phase: engine.getState().phase });
      return endForSystem('session-query');
    });
    return sessionSave;
  }

  // The session is ending now (Windows sends this after the query, or alone for a forced end).
  function sessionEnd() {
    return endForSystem('session-end');
  }

  return {
    isQuitting: () => quitting,
    // Nothing new is started once Record.md is on its way out, or while a recording is being
    // saved for the session's end: begun in that moment it would be lost without a word.
    closing: () => quitting || shutdownPending || !!sessionSave,
    systemExit: () => systemExit,
    // The app could not open: let the quit go through.
    failedToOpen() {
      quitting = true;
      app.quit();
    },
    // Setup asks Record.md to reopen so macOS applies a newly granted permission.
    restartForPermission() {
      reopen = true; // acted on only if this quit goes through
      const engine = getEngine();
      if (!engine || !quitsQuietly(engine.getState())) return app.quit();
      quitQuietly();
    },
    beforeQuit(event) {
      const engine = getEngine();
      // The system is ending Record.md (endForSystem exits by itself): no question.
      if (systemExit) {
        if (!exiting) event.preventDefault();
        return;
      }
      if (engine && !sample(engine) && !quitting) {
        event.preventDefault();
        if (shutdownPending) return;
        // Only capture, or a file still being written, is worth a question: processing goes
        // on after the next launch.
        const prompt = recordingQuitPrompt(engine.getState());
        if (!prompt) return quitQuietly();
        if (dialog.showMessageBoxSync(prompt) !== 1) {
          quitCancelled();
          return;
        }
        shutdownPending = true;
        engine
          .shutdown({ suspend: true })
          .then(() => {
            quitting = true;
            app.quit();
          })
          .catch(() => {
            shutdownPending = false;
            quitCancelled();
            dialog.showMessageBox({
              type: 'error',
              message: 'Record.md could not finish stopping safely',
              detail:
                'Keep Record.md open and check the recording status. Try Stop again before quitting.',
            });
          });
        return;
      }
      // The older question about a recording still being processed belongs to the sample
      // engine only; with the real engine, quitting never asks about processing, which goes on
      // after the next launch.
      const guard = getQuitGuard();
      if (sample(engine) && !quitting && guard && !guard.allows()) {
        quitCancelled();
        return event.preventDefault();
      }
      quitting = true;
    },
    willQuit(event) {
      abandonOnce();
      const updater = getUpdater();
      // After the recording is stopped and saved, before an update goes in: what usage data
      // waits goes now, or with the next launch. Not on the system's exit, which has no time.
      if (!usageSent && !systemExit) {
        usageSent = true;
        const sending = flushUsage?.(); // nothing when usage data is off
        if (sending) {
          event.preventDefault();
          within(sending, 2500).then(() => app.quit());
          return;
        }
      }
      // A downloaded update goes in as Record.md quits: quitting waits the few seconds it takes
      // to check it again and start the swap, then carries on. If Record.md was to reopen, the
      // update does it. Never on the system's exit: the install could ask for a password, or be
      // cut off half way.
      if (!systemExit && updater?.hasUpdate()) {
        event.preventDefault();
        updater
          .applyOnQuit({ reopen })
          .then((reopens) => {
            if (reopens) reopen = false;
          })
          .catch(() => {})
          .finally(() => {
            updater.stop();
            app.quit();
          });
        return;
      }
      updater?.stop();
      if (reopen && !systemExit) app.relaunch();
      if (!exiting) {
        exiting = true;
        dispose();
      }
    },
    // SIGTERM, SIGINT or SIGHUP.
    // A further SIGTERM or SIGHUP while ending is ignored: a Linux logout sends SIGHUP right
    // after SIGTERM, and the save must not be cut short. Only Ctrl+C pressed again ends at once.
    signal(name) {
      log('info', 'signal received', { signal: name });
      if (name === 'SIGINT' && ++interrupts > 1 && systemExit && !exiting) return exitNow();
      return endForSystem('signal');
    },
    // macOS and Linux: the system is shutting down. Electron asks it to wait while Record.md
    // saves and exits.
    systemShutdown(event) {
      event?.preventDefault?.();
      return endForSystem('shutdown');
    },
    sessionQuery,
    sessionEnd,
    // For a walkthrough that stands in for quitting: was a reopen asked for, and carry on.
    reopenAsked: () => reopen,
    stayOpen() {
      quitting = false;
      shutdownPending = false;
      reopen = false;
    },
  };
}

// Sleep during a recording. The time asleep is noted as the computer goes to sleep; on waking
// after a long sleep, a recording still running or paused is stopped once, and saved as any
// Stop saves it. A short sleep changes nothing. If the recording ended while asleep (the
// recorder stopped it, or the person did on another wake), nothing is stopped again. A second
// wake event for the same sleep does nothing.
function watchSleep({
  powerMonitor,
  getEngine,
  log = () => {},
  stoppingUnasked = () => {}, // told before the stop on waking: the person did not press it
  onLongSleep = () => {}, // the recording is about to be stopped for it
  now = Date.now,
  longSleepMs = LONG_SLEEP_MS,
}) {
  let asleep = null;
  powerMonitor.on('suspend', () => {
    const state = getEngine()?.getState();
    asleep =
      state && !state.sample && LIVE.includes(state.phase)
        ? { at: now(), phase: state.phase, sessionId: state.sessionId }
        : null;
    if (asleep) log('info', 'asleep during a recording', { phase: asleep.phase });
  });
  powerMonitor.on('resume', () => {
    const mark = asleep;
    asleep = null;
    if (!mark) return;
    const engine = getEngine();
    const state = engine?.getState();
    const sleptMs = now() - mark.at;
    const same = state && state.sessionId === mark.sessionId && LIVE.includes(state.phase);
    log('info', 'awake after a recording slept', {
      seconds: Math.round(sleptMs / 1000),
      phase: state?.phase || 'none',
    });
    if (!same || sleptMs < longSleepMs) return;
    onLongSleep();
    stoppingUnasked(state.sessionId);
    engine.command('stop');
  });
}

module.exports = {
  createLifecycle,
  watchSleep,
  SYSTEM_EXIT_MS,
  SESSION_SAVE_MS,
  LONG_SLEEP_MS,
};
