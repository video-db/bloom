// The windows: the tray panel, the main workspace and onboarding; the recorder bar's is in
// bar-window.js.
// Owns their creation, placement and visibility, and knows which of them a renderer message came from.
const path = require('node:path');
const { whenReady } = require('./when-ready');
const { setupReady, captureActive, controlsAvailable } = require('./access');
const { createBarWindow } = require('./bar-window');
const { windowSystem } = require('./window-system');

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
  system = windowSystem({ platform: process.platform, env: process.env }), // window-system.js
  // A test run that takes the system's own screenshots of the main window and the panel
  // (flags.js: capture-visible). A packaged app never sets it.
  captureVisible = false,
  electron = require('electron'), // given by tests, which run without Electron
}) {
  const { BrowserWindow, screen } = electron;
  let panel, mainWindow, onboarding;
  // The pages counting in to a recording (the floating bar, the docked controls), so the record
  // shortcut stops the count instead of starting at once.
  const counting = new Set();
  const ready = (state = engine.getState()) => setupReady(state, prefs.all());
  let hadAccess = ready();
  let setupOwed = false; // access was lost during a recording: setup opens once it is over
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
  // While a recording is counting in or being made, the main window and the tray panel are
  // kept out of recordings, screenshots and screen sharing: the bar's controls and speaker
  // notes sit in the main window's title bar while it is open. Between recordings they are
  // left in, so screenshots and screen shares show them. Settings › Show the controls in
  // recordings lets them in throughout. macOS and Windows only (window-system.js): Linux
  // cannot keep a window out, so nothing is asked of it there.
  // `stopped`: a Stop or Resume the recorder did not confirm, so capture may still be running.
  const CAPTURING = ['starting', 'recording', 'paused', 'stopping', 'stopped'];
  const capturing = (state) =>
    CAPTURING.includes(state.phase) || [...counting].some(alive);
  const applied = new WeakMap(); // what each window was last told, so it is told only changes
  function protect(window, state = engine.getState()) {
    if (!system.protectedFromCapture || !alive(window)) return;
    const on = !captureVisible && !prefs.all().controlsInRecording && capturing(state);
    if (applied.get(window) === on) return;
    applied.set(window, on);
    window.setContentProtection(on);
  }
  const protectAll = (state) => {
    protect(panel, state);
    protect(mainWindow, state);
  };
  engine.onState((state) => protectAll(state));
  // A window left on another desktop would pull the person over to it when shown. Putting
  // it on every desktop for the moment it appears brings it to them instead.
  const summon = (window) => {
    if (background) return present(window);
    const quietly = { skipTransformProcessType: true }; // no Dock flicker
    window.setVisibleOnAllWorkspaces(true, quietly);
    reveal(window);
    window.setVisibleOnAllWorkspaces(false, quietly);
  };
  // A window that appears for a change the person did not make (a recording stopped on waking,
  // a sign-in or permission lost) comes on screen without taking the keyboard from what they are
  // doing, in another app. One already showing is left where it is. While they are in Record.md
  // (Sign Out in Settings) it comes forward as usual.
  const showQuietly = (window) => {
    if (BrowserWindow.getFocusedWindow()) return summon(window);
    if (!window.isVisible()) window.showInactive();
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
    // recorder bar are how a recording is stopped. A few times only, never in a loop.
    let reloads = 0;
    window.webContents.on('render-process-gone', (_event, details) => {
      counting.delete(window); // its count went with it
      protectAll();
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
    protect(panel);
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

  // AI Assist mode with tips in the panel: the panel on screen shows the live coach, so its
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

  // Opened from the keyboard (its shortcut): once shown, the panel puts the keyboard on its
  // first control (app.js), as nothing in it has the keyboard yet.
  let keyboardOpen = false;
  function showPanel() {
    const state = engine.getState();
    // Between recordings the panel takes the bar's place; while recording the bar stays.
    barWindow.hideBar();
    if (!controlsAvailable(state, prefs.all())) {
      keyboardOpen = false;
      hidePanel();
      openOnboarding();
      return;
    }
    if (!alive(panel)) {
      createPanel();
      whenReady(panel, showPanel);
      return;
    }
    placePanel();
    if (!state.sample) engine.command('refreshSources');
    reveal(panel);
    if (keyboardOpen) panel.webContents.send('bloom:view', 'first-control');
    keyboardOpen = false;
  }

  // keyboard: opened by its shortcut, not a click on the tray icon.
  function togglePanel({ keyboard = false } = {}) {
    if (alive(panel) && panel.isVisible()) return panel.hide();
    keyboardOpen = keyboard;
    showPanel();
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

  // ---- recorder bar: its own module; it needs the panel and setup to make way for ----------
  const barWindow = createBarWindow({
    engine,
    prefs,
    webPreferences,
    load,
    isQuitting,
    showPanel,
    hidePanel,
    openOnboarding,
    focusMain: () => alive(mainWindow) && summon(mainWindow),
    background,
    system,
    electron,
    // The docked controls fade in as the floating bar arrives.
    handoff: () => alive(mainWindow) && mainWindow.webContents.send('bloom:bar', { type: 'handoff' }),
  });

  // ---- the main window as the bar's host --------------------------------------------------
  // While it is open its title bar holds the bar's controls. This side only reports facts
  // about the window; where the bar goes is bar-window.js's to decide. A window opening or
  // closing fires several events in a row, so the facts are read once it has settled, never
  // per event.
  let dockIn = null; // where the page draws the docked controls, in the window
  let hostSlot = null; // the same on screen, kept after the window has gone
  let hostTimer = 0;
  function reportHost() {
    // A window that has begun to close is no longer mainWindow (release, below).
    const open = alive(mainWindow) && mainWindow.isVisible() && !mainWindow.isMinimized();
    if (open && dockIn) {
      const content = mainWindow.getContentBounds();
      hostSlot = { ...dockIn, x: content.x + dockIn.x, y: content.y + dockIn.y };
    }
    barWindow.setHost({
      open,
      focused: open && mainWindow.isFocused(),
      slot: hostSlot,
    });
  }
  const hostChanged = () => {
    clearTimeout(hostTimer);
    hostTimer = setTimeout(reportHost, 60);
  };
  function setDockSlot(at) {
    const ok = ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(at?.[k]));
    if (!ok) return;
    dockIn = { x: at.x, y: at.y, width: at.width, height: at.height };
    hostChanged();
  }
  const docked = () => barWindow.place() === 'docked';
  // Something for the bar's page: the floating bar, or the docked controls when docked.
  function tellBar(message) {
    if (barWindow.tellBar(message)) return;
    if (docked() && alive(mainWindow)) mainWindow.webContents.send('bloom:bar', message);
  }

  // At login: nothing to see unless setup needs the person.
  function settleAtLogin() {
    if (!controlsAvailable(engine.getState(), prefs.all())) openOnboarding();
  }


  // ---- main window: library and editor ----------------------------------------------------
  // A requested view waits here until the renderer says it can take it.
  function deliverPendingView() {
    if (!mainReady || !pendingMainView) return;
    mainWindow.webContents.send('bloom:view', pendingMainView);
    pendingMainView = null;
  }

  function openMain(view, { quietly = false } = {}) {
    if (!ready()) {
      openOnboarding({ quietly });
      return;
    }
    if (typeof view === 'string') pendingMainView = view;
    const show = quietly ? showQuietly : summon;
    if (alive(mainWindow)) {
      show(mainWindow);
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
    protect(window);
    window.webContents.on('did-start-loading', () => {
      if (mainWindow === window) mainReady = false;
    });
    load(window, 'workspace', { hash: view || 'home' });
    whenReady(window, () => {
      if (alive(window) && ready()) show(window);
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
    // The bar's host: each change is reported once the window has settled (reportHost).
    const changes = ['show', 'focus', 'blur', 'minimize', 'restore', 'hide', 'move', 'resize', 'close'];
    for (const change of changes) window.on(change, hostChanged);
  }

  function mainRendererReady() {
    mainReady = true;
    deliverPendingView();
  }

  // ---- onboarding: first run, and replay from the Help menu -------------------------------
  function openOnboarding({ quietly = false } = {}) {
    if (
      (engine.getState().sample || prefs.all().onboardingComplete) &&
      captureActive(engine.getState())
    ) {
      showPanel();
      return;
    }
    const show = quietly ? showQuietly : summon;
    if (alive(onboarding)) {
      show(onboarding);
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
    whenReady(onboarding, () => show(onboarding));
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
  const open = () => [panel, barWindow.window(), mainWindow, onboarding].filter(alive);

  // 'panel' | 'bar' | 'main' | 'onboarding', or null for anything that is not one of our live windows.
  function roleOf(window) {
    if (!alive(window)) return null;
    if (window === panel) return 'panel';
    if (window === barWindow.window()) return 'bar';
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
    // Access lost (signed out elsewhere, a permission taken back): setup comes on screen without
    // taking the keyboard. During a recording the bar stays to stop it, and setup waits until
    // the recording is over.
    syncAccess(state) {
      const allowed = ready(state);
      if (hadAccess && !allowed) {
        pendingMainView = null;
        if (alive(mainWindow)) mainWindow.close();
        hidePanel();
        barWindow.settle();
        setupOwed = true;
      }
      if (allowed) setupOwed = false;
      else if (setupOwed && !captureActive(state)) {
        setupOwed = false;
        openOnboarding({ quietly: true });
      }
      hadAccess = allowed;
    },
    createPanel,
    showPanel,
    showBar: barWindow.showBar,
    hideBar: barWindow.hideBar,
    closeBar: barWindow.closeBar,
    // Settings changed whether the controls may be in recordings.
    applyProtection() {
      barWindow.applyProtection();
      protectAll();
    },
    syncBar: barWindow.settle,
    barDisplaysChanged: barWindow.displaysChanged,
    barBounds: barWindow.barBounds,
    barPointer: barWindow.barPointer,
    barReach: barWindow.setReach,
    setCounting(window, on) {
      if (on && alive(window)) counting.add(window);
      else counting.delete(window);
      protectAll(); // a count-in already keeps the windows out, before the recording starts
    },
    // The record shortcut during a count: the count stops. False when nothing is counting.
    cancelCount() {
      const pages = [...counting].filter(alive);
      for (const window of pages) window.webContents.send('bloom:bar', { type: 'cancel-count' });
      return pages.length > 0;
    },
    onBarMoved: barWindow.onMoved,
    dragBar: barWindow.dragBar,
    keyboard: barWindow.keyboard,
    tellBar,
    setDockSlot,
    isDocked: docked,
    dockSlot: () => hostSlot,
    setReducedMotion: barWindow.setReducedMotion,
    // Add a note: written on the floating bar, or on the docked controls in the main window.
    noteOnBar() {
      if (barWindow.noteOnBar()) return true;
      const state = engine.getState();
      if (!docked() || !alive(mainWindow) || !['recording', 'paused'].includes(state.phase))
        return false;
      mainWindow.webContents.send('bloom:bar', { type: 'note', at: state.elapsed || 0 });
      return true;
    },
    barShowing: barWindow.barShowing,
    settleAtLogin,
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
    // The recording's time, to the windows that show it: the tray panel, the recorder bar and
    // the main window's docked controls. Setup shows no clock.
    sendClock(elapsed) {
      for (const w of [panel, barWindow.window(), mainWindow].filter(alive))
        w.webContents.send('bloom:elapsed', elapsed);
    },
    repaint() {
      // The bar is see-through and draws its own surface.
      for (const w of open())
        if (w !== barWindow.window()) w.setBackgroundColor(theme.paper());
    },
  };
}

module.exports = { createWindows };
