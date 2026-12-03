// The recorder bar's window: what opens when the person opens Record.md, and the recording's
// controls (ADR 0015). It owns the window's creation, placement, dragging, click-through and
// when it shows; what it draws is ui/bar/. windows.js creates one and passes in the parts of
// the other windows it needs.
const { BrowserWindow, screen } = require('electron');
const { controlsAvailable } = require('./access');
const { cameraDisplay, whole } = require('./float-placement');

const alive = (window) => !!window && !window.isDestroyed();

// load(window, surface): loads the app's one page for a surface, with the navigation rules.
// ready(state): setup is complete. showPanel, hidePanel, openOnboarding, focusMain: the other
// windows.
function createBarWindow({
  engine,
  prefs,
  webPreferences,
  load,
  ready,
  isQuitting,
  showPanel,
  hidePanel,
  openOnboarding,
  focusMain = () => {},
}) {
  let bar; // the recorder bar
  let barDismissed = false; // closed by the person during this recording: it stays away
  let barLoading = false; // the bar's page is not ready to be shown yet
  // While the main window is open its title bar holds the controls and the floating bar gives
  // way (ADR 0016); main/windows.js says when.
  let docked = false;
  let gliding = 0; // the timer moving the bar to or from the title bar
  let reducedMotion = false;
  // The bar's window never changes size: resizing a see-through window makes macOS draw the old
  // frame at the new place for a moment, which shows as flicker (found in Call.md). The capsule
  // sits in the middle with room for its chooser above or below; where the window draws nothing,
  // clicks pass through (ui/bar/pointer.js says when the pointer is over the bar).
  const BAR_WINDOW = { width: 620, height: 880 };
  // The bar between recordings, centred in the window; it grows to the right while recording
  // (ui/bar/bar.css .rbar). Used to keep it on screen and to place what floats beside it.
  const CAPSULE = { width: 366, height: 54 };
  const GROWTH = 80; // the coach and Hide window, when both show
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
    // A click acts without making Record.md the active app: that would take the keyboard
    // from the app being recorded, and macOS would switch to the desktop of the main window.
    focusable: false,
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
  let centre = null; // where the capsule's centre is on screen
  let drawnAt = null; // where the page was last told to draw it inside the window
  const capsuleCentre = () => centre;
  // Keeps the whole capsule on the display.
  // (GROWTH: the room it needs to its right while recording, so Stop stays on screen.)
  const onDisplay = (at, area) => ({
    x: Math.max(
      area.x + CAPSULE.width / 2,
      Math.min(at.x, area.x + area.width - CAPSULE.width / 2 - GROWTH),
    ),
    y: Math.max(area.y + CAPSULE.height / 2, Math.min(at.y, area.y + area.height - CAPSULE.height / 2)),
  });
  // The window is centred on the capsule where the system allows. macOS will not put a
  // window's top above the menu bar, so near the top of the screen the window stops and the
  // capsule moves up inside it: the page is told where in the window to draw it.
  function moveBar(to) {
    centre = { x: whole(to.x), y: whole(to.y) };
    const next = {
      x: whole(centre.x - BAR_WINDOW.width / 2),
      y: whole(centre.y - BAR_WINDOW.height / 2),
    };
    const [x, y] = bar.getPosition();
    if (x !== next.x || y !== next.y) bar.setPosition(next.x, next.y);
    const [left, top] = bar.getPosition(); // where the system let it go
    // Said only when it changes: away from the top of the screen it is always the middle.
    const inside = { x: centre.x - left, y: centre.y - top };
    if (inside.x === drawnAt?.x && inside.y === drawnAt?.y) return;
    drawnAt = inside;
    bar.webContents.send('bloom:bar', { type: 'at', ...inside });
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
  // Dragged from the page: { start }, then { move } as the pointer moves, then { end }. The
  // bar follows the system's cursor from where it was when the drag began. (An automated run
  // cannot move the system's cursor, so it may say how far instead: { move, dx, dy }.)
  let dragFrom = null; // { centre, cursor } when the drag began
  function dragBar({ start, move, end, dx, dy }) {
    if (end) {
      if (dragFrom && barShowing()) prefs.set('barAt', capsuleCentre());
      dragFrom = null;
      return;
    }
    if (!barShowing() || !centre) return;
    const cursor = screen.getCursorScreenPoint();
    if (start || !dragFrom) dragFrom = { centre, cursor };
    if (!move) return;
    const by =
      Number.isFinite(dx) && Number.isFinite(dy)
        ? { x: dx, y: dy }
        : { x: cursor.x - dragFrom.cursor.x, y: cursor.y - dragFrom.cursor.y };
    const to = { x: dragFrom.centre.x + by.x, y: dragFrom.centre.y + by.y };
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

  // quiet: shown without its entrance, when it glides out of the title bar instead.
  function showBar({ quiet = false } = {}) {
    // Docked, the controls are in the main window: asking for the bar brings that forward.
    if (docked) return focusMain();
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
    bar.showInactive();
    if (arriving) {
      bar.webContents.send('bloom:bar', { type: 'shown', quiet });
      if (drawnAt) bar.webContents.send('bloom:bar', { type: 'at', ...drawnAt });
    }
  }

  function hideBar() {
    dragFrom = null;
    if (!barShowing()) return;
    // Hidden under the pointer it would otherwise keep taking clicks when next shown.
    bar.setIgnoreMouseEvents(true, { forward: true });
    bar.webContents.send('bloom:bar', { type: 'hidden' });
    bar.hide();
  }

  // Over the bar or its chooser the window takes the pointer; elsewhere clicks go through.
  // Applied every time it is said, never skipped as unchanged (see ui/bar/pointer.js).
  function barPointer(inside) {
    if (alive(bar)) bar.setIgnoreMouseEvents(!inside, { forward: true });
  }

  // The bar stays through a recording, as its controls, and after it, ready for the next: only
  // Close puts it away. A recording started another way (the shortcut, the panel) brings it
  // up, unless the person closed it during this recording or Settings turned the on-screen
  // controls off.
  function syncBar(state = engine.getState()) {
    if (docked) return; // the main window's title bar has the controls
    if (!recording(state)) {
      barDismissed = false;
      return;
    }
    if (!prefs.all().floatingControl) return hideBar();
    // Not for setup's own test recording: setup is on screen and keeps the person there.
    if (!barShowing() && !barDismissed && ready(state)) showBar();
  }
  // Close on the bar: between recordings it goes; during one it stays away until asked for.
  function closeBar() {
    barDismissed = recording(engine.getState());
    hideBar();
  }
  engine.onState(syncBar);

  // Add a note: the moment is kept now and the bar's field takes the keyboard to write it.
  // The bar is a non-activating panel, so taking the keyboard does not make Record.md the
  // active app or switch desktops (checked on macOS 26.5). False when there is no bar to
  // write on, so the caller can keep the moment without words.
  function noteOnBar() {
    const state = engine.getState();
    if (docked || !barShowing() || !['recording', 'paused'].includes(state.phase)) return false;
    bar.setFocusable(true);
    bar.webContents.focus();
    bar.webContents.send('bloom:bar', { type: 'note', at: state.elapsed || 0 });
    return true;
  }
  // Whether the page is taking typing (a note, the speaker notes): the bar is focusable only
  // then, and takes the keyboard without making Record.md the active app.
  function keyboard(on) {
    if (!alive(bar)) return;
    bar.setFocusable(!!on);
    if (on) bar.webContents.focus();
  }
  // Something for the floating bar's page to show (a short line, the speaker notes). False
  // when it is not on screen, so main/windows.js can send it to the docked controls instead.
  function tellBar(message) {
    if (docked || !barShowing()) return false;
    bar.webContents.send('bloom:bar', message);
    return true;
  }

  // ---- docking: the bar glides into the main window's title bar and back out (ADR 0016) ----
  // From where the capsule is to `to` (a screen point), its scale from one value to another,
  // over about 0.3 s, easing out; then done(). At once with reduced motion.
  function glide(to, scale, done) {
    clearInterval(gliding); // a glide still under way gives way to this one
    gliding = 0;
    const from = centre;
    const started = Date.now();
    const ms = reducedMotion || !from ? 0 : 280;
    const step = () => {
      const t = ms ? Math.min(1, (Date.now() - started) / ms) : 1;
      const eased = 1 - (1 - t) ** 3;
      if (from) moveBar({ x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased });
      else moveBar(to);
      bar.webContents.send('bloom:bar', {
        type: 'scale',
        value: scale[0] + (scale[1] - scale[0]) * eased,
      });
      if (t < 1) return;
      clearInterval(gliding);
      gliding = 0;
      done();
    };
    step();
    if (ms) gliding = setInterval(step, 16);
  }
  const middleOf = (slot) => ({ x: slot.x + slot.width / 2, y: slot.y + slot.height / 2 });
  // slot: where the docked controls are on screen. The floating bar, if up, glides there and
  // gives way.
  function dock(slot) {
    if (docked) return;
    docked = true;
    if (!barShowing()) return;
    dragFrom = null;
    glide(middleOf(slot), [1, slot.height / CAPSULE.height], () => {
      if (docked) hideBar();
    });
  }
  // The main window has gone, or the recording needs the floating bar: it glides out of the
  // title bar (slot) to where it floated before, unless it is not wanted.
  function undock(slot) {
    if (!docked) return;
    docked = false;
    const state = engine.getState();
    if (recording(state) && (!prefs.all().floatingControl || barDismissed)) return;
    if (!controlsAvailable(state, prefs.all())) return;
    if (!alive(bar)) return showBar(); // never shown yet: it simply appears
    // Where it will settle: where it was left, or the foot of the screen.
    placeBar();
    const home = centre;
    if (slot) {
      moveBar(middleOf(slot));
      bar.webContents.send('bloom:bar', { type: 'scale', value: slot.height / CAPSULE.height });
    }
    showBar({ quiet: !!slot });
    if (slot && home) glide(home, [slot.height / CAPSULE.height, 1], () => {});
  }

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
    noteOnBar,
    keyboard,
    tellBar,
    dock,
    undock,
    isDocked: () => docked,
    setReducedMotion(value) {
      reducedMotion = !!value;
    },
    // Where the bar is, for what floats beside it (AI Assist mode's tips); null when hidden.
    barBounds: () => {
      if (!barShowing() || !centre) return null;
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
