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
  let barSize = { width: 760, height: 120 };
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
    hideBar();
    const state = engine.getState();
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
  // It floats at the foot of the display that will be recorded, with that display outlined.
  // It is hidden from capture where macOS allows, and goes as a recording starts.
  const floatOver = (window) => {
    window.setAlwaysOnTop(true, 'floating');
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    window.setContentProtection(true);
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
    bar = new BrowserWindow({ ...glass, ...barSize, movable: true });
    floatOver(bar);
    load(bar, 'recorder');
    // Dragged by its grip: it opens where it was left, kept by its foot-centre so it stays
    // put as its chooser opens above it. Moves made here while placing it are not drags.
    bar.on('moved', () => {
      if (placing || !alive(bar)) return;
      const b = bar.getBounds();
      prefs.set('barAt', { x: Math.round(b.x + b.width / 2), y: b.y + b.height });
    });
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
  let placing = false;
  function placeBar() {
    const display = barDisplay();
    if (!display || !alive(bar)) return;
    const area = display.workArea;
    const width = Math.min(barSize.width, area.width);
    const height = Math.min(barSize.height, area.height);
    // Where the person left it, if that is on this display; else the foot of the screen.
    const at = prefs.all().barAt;
    const left =
      at &&
      at.x >= area.x &&
      at.x <= area.x + area.width &&
      at.y > area.y &&
      at.y <= area.y + area.height;
    const centre = left ? at.x : area.x + area.width / 2;
    const foot = left ? at.y : area.y + area.height - 8;
    const within = (value, from, length, size) =>
      Math.max(from, Math.min(value, from + length - size));
    const bounds = {
      x: whole(within(centre - width / 2, area.x, area.width, width)),
      y: whole(within(foot - height, area.y, area.height, height)),
      width: whole(width),
      height: whole(height),
    };
    const now = bar.getBounds();
    if (Object.keys(bounds).every((k) => bounds[k] === now[k])) return;
    placing = true;
    bar.setBounds(bounds);
    setImmediate(() => {
      placing = false;
    });
  }
  // The outline shows while the bar does and a display, not a window, will be recorded.
  function syncOutline(state = engine.getState()) {
    const wanted = alive(bar) && bar.isVisible() && !state.sources.window;
    if (!wanted) {
      if (alive(outline) && outline.isVisible()) outline.hide();
      return;
    }
    const display = barDisplay(state);
    if (!display) return;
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
  // Between recordings only: once one is under way, its controls are in the panel.
  const between = (state) =>
    !['starting', 'recording', 'paused', 'stopping', 'stopped'].includes(
      state.phase,
    );

  function showBar() {
    const state = engine.getState();
    if (!controlsAvailable(state, prefs.all())) {
      hideBar();
      hidePanel();
      openOnboarding();
      return;
    }
    if (!between(state)) {
      showPanel();
      return;
    }
    if (!alive(bar)) {
      createBar();
      bar.once('ready-to-show', showBar);
      return;
    }
    hidePanel();
    if (!state.sample) engine.command('refreshSources');
    placeBar();
    const arriving = !bar.isVisible();
    reveal(bar);
    syncOutline(state);
    if (arriving) bar.webContents.send('bloom:view', 'bar-shown');
  }

  // At login: nothing to see unless setup needs the person.
  function settleAtLogin() {
    if (!controlsAvailable(engine.getState(), prefs.all())) openOnboarding();
  }

  function hideBar() {
    if (alive(outline) && outline.isVisible()) outline.hide();
    if (!barShowing()) return;
    bar.webContents.send('bloom:view', 'bar-hidden');
    bar.hide();
  }

  // The bar's page says how big it is; the window follows, its foot staying put.
  function resizeBar(width, height) {
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    const next = {
      width: Math.max(320, Math.min(1400, Math.round(width))),
      height: Math.max(60, Math.min(900, Math.round(height))),
    };
    // Setting a window to where it already is still redraws it on macOS: a flicker.
    if (next.width === barSize.width && next.height === barSize.height) return;
    barSize = next;
    if (barShowing()) placeBar();
    else if (alive(bar)) bar.setSize(barSize.width, barSize.height);
  }

  // A recording that starts by any route takes the bar away; a new source choice moves the
  // bar and the outline to the display that will be recorded.
  let lastScreen = null;
  let leftForStart = false; // the bar went because a recording was starting
  engine.onState((state) => {
    if (leftForStart && between(state)) {
      // The start was refused: the bar comes back, saying why.
      leftForStart = false;
      if (state.problem) showBar();
      return;
    }
    if (leftForStart && state.phase !== 'starting') leftForStart = false;
    if (!barShowing()) return;
    if (!between(state)) {
      leftForStart = state.phase === 'starting';
      return hideBar();
    }
    const screenKey = `${state.sources.screen}|${state.sources.window || ''}`;
    if (screenKey !== lastScreen) {
      lastScreen = screenKey;
      placeBar();
    }
    syncOutline(state);
  });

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
  const outOfSight = () =>
    !(alive(panel) && panel.isVisible()) &&
    !barShowing() &&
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
    settleAtLogin,
    resizeBar,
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
