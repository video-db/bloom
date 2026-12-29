// The camera picture's window: a small picture of the person that floats over their work while
// the camera is on. It never takes focus from the app being recorded and stays above other
// windows. It is not hidden from capture: on a display recording the picture is meant to be
// seen. Closing the window is what releases the camera.
const { CAPTURING_PHASES } = require('../engine');
const {
  cameraBox,
  cameraCorners,
  cameraDisplay,
  cameraOnDisplay,
  clampCamera,
  placeOn,
  reboxed,
  recordedWhole,
  snapTo,
  whole,
} = require('./float-placement');

function createCameraWindow({
  screen,
  surface,
  prefs,
  isQuitting,
  placeable = true,
  still = false, // automated runs: draw the picture without opening the camera
  allowCamera = async () => true, // asks macOS for the camera; false when refused
  cameraRefused = () => {},
  cornerChanged = () => {},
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
  // A window (null) and a display still being discovered ('') are different:
  // returning from a window is a fresh choice, even for the same display.
  const choice = ({ sources }) => sources.window ? null : sources.screen || '';
  let selected;
  let movedBeforeDiscovery;
  function show(appState) {
    create();
    const display = cameraDisplay(
      appState,
      screen.getAllDisplays(),
      screen.getPrimaryDisplay(),
    );
    selected = choice(appState);
    if (selected && !recordedWhole(appState, display)) selected = '';
    movedBeforeDiscovery = false;
    if (display) {
      const at = placeOn(display, box(), prefs.all().camAt);
      camera.setPosition(at.x, at.y);
    }
    camera.showInactive();
    updateCorner();
  }
  // Only a change of preset needs a redraw, even when an arrow is held down.
  let corner = null;
  function updateCorner() {
    const box = camera.getBounds();
    const corners = cameraCorners(screen.getDisplayMatching(box).workArea, box);
    const next = Object.keys(corners).find((key) =>
      corners[key].x === box.x && corners[key].y === box.y) || null;
    if (next === corner) return;
    corner = next;
    cornerChanged();
  }
  const remember = () => {
    const [x, y] = camera.getPosition();
    prefs.set('camAt', { x, y });
    updateCorner();
  };
  function followChoice(appState) {
    const next = choice(appState);
    if (next === selected) return;
    if (next === null) {
      selected = null;
      return;
    }
    // The primary display is a fallback only when first showing the picture.
    if (!next || appState.reselect) return;
    const matches = screen.getAllDisplays().filter((d) => recordedWhole(appState, d));
    const target = matches.length === 1 ? matches[0] : null;
    // Only initial discovery can complete a choice later, on another sync.
    if (!target && selected === '') return;
    const keep = selected === '' && movedBeforeDiscovery;
    selected = next;
    if (!target || keep || !placeable || CAPTURING_PHASES.includes(appState.phase)) return;
    const was = camera.getBounds();
    const current = screen.getDisplayMatching(was);
    if (current.id === target.id) return;
    const at = cameraOnDisplay(current.workArea, target.workArea, was, corner);
    // Give Electron the whole rectangle in device-independent pixels across scale changes.
    camera.setBounds({ ...at, ...box() });
    remember();
  }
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
        corner = null;
        return;
      }
      if (alive()) return followChoice(appState);
      if (asking) return;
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
      if (visible) return updateCorner();
      camera.destroy();
      camera = null;
      corner = null;
    },
    corner: () => corner,
    place(args) {
      if (!alive()) return;
      const box = camera.getBounds();
      const area = screen.getDisplayMatching(box).workArea;
      const keys = Object.keys(args);
      let at;
      if (keys.length === 1 && keys[0] === 'corner') {
        const corners = cameraCorners(area, box);
        if (typeof args.corner !== 'string' || !Object.hasOwn(corners, args.corner)) return;
        at = corners[args.corner];
      } else {
        if (keys.length !== 2 || !keys.includes('dx') || !keys.includes('dy')) return;
        const { dx, dy } = args;
        const step = (n) => [24, -24, 96, -96].includes(n);
        if (!(dx === 0 && step(dy)) && !(dy === 0 && step(dx))) return;
        at = clampCamera(area, { ...box, x: box.x + dx, y: box.y + dy });
      }
      if (selected === '') movedBeforeDiscovery = true;
      camera.setPosition(at.x, at.y);
      remember();
    },
    // The picture follows the pointer while it is dragged.
    drag(dx, dy) {
      if (!alive() || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
      if (selected === '') movedBeforeDiscovery = true;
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
    // Where the picture is, while it shows, so the corner card can keep clear of it.
    bounds: () => (alive() && camera.isVisible() ? camera.getBounds() : null),
    dispose() {
      if (alive()) camera.destroy();
      camera = null;
      corner = null;
    },
  };
}

module.exports = { createCameraWindow };
