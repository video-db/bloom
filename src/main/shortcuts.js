// Global shortcuts, and the start/stop toggle the record shortcut drives.
const { globalShortcut } = require('electron');

// Start or stop, add a note, and open or close the tray panel: the floating bar never takes
// the keyboard, so the panel is how a keyboard reaches its controls. The panel's key is the
// record key with Alt (⌥) added: free in the common apps, where Shift+Space is not (password
// managers' quick access, Word's non-breaking space, Excel's select-all). The system tells the
// two apart by their modifiers, so neither fires the other. Linux sets no key for the panel:
// GNOME records the screen with Ctrl+Alt+Shift+R, on X11 as on Wayland, so the person adds a key
// of their own in the desktop's keyboard settings that runs `record-md --toggle-panel`.
const KEYS = {
  record: 'CommandOrControl+Shift+R',
  mark: 'CommandOrControl+Shift+M',
  panel: 'CommandOrControl+Alt+Shift+R',
};
const { setupReady } = require('./access');
const { canStart } = require('../engine');

function createShortcuts({ engine, windows, notifications, prefs, platform = process.platform }) {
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
      if (!globalShortcut.register(KEYS.record, toggleCapture))
        console.warn(
          '[record] the record shortcut could not be registered (another app has it, or the desktop gives none, as GNOME on Wayland)',
        );
      // A note on this moment: written on the recorder bar when it is up, kept without words
      // otherwise.
      globalShortcut.register(KEYS.mark, () => {
        if (!windows.noteOnBar?.()) engine.command('mark');
      });
      // The tray panel, opened and closed as a click on the tray icon does (setup first, if it
      // is not done), with the keyboard on its first control.
      if (platform === 'linux') return;
      if (!globalShortcut.register(KEYS.panel, () => windows.togglePanel({ keyboard: true })))
        console.warn('[record] the tray panel shortcut could not be registered');
    },
    unregister() {
      globalShortcut.unregisterAll();
    },
  };
}

module.exports = { createShortcuts };
