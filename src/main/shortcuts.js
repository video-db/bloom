// Global shortcuts, and the start/stop toggle the record shortcut drives.
const { globalShortcut } = require('electron');
const { setupReady } = require('./access');
const { canStart } = require('../engine');

function createShortcuts({ engine, windows, notifications, prefs }) {
  // From anywhere: stop a running capture, start one if nothing is in the way, otherwise show why not.
  // Each outcome goes to the log, so a shortcut that seemed to do nothing can be explained.
  function toggleCapture() {
    const state = engine.getState();
    const { phase, permissions } = state;
    if (['recording', 'paused'].includes(phase)) {
      console.log('[record] toggle: stop');
      engine.command('stop');
      return;
    }
    // The bar is counting in: the shortcut stops the count, as pressing Record again does,
    // rather than starting at once without the count and the chime.
    if (windows.cancelCount?.()) {
      console.log('[record] toggle: count stopped');
      return;
    }
    // The last recording still being processed is no reason to wait: processing
    // goes on in the background.
    if (state.reselect || !canStart(state)) {
      console.log(`[record] toggle: busy (${phase})`);
      windows.showPanel();
      return;
    }
    if (!setupReady(state, prefs.all())) {
      console.log(
        `[record] toggle: setup not ready (account ${state.account?.status}, recorder ${state.recorder?.status})`,
      );
      windows.openOnboarding();
      return;
    }
    if (!permissions.screen) {
      console.log('[record] toggle: no screen permission');
      windows.showPanel();
      notifications.screenPermissionNeeded();
      return;
    }
    console.log('[record] toggle: start');
    engine.command('start');
  }

  return {
    toggleCapture,
    register() {
      if (!globalShortcut.register('CommandOrControl+Shift+R', toggleCapture))
        console.warn(
          '[record] the record shortcut could not be registered (another app has it, or the desktop gives none, as GNOME on Wayland)',
        );
      // A note on this moment: written on the recorder bar when it is up, kept without words
      // otherwise.
      globalShortcut.register('CommandOrControl+Shift+M', () => {
        if (!windows.noteOnBar?.()) engine.command('mark');
      });
    },
    unregister() {
      globalShortcut.unregisterAll();
    },
  };
}

module.exports = { createShortcuts };
