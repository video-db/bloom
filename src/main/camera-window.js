// The camera picture's window: a small picture of the person that floats over their work while
// the camera is on. It never takes focus from the app being recorded and stays above other
// windows. It is not hidden from capture: on a display recording the picture is meant to be
// seen. Closing the window is what releases the camera.
const { cameraMenu } = require('./camera-menu');
const {
  cameraBox,
  cameraDisplay,
  placeOn,
  reboxed,
  snapTo,
  whole,
} = require('./float-placement');

function createCameraWindow({
  screen,
  surface,
  prefs,
  isQuitting,
  still = false, // automated runs: draw the picture without opening the camera
  allowCamera = async () => true, // asks macOS for the camera; false when refused
  cameraRefused = () => {},
  turnCameraOff = () => {}, // the menu's "Turn camera off"
}) {
  let camera = null;
  let asking = false; // macOS is being asked for the camera
  let latest = null; // the newest state, for when that answer comes back
  const alive = () => !!camera && !camera.isDestroyed();
  const box = () => cameraBox(prefs.all().camSize, prefs.all().camShape);
  // The window is told what it draws and nothing about the account or recordings.
  const state = () => {
    const { camSize, camShape, camMirror, camDevice } = prefs.all();
    return { prefs: { camSize, camShape, camMirror, camDevice } };
  };

  function create() {
    camera = surface(
      'camera',
      {
        ...box(),
        show: false,
        frame: false,
        transparent: true,
        resizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        hasShadow: false,
        focusable: false,
        alwaysOnTop: true,
        hiddenInMissionControl: true,
        ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      },
      still ? { hash: 'still' } : {},
    );
    camera.setAlwaysOnTop(true, 'floating');
    camera.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  }
  const wanted = (appState) =>
    !!appState?.sources.camera && appState.account?.status === 'signed-in';
  function show(appState) {
    create();
    const display = cameraDisplay(
      appState,
      screen.getAllDisplays(),
      screen.getPrimaryDisplay(),
    );
    if (display) {
      const at = placeOn(display, box(), prefs.all().camAt);
      camera.setPosition(at.x, at.y);
    }
    camera.showInactive();
  }
  const remember = () => {
    const [x, y] = camera.getPosition();
    prefs.set('camAt', { x, y });
  };
  // A new size or shape keeps the picture's bottom-left corner where it is.
  function rebox() {
    const was = camera.getBounds();
    const area = screen.getDisplayMatching(was).workArea;
    camera.setBounds(reboxed(area, was, box()));
    remember();
  }
  // Save one of the picture's preferences (camSize, camShape, camMirror, camDevice) and show
  // it. False when the value is not one the preference takes.
  function set(key, value) {
    if (!prefs.set(key, value)) return false;
    if (!alive()) return true;
    if (key === 'camSize' || key === 'camShape') rebox();
    camera.webContents.send('bloom:state', state());
    return true;
  }

  return {
    // Show or remove the picture as the camera is turned on and off.
    sync(appState) {
      latest = appState;
      if (!wanted(appState)) {
        if (alive()) camera.destroy();
        camera = null;
        return;
      }
      if (alive() || asking) return;
      asking = true;
      Promise.resolve()
        .then(allowCamera)
        .catch(() => false)
        .then((allowed) => {
          asking = false;
          if (isQuitting()) return;
          if (!allowed) {
            if (wanted(latest)) cameraRefused();
            return;
          }
          // It may have been turned off again while macOS was asking.
          if (wanted(latest) && !alive()) show(latest);
        });
    },
    // A display was added, removed or changed: a picture left on one that has gone is closed,
    // so that the next sync puts it back where it can be seen.
    displaysChanged() {
      if (!alive()) return;
      const at = camera.getBounds();
      const visible = screen.getAllDisplays().some(({ workArea: area }) => {
        const x = Math.max(at.x, area.x);
        const y = Math.max(at.y, area.y);
        return (
          Math.min(at.x + at.width, area.x + area.width) - x > 40 &&
          Math.min(at.y + at.height, area.y + area.height) - y > 40
        );
      });
      if (visible) return;
      camera.destroy();
      camera = null;
    },
    // The picture follows the pointer while it is dragged.
    drag(dx, dy) {
      if (!alive() || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
      const [x, y] = camera.getPosition();
      camera.setPosition(whole(x + dx), whole(y + dy));
    },
    // Let go, it lines up with an edge it is near, and remembers its place.
    drop() {
      if (!alive()) return;
      const at = camera.getBounds();
      const settled = snapTo(screen.getDisplayMatching(at).workArea, at);
      camera.setPosition(settled.x, settled.y);
      remember();
    },
    set,
    // The picture's menu, for the cameras its window found.
    menu: (devices) =>
      cameraMenu(prefs.all(), devices, { set, turnOff: turnCameraOff }),
    state,
    is: (window) => alive() && window === camera,
    send(channel, payload) {
      if (alive())
        camera.webContents.send(
          channel,
          channel === 'bloom:state' ? state() : payload,
        );
    },
    showing: () => alive() && camera.isVisible(),
    dispose() {
      if (alive()) camera.destroy();
      camera = null;
    },
  };
}

module.exports = { createCameraWindow };
