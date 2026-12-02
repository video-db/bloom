// The windows: the tray panel, the recorder bar, the main workspace and onboarding.
// Owns their creation, placement and visibility, and knows which of them a renderer message came from.
const path = require('node:path');
const { BrowserWindow, screen } = require('electron');
const { setupReady, captureActive, controlsAvailable } = require('./access');
const { cameraDisplay, whole } = require('./float-placement');

const alive = (window) => !!window && !window.isDestroyed();

function createWindows({
  ui,
  preload,
  keepOpen,
  background = false, // an automated run: windows open without taking focus
  theme,
  engine,
  prefs,
  tray,
  isQuitting,
}) {
  let panel, mainWindow, onboarding;
  let bar, outline; // the recorder bar, and the outline round the display it will record
  let barLoading = false; // the bar's page is not ready to be shown yet
  // The bar's window never changes size: resizing a see-through window makes macOS draw the old
  // frame at the new place for a moment, which shows as flicker (found in Call.md). The capsule
  // sits in the middle with room for its chooser above or below; where the window draws nothing,
  // clicks pass through (ui/bar/pointer.js says when the pointer is over the bar).
  const BAR_WINDOW = { width: 560, height: 880 };
  const CAPSULE = { width: 404, height: 54 }; // matches .rbar in ui/bar/bar.css
  const ready = (state = engine.getState()) => setupReady(state, prefs.all());
  let hadAccess = ready();
  let mainReady = false,
    pendingMainView = null,
    onboardingSession = null;
  const webPreferences = {
    preload,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  };
  // Showing a window activates the app, and macOS then switches to whichever desktop holds
  // the app's other windows. Automated runs must not do that to the person at the keyboard.
  const present = (window) =>
    background ? window.showInactive() : window.show();
  const reveal = (window) => {
    present(window);
    if (!background) window.focus();
  };
  // A window left on another desktop would pull the person over to it when shown. Putting
  // it on every desktop for the moment it appears brings it to them instead.
  const summon = (window) => {
    if (background) return present(window);
    const quietly = { skipTransformProcessType: true }; // no Dock flicker
    window.setVisibleOnAllWorkspaces(true, quietly);
    reveal(window);
    window.setVisibleOnAllWorkspaces(false, quietly);
  };

  function load(window, surface, options = {}) {
    // One page draws every window; the surface says which.
    window.loadFile(path.join(ui, 'app.html'), {
      ...options,
      query: { surface },
    });
    window.webContents.setWindowOpenHandler?.(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => {
      if (url.split('#')[0] !== window.webContents.getURL().split('#')[0])
        event.preventDefault();
    }); // A page that crashes is loaded again rather than left blank: the tray panel and the
    // floating control are how a recording is stopped. A few times only, never in a loop.
    let reloads = 0;
    window.webContents.on('render-process-gone', (_event, details) => {
      if (details?.reason === 'clean-exit' || window.isDestroyed()) return;
      if (reloads++ < 3) window.webContents.reload();
    });
  }

  // ---- panel: hangs from the tray icon, closes back into it -------------------------------
  function createPanel() {
    panel = new BrowserWindow({
      width: 340,
      height: 480,
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      fullscreenable: false,
      skipTaskbar: true,
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      alwaysOnTop: true,
      hasShadow: true,
      backgroundColor: theme.paper(), // solid: a translucent panel turned grey over the desktop
      webPreferences,
    });
    // A native panel floats over fullscreen apps without hiding the entire app's Dock icon.
    panel.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    load(panel, 'panel');
    panel.on('close', (event) => {
      if (!isQuitting()) {
        event.preventDefault();
        panel.hide();
      }
    });
    panel.on('blur', () => {
      if (!keepOpen && !panel.webContents.isDevToolsOpened()) panel.hide();
    });
    panel.on('show', () => seeCoach());
  }

  // Practice mode with tips in the panel: the panel on screen shows the live coach, so its
  // latest tip has been seen and the dot on the Coach button goes. Asked of main, not the
  // panel's page, because a hidden panel still reports itself visible.
  function seeCoach(state = engine.getState()) {
    if (
      alive(panel) &&
      panel.isVisible() &&
      state.coach?.fresh &&
      prefs.all().practiceTips === 'panel' &&
      ['recording', 'paused'].includes(state.phase)
    )
      engine.command('seenCoach');
  }
  // After the state has reached every window, so none is left with the older one.
  engine.onState((state) => {
    if (state.coach?.fresh) setImmediate(() => seeCoach());
  });

  function placePanel() {
    const t = tray.getBounds();
    const [w, h] = panel.getSize();
    const area = screen.getDisplayNearestPoint({ x: t.x, y: t.y }).workArea;
    const x = Math.round(
      Math.min(
        Math.max(t.x + t.width / 2 - w / 2, area.x + 8),
        area.x + area.width - w - 8,
      ),
    );
    const y = Math.round(
      Math.max(
        area.y,
        Math.min(
          process.platform === 'darwin'
            ? t.y + t.height + 6
            : area.y + area.height - h - 8,
          area.y + area.height - h,
        ),
      ),
    );
    panel.setPosition(x, y, false);
  }

  function showPanel() {
    const state = engine.getState();
    // Between recordings the panel takes the bar's place; while recording the bar stays.
    if (!recording(state)) hideBar();
    if (!controlsAvailable(state, prefs.all())) {
      hidePanel();
      openOnboarding();
      return;
    }
    if (!alive(panel)) {
      createPanel();
      panel.once('ready-to-show', showPanel);
      return;
    }
    placePanel();
    if (!state.sample) engine.command('refreshSources');
    reveal(panel);
  }

  function togglePanel() {
    if (alive(panel) && panel.isVisible()) panel.hide();
    else showPanel();
  }

  function hidePanel() {
    if (alive(panel)) panel.hide();
  }

  // The panel grows and shrinks with its content, within the display it hangs on.
  function resizePanel(height) {
    const t = tray.getBounds(),
      area = screen.getDisplayNearestPoint({ x: t.x, y: t.y }).workArea;
    panel.setSize(
      340,
      Math.max(160, Math.min(area.height - 16, 640, Math.round(height))),
      false,
    );
    if (panel.isVisible()) placePanel();
  }

  // ---- recorder bar: what opens when the person opens Record.md --------------------------
  // It floats at the foot of the display that will be recorded, with that display outlined,
  // and stays through the recording as its controls (ADR 0015).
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
  function createOutline() {
    outline = new BrowserWindow({
      ...glass,
      focusable: false,
      enableLargerThanScreen: true,
    });
    floatOver(outline);
    outline.setIgnoreMouseEvents(true); // something to see, not to press
    load(outline, 'outline');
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
  const onDisplay = (at, area) => ({
    x: Math.max(area.x + CAPSULE.width / 2, Math.min(at.x, area.x + area.width - CAPSULE.width / 2)),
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
  // The outline shows while the bar does, between recordings, when a display (not a window)
  // will be recorded.
  function syncOutline(state = engine.getState()) {
    const wanted =
      alive(bar) && bar.isVisible() && !state.sources.window && between(state);
    if (!wanted) {
      if (alive(outline) && outline.isVisible()) outline.hide();
      return;
    }
    // Only round the display that is known to be the one recorded, never a guess.
    const recorded = String(state.sources.screen || '').split(':')[1];
    const display = screen.getAllDisplays().find((d) => String(d.id) === recorded);
    if (!display) {
      if (alive(outline) && outline.isVisible()) outline.hide();
      return;
    }
    if (!alive(outline)) createOutline();
    const area = display.workArea;
    const now = outline.getBounds();
    if (['x', 'y', 'width', 'height'].some((k) => area[k] !== now[k]))
      outline.setBounds({ x: area.x, y: area.y, width: area.width, height: area.height });
    if (!outline.isVisible()) {
      outline.showInactive();
      bar.moveTop();
    }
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
    hidePanel();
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
    syncOutline(state);
    if (arriving) bar.webContents.send('bloom:view', 'bar-shown');
  }

  // At login: nothing to see unless setup needs the person.
  function settleAtLogin() {
    if (!controlsAvailable(engine.getState(), prefs.all())) openOnboarding();
  }

  function hideBar() {
    dragFrom = null;
    if (alive(outline) && outline.isVisible()) outline.hide();
    if (!barShowing()) return;
    bar.webContents.send('bloom:view', 'bar-hidden');
    bar.hide();
  }

  // Over the bar or its chooser the window takes the pointer; elsewhere clicks go through.
  // Applied every time it is said, never skipped as unchanged (see ui/bar/pointer.js).
  function barPointer(inside) {
    if (alive(bar)) bar.setIgnoreMouseEvents(!inside, { forward: true });
  }

  // The bar stays through a recording, as its controls, and goes once the recording stops. A
  // recording started another way (the shortcut, the panel) brings it up; the outline goes.
  // Settings ▸ "Show controls on screen while recording" off: no bar while recording.
  function syncBar(state = engine.getState()) {
    if (recording(state)) {
      if (!prefs.all().floatingControl) return hideBar();
      // Not for setup's own test recording: setup is on screen and keeps the person there.
      if (!barShowing()) {
        if (ready(state)) showBar();
        return;
      }
      // It gives the keyboard back to the app being recorded.
      if (bar.isFocusable()) {
        bar.setFocusable(false);
        bar.blur();
      }
      return syncOutline(state);
    }
    if (!barShowing()) return;
    if (!between(state)) return hideBar();
    if (!bar.isFocusable()) bar.setFocusable(true);
    syncOutline(state);
  }
  engine.onState(syncBar);

  // Settings changed whether the controls may be in the recording.
  function applyProtection() {
    if (alive(bar)) bar.setContentProtection(hiddenFromCapture());
  }

  // ---- main window: library and editor ----------------------------------------------------
  // A requested view waits here until the renderer says it can take it.
  function deliverPendingView() {
    if (!mainReady || !pendingMainView) return;
    mainWindow.webContents.send('bloom:view', pendingMainView);
    pendingMainView = null;
  }

  function openMain(view) {
    if (!ready()) {
      openOnboarding();
      return;
    }
    if (typeof view === 'string') pendingMainView = view;
    if (alive(mainWindow)) {
      summon(mainWindow);
      deliverPendingView();
      return;
    }
    const window = new BrowserWindow({
      width: 1180,
      height: 760,
      minWidth: 960,
      minHeight: 620,
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 16, y: 16 },
      ...theme.titleBar(),
      show: false,
      backgroundColor: theme.paper(),
      webPreferences,
    });
    mainWindow = window;
    mainReady = false;
    window.webContents.on('did-start-loading', () => {
      if (mainWindow === window) mainReady = false;
    });
    load(window, 'workspace', { hash: view || 'home' });
    window.once('ready-to-show', () => {
      if (alive(window) && ready()) summon(window);
    });
    // Native close is asynchronous; a new request must not target the window being closed.
    const release = () => {
      if (mainWindow === window) {
        mainWindow = null;
        mainReady = false;
      }
    };
    window.on('close', release);
    window.on('closed', release);
  }

  function mainRendererReady() {
    mainReady = true;
    deliverPendingView();
  }

  // ---- onboarding: first run, and replay from the Help menu -------------------------------
  function openOnboarding() {
    if (
      (engine.getState().sample || prefs.all().onboardingComplete) &&
      captureActive(engine.getState())
    ) {
      showPanel();
      return;
    }
    if (alive(onboarding)) {
      summon(onboarding);
      return;
    }
    onboardingSession = null;
    onboarding = new BrowserWindow({
      width: 440,
      height: 620,
      resizable: false,
      fullscreenable: false,
      titleBarStyle: 'hiddenInset',
      ...theme.titleBar(),
      show: false,
      backgroundColor: theme.paper(),
      webPreferences,
    });
    load(onboarding, 'onboarding');
    onboarding.once('ready-to-show', () => summon(onboarding));
    // Closing onboarding ends only the capture it started itself.
    onboarding.on('closed', () => {
      onboarding = null;
      const state = engine.getState();
      if (
        onboardingSession &&
        (state.operationId || state.sessionId) === onboardingSession
      ) {
        if (state.phase === 'starting') engine.command('cancel');
        else if (['recording', 'paused'].includes(state.phase))
          engine.command('stop');
      }
      onboardingSession = null;
    });
  }

  function closeOnboarding() {
    if (alive(onboarding)) onboarding.close();
  }

  // ---- all windows ------------------------------------------------------------------------
  const open = () => [panel, bar, outline, mainWindow, onboarding].filter(alive);

  // 'panel' | 'bar' | 'outline' | 'main' | 'onboarding', or null for anything that is not one of our live windows.
  function roleOf(window) {
    if (!alive(window)) return null;
    if (window === panel) return 'panel';
    if (window === bar) return 'bar';
    if (window === outline) return 'outline';
    if (window === mainWindow) return 'main';
    if (window === onboarding) return 'onboarding';
    return null;
  }

  // True when the user cannot currently see Record.md, so a notification is worth sending.
  // The recorder bar does not count: it shows no questions or results.
  const outOfSight = () =>
    !(alive(panel) && panel.isVisible()) &&
    !(alive(mainWindow) && mainWindow.isFocused()) &&
    !(alive(onboarding) && onboarding.isFocused());

  return {
    syncAccess(state) {
      const allowed = ready(state);
      if (hadAccess && !allowed) {
        pendingMainView = null;
        if (alive(mainWindow)) mainWindow.close();
        hidePanel();
        hideBar();
        openOnboarding();
      }
      hadAccess = allowed;
    },
    createPanel,
    showPanel,
    showBar,
    hideBar,
    applyProtection,
    syncBar,
    // Where the bar is, for what floats beside it (Practice mode's tips); null when hidden.
    barBounds: () => {
      if (!barShowing()) return null;
      const c = capsuleCentre();
      return {
        x: Math.round(c.x - CAPSULE.width / 2),
        y: Math.round(c.y - CAPSULE.height / 2),
        ...CAPSULE,
      };
    },
    barPointer,
    dragBar,
    settleAtLogin,
    barShowing,
    togglePanel,
    hidePanel,
    resizePanel,
    openMain,
    mainRendererReady,
    openOnboarding,
    closeOnboarding,
    ownOnboardingSession(sessionId) {
      onboardingSession = sessionId;
    },
    roleOf,
    // Whether any of Record.md's own windows is showing: the update waits while one is.
    anyVisible: () => open().some((window) => window.isVisible()),
    // Another window of the app, with the same isolation and navigation rules.
    surface(name, options, loadOptions = {}) {
      const window = new BrowserWindow({ ...options, webPreferences });
      load(window, name, loadOptions);
      return window;
    },
    outOfSight,
    send(channel, payload) {
      for (const w of open()) w.webContents.send(channel, payload);
    },
    repaint() {
      // The bar and the outline are see-through and draw their own surfaces.
      for (const w of open())
        if (w !== bar && w !== outline) w.setBackgroundColor(theme.paper());
    },
  };
}

module.exports = { createWindows };
