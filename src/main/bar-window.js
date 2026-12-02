// The recorder bar's window: what opens when the person opens Record.md, and the recording's
// controls (ADR 0015). It owns the window's creation, placement, dragging, click-through and
// when it shows; what it draws is ui/bar/. windows.js creates one and passes in the parts of
// the other windows it needs.
const { BrowserWindow, screen } = require('electron');
const { controlsAvailable } = require('./access');
const { cameraDisplay, whole } = require('./float-placement');

const alive = (window) => !!window && !window.isDestroyed();

// load(window, surface): loads the app's one page for a surface, with the navigation rules.
// reveal(window): shows and focuses, or shows without focus in an automated run.
// ready(state): setup is complete. showPanel, hidePanel, openOnboarding: the other windows.
function createBarWindow({
  engine,
  prefs,
  webPreferences,
  load,
  reveal,
  ready,
  isQuitting,
  showPanel,
  hidePanel,
  openOnboarding,
}) {
  let bar; // the recorder bar
  let barDismissed = false; // closed by the person during this recording: it stays away
  let barLoading = false; // the bar's page is not ready to be shown yet
  // The bar's window never changes size: resizing a see-through window makes macOS draw the old
  // frame at the new place for a moment, which shows as flicker (found in Call.md). The capsule
  // sits in the middle with room for its chooser above or below; where the window draws nothing,
  // clicks pass through (ui/bar/pointer.js says when the pointer is over the bar).
  const BAR_WINDOW = { width: 620, height: 880 };
  // The bar between recordings, centred in the window; it grows to the right while recording
  // (ui/bar/bar.css .rbar). Used to keep it on screen and to place what floats beside it.
  const CAPSULE = { width: 350, height: 54 };
  const GROWTH = 120; // Mark, the coach and Hide window, when all three show
  // It floats at the foot of the display that will be recorded and stays through the
  // recording as its controls (ADR 0015).
  // Kept out of recordings and screenshots unless Settings says to show the controls in them
  // (checked on macOS 26.5: ScreenCaptureKit leaves such a window out of a display capture).
  const hiddenFromCapture = () => !prefs.all().controlsInRecording;
  const floatOver = (window) => {
    window.setAlwaysOnTop(true, 'floating');
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    window.setContentProtection(hiddenFromCapture());
  };
  const glass = {
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false, // the bar draws its own
    alwaysOnTop: true,
    hiddenInMissionControl: true, // not one of the app's windows to arrange or switch to
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    webPreferences,
  };
  function createBar() {
    // Moved only from here (dragBar): the system's own window dragging is not used.
    bar = new BrowserWindow({ ...glass, ...BAR_WINDOW, movable: false });
    floatOver(bar);
    bar.setIgnoreMouseEvents(true, { forward: true });
    load(bar, 'recorder');
    bar.on('close', (event) => {
      if (!isQuitting()) {
        event.preventDefault();
        hideBar();
      }
    });
  }
  const barDisplay = (state = engine.getState()) =>
    cameraDisplay(state, screen.getAllDisplays(), screen.getPrimaryDisplay());
  // The capsule's centre is what is placed and remembered; the window is centred on it and
  // may reach past the screen's edges, where it draws nothing.
  const capsuleCentre = () => {
    const b = bar.getBounds();
    return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
  };
  // Keeps the whole capsule on the display.
  // (GROWTH: the room it needs to its right while recording, so Stop stays on screen.)
  const onDisplay = (at, area) => ({
    x: Math.max(
      area.x + CAPSULE.width / 2,
      Math.min(at.x, area.x + area.width - CAPSULE.width / 2 - GROWTH),
    ),
    y: Math.max(area.y + CAPSULE.height / 2, Math.min(at.y, area.y + area.height - CAPSULE.height / 2)),
  });
  function moveBar(centre) {
    const next = {
      x: whole(centre.x - BAR_WINDOW.width / 2),
      y: whole(centre.y - BAR_WINDOW.height / 2),
    };
    const [x, y] = bar.getPosition();
    if (x !== next.x || y !== next.y) bar.setPosition(next.x, next.y);
  }
  function placeBar() {
    if (!alive(bar)) return;
    // Once up, the bar stays on its screen whatever is chosen to record; it opens on the
    // screen that will be recorded, where it was last left or at the foot of the screen.
    if (barShowing()) return;
    const display = barDisplay();
    if (!display) return;
    const area = display.workArea;
    const at = prefs.all().barAt;
    const left =
      at &&
      at.x >= area.x &&
      at.x <= area.x + area.width &&
      at.y >= area.y &&
      at.y <= area.y + area.height;
    moveBar(
      onDisplay(
        left ? at : { x: area.x + area.width / 2, y: area.y + area.height - 16 - CAPSULE.height / 2 },
        area,
      ),
    );
  }
  // Dragged from the page: { dx, dy } from where the drag began, then { end }.
  let dragFrom = null;
  function dragBar({ dx, dy, end }) {
    if (end) {
      if (dragFrom && barShowing()) prefs.set('barAt', capsuleCentre());
      dragFrom = null;
      return;
    }
    if (!barShowing()) return;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    dragFrom ||= capsuleCentre();
    const to = { x: dragFrom.x + dx, y: dragFrom.y + dy };
    const point = { x: whole(to.x), y: whole(to.y) };
    moveBar(onDisplay(to, screen.getDisplayNearestPoint(point).workArea));
  }
  const barShowing = () => alive(bar) && bar.isVisible();
  // Between recordings, or recording: the same bar is the recorder and then the controls.
  const between = (state) =>
    !['starting', 'recording', 'paused', 'stopping', 'stopped'].includes(
      state.phase,
    );
  const recording = (state) =>
    ['starting', 'recording', 'paused'].includes(state.phase);

  function showBar() {
    barDismissed = false; // asked for: it comes back
    const state = engine.getState();
    if (!controlsAvailable(state, prefs.all())) {
      hideBar();
      hidePanel();
      openOnboarding();
      return;
    }
    // A recording under way shows its controls on the bar, unless Settings turned them off;
    // a capture that needs attention is the panel's to explain.
    if (!between(state) && !(recording(state) && prefs.all().floatingControl)) {
      showPanel();
      return;
    }
    if (!alive(bar)) {
      createBar();
      barLoading = true;
      bar.once('ready-to-show', () => {
        barLoading = false;
        showBar();
      });
      return;
    }
    if (barLoading) return; // asked again before its page was ready: the first call shows it
    if (between(state)) hidePanel(); // while recording the panel may stay beside the bar
    if (between(state)) {
      // Fresh sources each time it opens; the open windows too, so one can be chosen.
      if (!state.sample) engine.command('refreshSources');
      engine.command('refreshWindows');
    }
    placeBar();
    const arriving = !bar.isVisible();
    // While recording the bar never takes the keyboard from the app being recorded.
    const live = recording(state);
    bar.setFocusable(!live);
    if (live) bar.showInactive();
    else reveal(bar);
    if (arriving) bar.webContents.send('bloom:view', 'bar-shown');
  }

  function hideBar() {
    dragFrom = null;
    if (!barShowing()) return;
    // Hidden under the pointer it would otherwise keep taking clicks when next shown.
    bar.setIgnoreMouseEvents(true, { forward: true });
    bar.webContents.send('bloom:view', 'bar-hidden');
    bar.hide();
  }

  // Over the bar or its chooser the window takes the pointer; elsewhere clicks go through.
  // Applied every time it is said, never skipped as unchanged (see ui/bar/pointer.js).
  function barPointer(inside) {
    if (alive(bar)) bar.setIgnoreMouseEvents(!inside, { forward: true });
  }

  // The bar stays through a recording, as its controls, and goes once the recording stops. A
  // recording started another way (the shortcut, the panel) brings it up, unless the person
  // closed it during this recording or Settings turned the on-screen controls off.
  function syncBar(state = engine.getState()) {
    if (recording(state)) {
      if (!prefs.all().floatingControl) return hideBar();
      if (!barShowing()) {
        // Not for setup's own test recording: setup is on screen and keeps the person there.
        if (!barDismissed && ready(state)) showBar();
        return;
      }
      // It can no longer take the keyboard from the app being recorded. Not blur(): on macOS
      // that orders the window out and back, which shows as the bar vanishing for a moment.
      if (bar.isFocusable()) bar.setFocusable(false);
      return;
    }
    barDismissed = false;
    if (!barShowing()) return;
    if (!between(state)) return hideBar();
    if (!bar.isFocusable()) bar.setFocusable(true);
  }
  // Close on the bar: between recordings it goes; during one it stays away until asked for.
  function closeBar() {
    barDismissed = recording(engine.getState());
    hideBar();
  }
  engine.onState(syncBar);

  // Settings changed whether the controls may be in the recording.
  function applyProtection() {
    if (alive(bar)) bar.setContentProtection(hiddenFromCapture());
  }

  return {
    window: () => bar,
    showBar,
    // For the other windows: the bar makes way between recordings, and stays during one.
    hideBar: () => {
      if (!recording(engine.getState())) hideBar();
    },
    // Setup is no longer complete: it goes whatever is happening.
    dropBar: hideBar,
    closeBar,
    syncBar,
    applyProtection,
    barShowing,
    barPointer,
    dragBar,
    // Where the bar is, for what floats beside it (AI Assist mode's tips); null when hidden.
    barBounds: () => {
      if (!barShowing()) return null;
      const c = capsuleCentre();
      return {
        x: Math.round(c.x - CAPSULE.width / 2),
        y: Math.round(c.y - CAPSULE.height / 2),
        ...CAPSULE,
      };
    },
  };
}

module.exports = { createBarWindow };
