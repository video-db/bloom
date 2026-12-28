// The recorder bar's window: what opens when the person opens Record.md, and the recording's
// controls. It owns the window's creation, placement, dragging, click-through and
// when it shows; what it draws is ui/bar/. windows.js creates one and passes in the parts of
// the other windows it needs.
//
// How it is kept sound (bar-place.js has the two pure parts):
// - Facts, then a decision. Clicks, the recorder and the main window only change facts
//   (wanted, dismissed, host). settle() then works out the one place the bar belongs:
//   hidden, floating, or docked in the main window's title bar.
// - One pose, one mover. Where the capsule is, how big and how solid are one pose, held by
//   the glide. Every transition goes from the pose it has now to a target pose, and the page
//   is told the whole pose each time, so nothing it draws can be left over from a move that
//   was interrupted.
const { controlsAvailable } = require('./access');
const { cameraDisplay, safeDisplay, recordedWhole, whole } = require('./float-placement');
const {
  barPlace,
  createGlide,
  fitWindow,
  LIVE,
  BAR_WINDOW,
  CAPSULE,
  GROWTH,
} = require('./bar-place');
const { windowSystem } = require('./window-system');
const { whenReady } = require('./when-ready');

const alive = (window) => !!window && !window.isDestroyed();
// The bar travelling to or from the title bar. Measured on macOS (18 frames in 0.32 s, none
// more than 21 ms apart). Not checked on Windows or Linux, where moving a see-through window
// every frame may not be smooth: there the bar and the docked controls simply change places.
const glideMs = (platform) => (platform === 'darwin' ? 340 : 0);

// load(window, surface): loads the app's one page for a surface, with the navigation rules.
// showPanel, hidePanel, openOnboarding, focusMain: the other windows.
// handoff(): tells the main window its title bar is about to receive the bar.
function createBarWindow({
  engine,
  prefs,
  webPreferences,
  load,
  isQuitting,
  showPanel,
  hidePanel,
  openOnboarding,
  focusMain = () => {},
  handoff = () => {},
  background = false, // an automated run: nothing takes the keyboard from the person at it
  wakeDelayMs = 1000, // after a wake or an unlock, how long before the bar's input is applied again
  // What the system allows (window-system.js), and Electron's window and screen: given by
  // tests, which run without Electron.
  system = windowSystem({ platform: process.platform, env: process.env }),
  electron = require('electron'),
}) {
  const { BrowserWindow, screen, powerMonitor } = electron;
  const GLIDE_MS = glideMs(system.platform);
  let bar; // the window
  let loading = false; // its page is not ready to be shown yet
  let waiting = []; // what its page is to be told once it has loaded
  // The facts.
  let wanted = false; // the person opened the bar and has not closed it
  let dismissed = false; // they closed it during this recording: it stays away
  let out = false; // it came out of the main window for a recording; back once that is in front
  let host = { open: false, focused: false, slot: null }; // the main window (windows.js)
  // Where the controls are now, or are on their way to.
  let place = 'hidden';
  let reducedMotion = false;

  // On macOS and Windows the bar's window never changes size (BAR_WINDOW): resizing a
  // see-through window makes macOS draw the old frame at the new place for a moment, which
  // shows as flicker (found in Call.md). The capsule sits in the middle with room for its
  // chooser above or below; where the window draws nothing, clicks pass through
  // (ui/bar/pointer.js says when the pointer is over the bar). Linux cannot pass clicks through
  // and still hear the pointer, so there the window is the size of the bar and what it has
  // open (fitWindow), and takes every click on it.
  let reach = null; // how far what the page draws goes from the capsule's middle
  const moved = []; // told after the bar moves (onMoved)
  const tellMoved = () => moved.forEach((fn) => fn());
  // Kept out of recordings and screenshots unless Settings says to show the controls in them
  // (checked on macOS 26.5: ScreenCaptureKit leaves such a window out of a display capture).
  const hiddenFromCapture = () => !prefs.all().controlsInRecording;
  function createBar() {
    bar = new BrowserWindow({
      ...BAR_WINDOW,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false, // moved only from here: the system's own window dragging is not used
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false, // the bar draws its own
      // A click acts without making Record.md the active app: that would take the keyboard
      // from the app being recorded, and macOS would switch to the desktop of the main window.
      focusable: false,
      alwaysOnTop: true,
      hiddenInMissionControl: true, // not one of the app's windows to arrange or switch to
      ...(system.platform === 'darwin' ? { type: 'panel' } : {}),
      webPreferences,
    });
    bar.setAlwaysOnTop(true, 'floating');
    bar.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    bar.setContentProtection(hiddenFromCapture());
    if (system.clickThrough) bar.setIgnoreMouseEvents(true, { forward: true });
    load(bar, 'recorder');
    // A page that crashed is loaded again (windows.js); once it has, it is told again that it
    // shows and where, as nothing it was told before survived.
    let revived = false;
    bar.webContents.on('render-process-gone', (_event, details) => {
      if (details?.reason !== 'clean-exit') revived = true;
    });
    bar.webContents.on('did-finish-load', () => {
      if (!revived) return;
      revived = false;
      redrawAfterReload();
    });
    // Shown again, its pointer forwarding may not have come back with it (Windows).
    bar.on('show', () => recoverInput());
    bar.on('close', (event) => {
      if (isQuitting()) return;
      event.preventDefault();
      closeBar();
    });
  }
  const barShowing = () => alive(bar) && bar.isVisible();
  const tell = (message) => alive(bar) && bar.webContents.send('bloom:bar', message);

  // ---- the pose: the capsule's centre on screen, its size and how solid it is ---------------
  // Drawing a pose: the window is centred on the capsule where the system allows. macOS will
  // not put a window's top above the menu bar, so near the top of the screen the window stops
  // and the capsule moves up inside it; the page is told where in the window to draw it.
  const glide = createGlide({
    apply(pose) {
      if (!alive(bar)) return;
      applyPose(pose);
      tellMoved();
    },
  });
  function applyPose(pose) {
    if (!system.clickThrough) return applyFitted(pose);
    const next = {
      x: whole(pose.x - BAR_WINDOW.width / 2),
      y: whole(pose.y - BAR_WINDOW.height / 2),
    };
    const [x, y] = bar.getPosition();
    if (x !== next.x || y !== next.y) bar.setPosition(next.x, next.y);
    const [left, top] = bar.getPosition(); // where the system let it go
    tell({
      type: 'pose',
      x: pose.x - left,
      y: pose.y - top,
      scale: pose.scale,
      opacity: pose.opacity,
    });
  }
  // Linux: the window round the bar and what it has open. Placed where the system allows it
  // (X11); on Wayland only its size is the app's, and the page draws the bar at its top. The
  // page is also told the room above the bar on its display, as the window's own top says
  // nothing about it there, and how wide the window is, to centre what it opens on the bar.
  function applyFitted(pose) {
    const fit = fitWindow({ centre: pose, reach, wayland: !system.placeable });
    const now = bar.getBounds();
    const { width, height } = fit.bounds;
    let inner = fit.inner;
    let room = 0; // Wayland: no room above that can be known; it opens below
    if (system.placeable) {
      const next = { ...fit.bounds, x: whole(fit.bounds.x), y: whole(fit.bounds.y) };
      if (['x', 'y', 'width', 'height'].some((k) => now[k] !== next[k])) {
        bar.setResizable(true);
        bar.setBounds(next);
        bar.setResizable(false);
      }
      const [left, top] = bar.getPosition(); // where the system let it go
      inner = { x: pose.x - left, y: pose.y - top };
      room = pose.y - screen.getDisplayNearestPoint({ x: whole(pose.x), y: whole(pose.y) }).workArea.y;
    } else if (now.width !== width || now.height !== height) {
      // A window that cannot be resized by the person cannot be resized by the app either on
      // Wayland: allowed for the moment the size is set.
      bar.setResizable(true);
      bar.setBounds({ width, height });
      bar.setResizable(false);
    }
    tell({
      type: 'pose',
      ...inner,
      scale: pose.scale,
      opacity: pose.opacity,
      room,
      mid: width / 2,
    });
  }
  const at = () => glide.pose();
  // The page says how far what it draws reaches from the capsule's middle: on Linux the window
  // is fitted round it again.
  function setReach(next) {
    const keys = ['up', 'down', 'left', 'right'];
    if (!keys.every((k) => Number.isFinite(next?.[k]))) return;
    const clean = Object.fromEntries(keys.map((k) => [k, Math.max(0, Math.min(2000, Math.ceil(next[k])))]));
    if (reach && keys.every((k) => reach[k] === clean[k])) return;
    reach = clean;
    if (!system.clickThrough && barShowing() && at() && !glide.moving()) glide.set(at());
    else tellMoved();
  }
  const inside = (point, r) =>
    point.x >= r.x && point.x < r.x + r.width && point.y >= r.y && point.y < r.y + r.height;
  // Keeps the whole capsule on the display.
  // (GROWTH: the room it needs to its right while recording, so Stop stays on screen.)
  const onDisplay = (point, area) => ({
    x: Math.max(
      area.x + CAPSULE.width / 2,
      Math.min(point.x, area.x + area.width - CAPSULE.width / 2 - GROWTH),
    ),
    y: Math.max(
      area.y + CAPSULE.height / 2,
      Math.min(point.y, area.y + area.height - CAPSULE.height / 2),
    ),
  });
  // Where nothing keeps the bar out of a recording (Linux) and it is to be kept out, it keeps
  // to a display that is not being recorded whenever there is one.
  const keptOff = () => !system.protectedFromCapture && system.placeable && hiddenFromCapture();
  // Floating: where it was last left on the display that will be recorded, or the foot of it;
  // on Linux on another display when there is one.
  function homePose() {
    const state = engine.getState();
    const displays = screen.getAllDisplays();
    const display =
      (keptOff() && !state.sources.window && safeDisplay(state, displays, screen.getPrimaryDisplay())) ||
      cameraDisplay(state, displays, screen.getPrimaryDisplay());
    const area = (display || screen.getPrimaryDisplay()).workArea;
    const left = prefs.all().barAt;
    const kept =
      left &&
      left.x >= area.x &&
      left.x <= area.x + area.width &&
      left.y >= area.y &&
      left.y <= area.y + area.height;
    const point = kept
      ? left
      : { x: area.x + area.width / 2, y: area.y + area.height - 16 - CAPSULE.height / 2 };
    return { ...onDisplay(point, area), scale: 1, opacity: 1 };
  }
  // Out of the title bar: back where it was floating when it went in, on that display, when
  // the display is still there; otherwise its place on the display that will be recorded.
  let parked = null; // where it was floating when it went into the title bar
  let floatingTo = null; // where it is gliding to while it floats
  function returnPose() {
    const point = parked && { x: whole(parked.x), y: whole(parked.y) };
    const on = point && screen.getAllDisplays().find((d) => inside(point, d.bounds));
    if (!on) return homePose();
    return { ...onDisplay(parked, on.workArea), scale: 1, opacity: 1 };
  }
  // In the title bar: over the docked controls, at their size, given way to them.
  const slotPose = (slot) => ({
    x: slot.x + slot.width / 2,
    y: slot.y + slot.height / 2,
    scale: slot.height / CAPSULE.height,
    opacity: 0,
  });

  // ---- the decision, and the moves between places -----------------------------------------
  const travelMs = () => (reducedMotion ? 0 : GLIDE_MS);
  const between = (state) =>
    ![...LIVE, 'stopping', 'stopped'].includes(state.phase);
  const recording = (state) => LIVE.includes(state.phase);

  // A recording is starting with the bar on the display it records, which nothing can keep it
  // out of (Linux): it moves to another display if there is one.
  function moveOffRecorded() {
    if (!keptOff() || place !== 'floating' || !barShowing() || !at() || glide.moving()) return;
    const state = engine.getState();
    const centre = { x: whole(at().x), y: whole(at().y) };
    if (!recordedWhole(state, screen.getDisplayNearestPoint(centre))) return;
    if (!safeDisplay(state, screen.getAllDisplays(), screen.getPrimaryDisplay())) return;
    dragFrom = null;
    glide.set(homePose());
  }

  // Works out where the bar belongs and takes it there. Called after any fact changes.
  let wasLive = false;
  // Given the state when a new one comes; otherwise it is read (a copy of the whole library).
  function settle(given) {
    if (isQuitting()) return; // its windows are going; nothing is placed again
    const state = given || engine.getState();
    const began = recording(state) && !wasLive;
    wasLive = recording(state);
    const available = controlsAvailable(state, prefs.all());
    if (!recording(state)) dismissed = false;
    // A recording brings its controls up; they then stay for the next one.
    else if (prefs.all().floatingControl && !dismissed) wanted = true;
    // Without setup there is no bar to want: it is asked for again once setup is done.
    if (!available) wanted = false;
    if (!host.open || host.focused) out = false;
    const next = barPlace({
      available,
      wanted,
      dismissed,
      phase: state.phase,
      floatingControl: prefs.all().floatingControl,
      host,
      out,
    });
    // Recording another app with the main window open behind it, the controls float; after
    // Stop they stay where the person is rather than go back into that window.
    if (recording(state) && host.open && next === 'floating') out = true;
    if (next === place) {
      if (began) moveOffRecorded();
      return;
    }
    const from = place;
    place = next;
    if (next === 'hidden') parked = null; // shown again later, it goes to its place
    if (next === 'floating') floatFrom(from);
    else if (next === 'docked' && from === 'floating') intoDock();
    else hideWindow();
  }

  function floatFrom(from) {
    if (!alive(bar)) {
      createBar();
      loading = true;
      // Shown once its page is ready (on Linux under Wayland, once it has loaded: when-ready.js).
      const created = bar;
      whenReady(
        bar,
        () => {
          if (created !== bar) return;
          loading = false;
          if (place === 'floating') floatFrom(from);
          for (const message of waiting.splice(0)) tell(message);
        },
        { platform: system.platform },
      );
      return;
    }
    if (loading) return; // its page is not ready: the first call shows it
    const state = engine.getState();
    if (between(state)) {
      hidePanel(); // while recording the panel may stay beside the bar
      // Fresh sources each time it opens; the open windows too, so one can be chosen.
      if (!state.sample) engine.command('refreshSources');
      engine.command('refreshWindows');
      // A command reports its state at once, which can settle the bar somewhere else.
      if (place !== 'floating') return;
    }
    const ms = travelMs();
    const target = from === 'docked' ? returnPose() : homePose();
    floatingTo = target;
    // Still on screen, on its way into the title bar: it turns back from where it is.
    if (barShowing()) return glide.to(target, ms);
    // Out of the title bar: it appears over the docked controls and travels to its place.
    const out = from === 'docked' && host.slot && ms > 0;
    glide.set(out ? slotPose(host.slot) : target);
    greet();
    bar.showInactive();
    tell({ type: 'shown', entrance: !out });
    if (out) glide.to(target, ms);
  }

  // The floating bar travels up into the title bar, dissolving as the controls there appear.
  function intoDock() {
    dragFrom = null;
    if (!barShowing() || !host.slot) return hideWindow();
    // Where it floats now, or is still gliding to.
    const now = glide.moving() && floatingTo ? floatingTo : at();
    parked = now && { x: now.x, y: now.y };
    if (travelMs() > 0) handoff(); // nothing arrives when it does not travel
    glide.to(slotPose(host.slot), travelMs(), () => {
      if (place === 'docked') hideWindow();
    });
  }

  // What the page needs to know about the system before it draws: on Wayland the capsule is
  // where the compositor moves the window from.
  const greet = () => tell({ type: 'system', dragRegion: !system.placeable });

  function hideWindow() {
    dragFrom = null;
    if (!barShowing()) return;
    // Hidden under the pointer it would otherwise keep taking clicks when next shown; and it
    // gives back the keyboard if it was typing.
    if (system.clickThrough) bar.setIgnoreMouseEvents(true, { forward: true });
    bar.setFocusable(false);
    tell({ type: 'hidden' });
    bar.hide();
  }

  // The page came back after a crash: its typing went with it, and it is told it shows and
  // where the capsule is, from the pose the bar has now.
  function redrawAfterReload() {
    if (!alive(bar)) return;
    bar.setFocusable(false);
    if (place !== 'floating' || !barShowing()) return;
    greet();
    tell({ type: 'shown', entrance: false });
    if (at() && !glide.moving()) glide.set(at()); // a move under way sends its own
  }

  // ---- what changes the facts ---------------------------------------------------------------
  // The person asked for the bar: Spotlight, the Dock, opening the app again, the shortcut.
  function showBar() {
    const state = engine.getState();
    if (!controlsAvailable(state, prefs.all())) {
      wanted = false;
      settle();
      hidePanel();
      openOnboarding();
      return;
    }
    // A capture that needs attention, or a recording with on-screen controls turned off, is
    // the panel's to show.
    if (!between(state) && !(recording(state) && prefs.all().floatingControl))
      return showPanel();
    wanted = true;
    dismissed = false;
    settle();
    // Docked, the controls are in the main window: asking for them brings that forward.
    if (place === 'docked') focusMain();
  }
  // Close on the bar: between recordings it goes; during one it stays away until asked for.
  function closeBar() {
    dismissed = recording(engine.getState());
    wanted = false;
    settle();
  }
  // Another window takes its place between recordings (the tray panel); it stays during one.
  function makeWay() {
    if (recording(engine.getState())) return;
    wanted = false;
    settle();
  }
  // The main window, as it is now: { open, focused, slot }. Leaving it brings the bar back.
  function setHost(next) {
    if (host.open && !next.open) wanted = true;
    host = next;
    settle();
  }
  engine.onState((state) => settle(state));

  // Over the bar or its chooser the window takes the pointer; elsewhere clicks go through.
  // Applied every time it is said, never skipped as unchanged (see ui/bar/pointer.js). Where
  // clicks cannot pass through (Linux) the window takes them all.
  function barPointer(inside) {
    if (alive(bar) && system.clickThrough) bar.setIgnoreMouseEvents(!inside, { forward: true });
  }

  // Windows: after a remote desktop reconnect, an unlock, a wake, a display change or the bar
  // being shown again, the system can stop forwarding the pointer to a window that lets clicks
  // through, and stop letting it take them: the page then never hears the pointer arrive, and a
  // click on the bar goes to the app behind it. Applying the same value again changes nothing,
  // so forwarding is turned off and on again (Electron hooks the mouse afresh), the window takes
  // clicks if the pointer is on the capsule now, and the page is told where the pointer is, to
  // say exactly what is under it (ui/bar/pointer.js) without waiting for it to move.
  function recoverInput() {
    if (!system.inputRecovery || !system.clickThrough || !barShowing() || !at()) return;
    const cursor = screen.getCursorScreenPoint();
    const [left, top] = bar.getPosition();
    const live = recording(engine.getState()) ? GROWTH : 0;
    const capsule = {
      x: at().x - CAPSULE.width / 2,
      y: at().y - CAPSULE.height / 2,
      width: CAPSULE.width + live,
      height: CAPSULE.height,
    };
    bar.setIgnoreMouseEvents(false);
    bar.setIgnoreMouseEvents(!inside(cursor, capsule), { forward: true });
    tell({ type: 'pointer', x: cursor.x - left, y: cursor.y - top });
  }
  // Wake and unlock come before the desktop is drawn again: a moment later.
  if (system.inputRecovery && powerMonitor)
    for (const event of ['unlock-screen', 'resume'])
      powerMonitor.on(event, () => setTimeout(recoverInput, wakeDelayMs));

  // Dragged from the page: { start }, then { move } as the pointer moves, then { end }. The
  // bar follows the system's cursor from where it was when the drag began. (An automated run
  // cannot move the system's cursor, so it may say how far instead: { move, dx, dy }.)
  let dragFrom = null; // { centre, cursor } when the drag began
  function dragBar({ start, move, end, dx, dy }) {
    if (end) {
      if (dragFrom && barShowing()) prefs.set('barAt', { x: at().x, y: at().y });
      dragFrom = null;
      return;
    }
    // Not while it is on its way somewhere: that move finishes first. Not on Wayland, which
    // neither says where the cursor is nor lets a window be put anywhere: the compositor
    // moves the bar from its capsule there (greet).
    if (place !== 'floating' || !barShowing() || glide.moving() || !system.placeable) return;
    const cursor = screen.getCursorScreenPoint();
    if (start || !dragFrom) dragFrom = { centre: at(), cursor };
    if (!move) return;
    const by =
      Number.isFinite(dx) && Number.isFinite(dy)
        ? { x: dx, y: dy }
        : { x: cursor.x - dragFrom.cursor.x, y: cursor.y - dragFrom.cursor.y };
    const to = { x: dragFrom.centre.x + by.x, y: dragFrom.centre.y + by.y };
    const point = { x: whole(to.x), y: whole(to.y) };
    glide.set({
      ...onDisplay(to, screen.getDisplayNearestPoint(point).workArea),
      scale: 1,
      opacity: 1,
    });
  }

  // A display was added, removed or changed. A bar whose middle is on no display any more goes
  // back to its place on the display that will be recorded; one still on a display is kept
  // within it, as its work area may have changed. Either way the window and the page are told
  // where it is again.
  // A remote desktop reconnect changes the displays too: the input is applied again after.
  function displaysChanged() {
    if (place !== 'floating' || !barShowing() || !at() || glide.moving()) return;
    dragFrom = null;
    const centre = { x: whole(at().x), y: whole(at().y) };
    if (!screen.getAllDisplays().some((d) => inside(centre, d.bounds))) glide.set(homePose());
    else {
      const area = screen.getDisplayNearestPoint(centre).workArea;
      glide.set({ ...at(), ...onDisplay(at(), area) });
    }
    recoverInput();
  }

  // Add a note: the moment is kept now and the bar's field takes the keyboard to write it.
  // The bar is a non-activating panel, so taking the keyboard does not make Record.md the
  // active app or switch desktops (checked on macOS 26.5). False when there is no bar to
  // write on, so the caller can keep the moment without words.
  const floatingNow = () => place === 'floating' && barShowing();
  function noteOnBar() {
    const state = engine.getState();
    if (!floatingNow() || !['recording', 'paused'].includes(state.phase)) return false;
    keyboard(true);
    tell({ type: 'note', at: state.elapsed || 0 });
    return true;
  }
  // Whether the page is taking typing (a note, the speaker notes): the bar is focusable only
  // then.
  function keyboard(on) {
    if (!alive(bar)) return;
    bar.setFocusable(!!on);
    if (on && !background) bar.webContents.focus();
  }

  return {
    window: () => bar,
    showBar,
    closeBar,
    hideBar: makeWay,
    setHost,
    displaysChanged,
    setReach,
    // A preference or setup changed: where the bar belongs is worked out again.
    settle,
    place: () => place,
    barShowing,
    barPointer,
    recoverInput,
    dragBar,
    noteOnBar,
    keyboard,
    // Something for the floating bar's page to show (a short line, the speaker notes). False
    // when it is not the one on screen, so windows.js can tell the docked controls instead.
    // Asked for as it opens, it is told once its page has loaded.
    tellBar(message) {
      if (loading && place === 'floating') return waiting.push(message) > 0;
      return floatingNow() && (tell(message), true);
    },
    // Settings changed whether the controls may be in the recording.
    applyProtection() {
      if (alive(bar)) bar.setContentProtection(hiddenFromCapture());
    },
    setReducedMotion(value) {
      reducedMotion = !!value;
    },
    // Where the bar is, for what floats beside it (AI Assist mode's tips); null when hidden.
    // reach: the capsule and whatever it has open (the camera list, the ⋮ menu, a note), so
    // the tip card can keep clear of it; the capsule alone until the page has said.
    barBounds: () =>
      floatingNow() && at()
        ? {
            x: Math.round(at().x - CAPSULE.width / 2),
            y: Math.round(at().y - CAPSULE.height / 2),
            ...CAPSULE,
            reach: reach
              ? {
                  x: Math.round(at().x - reach.left),
                  y: Math.round(at().y - reach.up),
                  width: reach.left + reach.right,
                  height: reach.up + reach.down,
                }
              : null,
          }
        : null,
    // fn() after the bar has moved or what it has open has changed: what floats beside it
    // follows, also while paused, when no state arrives to move it.
    onMoved(fn) {
      moved.push(fn);
    },
  };
}

module.exports = { createBarWindow };
