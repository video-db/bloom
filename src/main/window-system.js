// What the system lets Record.md's floating windows do, worked out once from the platform, so
// the recorder bar and the tip card can follow it and the Linux paths can be tested anywhere.
//
// - clickThrough: a window can let clicks through where it draws nothing and still hear the
//   pointer (setIgnoreMouseEvents with `forward`): macOS and Windows only.
// - protectedFromCapture: setContentProtection keeps a window out of screen recordings (the
//   floating windows, and while recording the main window and the tray panel in windows.js). It does nothing
//   on Linux.
// - placeable: the app may put a window where it likes and read the cursor's position. A
//   Wayland compositor places windows itself and does not tell an app where the cursor is.
// - inputRecovery: the system can drop a click-through window's pointer forwarding without a
//   word (Windows, after a remote desktop reconnect, an unlock, a wake, a display change or the
//   window being shown again), so the bar applies it again then: Windows only.
// - wayland: Record.md is a native Wayland client (Chromium's Ozone on Wayland). Run through
//   XWayland (--ozone-platform=x11) it is an X11 window and can be placed.

// platform: process.platform. env: process.env. ozone: the --ozone-platform switch, or the
// --ozone-platform-hint one, when given ('' otherwise).
function windowSystem({ platform, env = {}, ozone = '' }) {
  const linux = platform === 'linux';
  const choice = String(ozone || env.ELECTRON_OZONE_PLATFORM_HINT || 'auto').toLowerCase();
  // Electron picks Wayland by itself in a Wayland session unless told otherwise.
  const inWaylandSession = env.XDG_SESSION_TYPE === 'wayland' || !!env.WAYLAND_DISPLAY;
  const wayland =
    linux && (choice === 'wayland' || (choice === 'auto' && inWaylandSession));
  return {
    platform,
    linux,
    wayland,
    clickThrough: !linux,
    inputRecovery: platform === 'win32',
    protectedFromCapture: !linux,
    placeable: !wayland,
  };
}

// Whether AI Assist's tip card would be in a recording of `state`'s sources. Where windows are
// kept out of recordings it never is. On Linux it is when a whole display is recorded and the
// card cannot be put on another one: there is none, or on Wayland nothing can be placed.
function tipsWouldBeRecorded(state, system) {
  if (system.protectedFromCapture || state.sources.window) return false;
  return !system.placeable || state.channels.displays.length <= 1;
}

module.exports = { windowSystem, tipsWouldBeRecorded };
