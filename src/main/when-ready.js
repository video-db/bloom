// Calls show() once a hidden window's page can be shown, the first time. Electron sends no
// ready-to-show for a hidden window on Linux under Wayland (seen on Ubuntu 24.04 GNOME: setup,
// the tray panel, the main window and the recorder bar loaded and stayed hidden), so on Linux the
// page having loaded counts too. macOS and Windows keep waiting for the first paint.
function whenReady(win, show, { platform = process.platform, delay = 50 } = {}) {
  let done = false;
  const go = () => {
    if (done || win.isDestroyed?.()) return;
    done = true;
    show();
  };
  win.once('ready-to-show', go);
  if (platform === 'linux') win.webContents.once('did-finish-load', () => setTimeout(go, delay));
}

module.exports = { whenReady };
