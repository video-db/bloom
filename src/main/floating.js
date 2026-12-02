// The windows that float over the person's work (ADR 0005), besides the recorder bar: Practice
// mode's tip card above the bar, and the camera picture. Neither takes focus from the app being
// recorded and both stay above other windows. The recording controls are the recorder bar's
// (windows.js). The tip card is kept out of the recording and of screenshots unless Settings
// says to show the controls (as Call.md does); the camera picture is meant to be seen, so on a
// display recording it is part of it.
const { cameraDisplay, placeOn, whole } = require('./float-placement');

const COACH = { width: 316, height: 230 }; // the tip card's window; its content is centred in it
const CAMERA = { s: 140, m: 200, l: 280 }; // the round picture's width and height

function createFloating({
  screen,
  surface,
  prefs,
  isQuitting,
  anchor = () => null, // where the recorder bar is, while it shows
  still = false, // automated runs: draw the camera picture without opening the camera
  allowCamera = async () => true, // asks macOS for the camera; false when refused
  cameraRefused = () => {},
}) {
  let coach = null; // Practice mode's tip card
  let camera = null;
  let asking = false; // macOS is being asked for the camera
  let latest = null; // the newest state, for when that answer comes back
  const alive = (window) => !!window && !window.isDestroyed();
  // Checked on this Mac (macOS 26.5, 3 Dec 2026): ScreenCaptureKit leaves a protected window
  // out of a display capture built as the recorder builds it. Settings can put it back in.
  const hidden = () => !prefs.all().controlsInRecording;

  // The tip card goes with the bar: same window rules, above it on the same display.
  function createCoach() {
    coach = surface('coach', {
      ...COACH,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      focusable: false,
      alwaysOnTop: true,
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    });
    coach.setAlwaysOnTop(true, 'floating');
    coach.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    coach.setContentProtection(hidden());
    // Something to read, not to press: clicks go to the app beneath it.
    coach.setIgnoreMouseEvents(true);
  }
  // Above the bar, centred on it; below it when the bar is at the top of the screen.
  function placeCoach(bar) {
    const area = screen.getDisplayMatching(bar).workArea;
    const left = bar.x + bar.width / 2 - COACH.width / 2;
    const above = bar.y - COACH.height >= area.y;
    coach.setPosition(
      whole(Math.max(area.x, Math.min(left, area.x + area.width - COACH.width))),
      whole(above ? bar.y - COACH.height : bar.y + bar.height),
    );
  }
  // A tip while one shows, or the one line before the coach listens or when it cannot;
  // nothing when tips are in the panel, muted, or would be in the video.
  const coachWanted = (state) => {
    const c = state.coach;
    if (!c || prefs.all().practiceTips !== 'control' || c.muted) return false;
    if (c.status === 'live') return !!c.tip;
    return ['connecting', 'unavailable'].includes(c.status) && !!c.message;
  };
  function syncCoach(state) {
    const bar = anchor();
    if (!bar || !coachWanted(state)) {
      if (alive(coach) && coach.isVisible()) coach.hide();
      return;
    }
    if (!alive(coach)) createCoach();
    placeCoach(bar);
    if (!coach.isVisible()) coach.showInactive();
  }


  const cameraSize = () => CAMERA[prefs.all().camSize] || CAMERA.m;
  function createCamera() {
    const side = cameraSize();
    camera = surface(
      'camera',
      {
        width: side,
        height: side,
        show: false,
        frame: false,
        transparent: true,
        resizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        hasShadow: false,
        focusable: false,
        alwaysOnTop: true,
        ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      },
      still ? { hash: 'still' } : {},
    );
    camera.setAlwaysOnTop(true, 'floating');
    camera.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    // Not hidden from capture: on a display recording the picture is meant to be seen.
  }
  const cameraWanted = (state) =>
    !!state?.sources.camera && state.account?.status === 'signed-in';
  function showCamera(state) {
    createCamera();
    const display = cameraDisplay(
      state,
      screen.getAllDisplays(),
      screen.getPrimaryDisplay(),
    );
    const side = cameraSize();
    if (display) {
      const at = placeOn(
        display,
        { width: side, height: side },
        prefs.all().camAt,
        true,
      );
      camera.setPosition(at.x, at.y);
    }
    camera.showInactive();
  }
  // Show or remove the camera picture. Closing the window is what releases the camera.
  function syncCamera(state) {
    latest = state;
    if (!cameraWanted(state)) {
      if (alive(camera)) camera.destroy();
      camera = null;
      return;
    }
    if (alive(camera) || asking) return;
    asking = true;
    Promise.resolve()
      .then(allowCamera)
      .catch(() => false)
      .then((allowed) => {
        asking = false;
        if (isQuitting()) return;
        if (!allowed) {
          if (cameraWanted(latest)) cameraRefused();
          return;
        }
        // It may have been turned off again while macOS was asking.
        if (cameraWanted(latest) && !alive(camera)) showCamera(latest);
      });
  }

  return {
    // Called with every state change: show or hide the camera, and place the tip card by the bar.
    sync(state) {
      syncCamera(state);
      syncCoach(state);
    },
    // A display was added, removed or changed. The camera is brought back if the display it
    // was on has gone.
    displaysChanged(state) {
      if (alive(coach) && coach.isVisible()) coach.hide();
      if (alive(camera)) {
        const at = camera.getBounds();
        const visible = screen.getAllDisplays().some(({ workArea: area }) => {
          const x = Math.max(at.x, area.x);
          const y = Math.max(at.y, area.y);
          return (
            Math.min(at.x + at.width, area.x + area.width) - x > 40 &&
            Math.min(at.y + at.height, area.y + area.height) - y > 40
          );
        });
        if (!visible) {
          camera.destroy();
          camera = null;
        }
      }
      this.sync(state);
    },
    // Settings changed whether the controls may be in the recording.
    applyProtection() {
      if (alive(coach)) coach.setContentProtection(hidden());
    },
    // The camera picture follows the pointer while it is dragged, then remembers its place.
    dragCamera(dx, dy) {
      if (!alive(camera) || !Number.isFinite(dx) || !Number.isFinite(dy))
        return;
      const [x, y] = camera.getPosition();
      camera.setPosition(whole(x + dx), whole(y + dy));
    },
    dropCamera() {
      if (!alive(camera)) return;
      const [x, y] = camera.getPosition();
      prefs.set('camAt', { x, y });
    },
    // A new size keeps the picture's bottom-left corner where it is, as far as its display
    // allows. True when the size changed.
    resizeCamera(size) {
      if (!CAMERA[size] || !prefs.set('camSize', size)) return false;
      if (!alive(camera)) return true;
      const side = CAMERA[size];
      const was = camera.getBounds();
      const area = screen.getDisplayMatching(was).workArea;
      const within = (value, from, length) =>
        Math.max(from, Math.min(value, from + length - side));
      camera.setBounds({
        x: whole(within(was.x, area.x, area.width)),
        y: whole(within(was.y + was.height - side, area.y, area.height)),
        width: side,
        height: side,
      });
      this.dropCamera();
      return true;
    },
    // The tip card has the control role: it may read state and send the commands its few
    // actions need (ipc.js CONTROL_COMMANDS).
    roleOf: (window) =>
      alive(coach) && window === coach
        ? 'control'
        : alive(camera) && window === camera
          ? 'camera'
          : null,
    // The camera window is told its size and nothing about the account or recordings.
    cameraState: () => ({ prefs: { camSize: prefs.all().camSize } }),
    send(channel, payload) {
      if (alive(coach)) coach.webContents.send(channel, payload);
      if (alive(camera))
        camera.webContents.send(
          channel,
          channel === 'bloom:state' ? this.cameraState() : payload,
        );
    },
    coachShowing: () => alive(coach) && coach.isVisible(),
    cameraShowing: () => alive(camera) && camera.isVisible(),
    dispose() {
      for (const window of [coach, camera])
        if (alive(window)) window.destroy();
      coach = null;
      camera = null;
    },
  };
}

module.exports = { createFloating };
