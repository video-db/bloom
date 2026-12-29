// Entry point of Record.md: lifecycle and wiring only. Capture is supplied by src/engine.
const {
  app,
  screen,
  session,
  net,
  powerMonitor,
  BrowserWindow,
  desktopCapturer,
  dialog,
  systemPreferences,
  powerSaveBlocker,
  shell,
  clipboard,
} = require('electron');
const { createEngine } = require('../engine');
const flags = require('./flags');
const { createPrefs } = require('./prefs');
const { afterUpdate } = require('./after-update');
const { createUpdater } = require('./updater');
const { createKeepAwake } = require('./keep-awake');
const path = require('node:path');
const { createTheme } = require('./theme');
const { createTray } = require('./tray');
const { createWindows } = require('./windows');
const { createFloating } = require('./floating');
const { createNotifications } = require('./notifications');
const { createAppState } = require('./state');
const { createShortcuts } = require('./shortcuts');
const { installMenu } = require('./menu');
const { registerIpc } = require('./ipc');
const { createQuitGuard } = require('./quit-guard');
const { createLifecycle, watchSleep } = require('./lifecycle');
const { createScreenPreview } = require('./screen-preview');
const { createSourcePreviews } = require('./source-previews');
const { openFirstWindow } = require('./first-window');
const { windowSystem, tipsWouldBeRecorded } = require('./window-system');
const { createAfterStop } = require('./after-stop');
const { copyRecordingLink } = require('./share');

// A Linux machine with no GPU render node (a cloud VM, some remote desktops) cannot start
// Chromium's GPU process, and Record.md's windows then never draw: draw in software instead.
if (
  process.platform === 'linux' &&
  !(() => {
    try {
      return require('node:fs')
        .readdirSync('/dev/dri')
        .some((name) => name.startsWith('renderD'));
    } catch {
      return false;
    }
  })()
)
  app.disableHardwareAcceleration();
if (process.platform === 'linux') {
  const features = app.commandLine.getSwitchValue('enable-features');
  app.commandLine.appendSwitch('enable-features', [features, 'GlobalShortcutsPortal'].filter(Boolean).join(','));
}
// What the floating windows may do here: let clicks through, be kept out of recordings, be
// placed, which Linux limits. Read once: Chromium's choice of Wayland or X11 is made at launch.
const floatingSystem = windowSystem({
  platform: process.platform,
  env: process.env,
  ozone:
    process.platform === 'linux'
      ? app.commandLine.getSwitchValue('ozone-platform') ||
        app.commandLine.getSwitchValue('ozone-platform-hint')
      : '',
});
// AI Assist's tips are held back where their card would be in the recording.
const tipsHidden = (state) => tipsWouldBeRecorded(state, floatingSystem);
flags.separateUserData();
// Windows shows Record.md's notifications only under the app ID its Start Menu shortcut carries.
if (process.platform === 'win32') app.setAppUserModelId('com.videodb.record-md');
// Automated runs stay out of the Dock and never become the active app, so opening their
// windows cannot pull the person to another desktop.
if (flags.automated()) app.setActivationPolicy?.('accessory');
const primaryInstance =
  !app.requestSingleInstanceLock || app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
// Record.md's log: one file a day under the data folder, with everything main prints copied in.
const LOG_DIR = path.join(app.getPath('userData'), 'logs');
const log = primaryInstance
  ? require('./log-files').createLogger(path.join(LOG_DIR, 'record.md.log'), {
      fields: {
        // Record.md's own version: an unpackaged run would report Electron's.
        v: require('../../package.json').version,
        run: require('./log-files').newRunId(),
      },
    })
  : () => {};
if (primaryInstance) {
  require('./console-log').hookConsole(log);
  log('info', 'record.md started', {
    platform: process.platform,
    arch: process.arch,
    packaged: !!app.isPackaged,
  });
}
const theme = createTheme({ forced: flags.forcedTheme() });

// Everything else needs a ready app, so it is built in start() and kept here for quit and the test hook.
let engine,
  prefs,
  tray,
  windows,
  floating,
  notifications,
  shortcuts,
  quitGuard,
  fixture,
  updater,
  usage;
// The window a command came from while it is passed on (registerIpc), for usage data's
// "where a recording was started"; null for the shortcut and everything main does itself.
let commandOrigin = null;
// How Record.md ends: a quit the person asks for, or an exit the system asks for (lifecycle.js).
const lifecycle = createLifecycle({
  app,
  dialog,
  getEngine: () => engine,
  getUpdater: () => updater,
  getQuitGuard: () => quitGuard,
  dispose() {
    // The library first: what follows may throw, and the exit goes on regardless.
    engine?.flush?.();
    shortcuts?.unregister();
    tray?.dispose();
    floating?.dispose();
    notifications?.dispose();
    engine?.dispose();
    usage?.saveAtExit();
  },
  // The last usage events, sent as Record.md quits (at most 2 s); never on the system's exit.
  flushUsage: () => usage?.flushAtQuit(),
  log,
});
const quitting = () => lifecycle.isQuitting();
// Windows ending the session (sign out, restart, shut down) asks every window first, then ends.
if (primaryInstance && process.platform === 'win32')
  app.on('browser-window-created', (_event, window) => {
    window.on('query-session-end', (event) => lifecycle.sessionQuery(event));
    window.on('session-end', () => lifecycle.sessionEnd());
  });

function start() {
  // A signal (what a Linux logout, a shutdown or `kill` sends; Ctrl+C in a terminal, or SIGHUP
  // as the terminal closes) saves what it can and exits, without a question. Electron turns a
  // signal into an ordinary quit with handlers of its own, installed as the app gets ready;
  // registered here, after them, Node's handler is the one the system calls. Before this, a
  // signal finds no engine and simply quits.
  if (process.platform !== 'win32')
    for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP'])
      process.on(name, () => lifecycle.signal(name));
  prefs = createPrefs(flags.prefsFile());
  // Preferences as this run found them, before anything below notes this version.
  const launchPrefs = prefs.all();
  // Usage data: only a packaged release build with its analytics settings sends it, and only
  // while Share usage data is on (usage-data.js).
  usage = require('./usage-data').usageDataForApp({
    app,
    net,
    prefs,
    automated: flags.automated(),
    testBuild: flags.testBuild(),
    log,
    getEngine: () => engine,
    closing: () => lifecycle.closing(),
  });
  // Windows: the login item carries the argument that tells a login launch from the person's
  // own (openedAtLogin), so it is written again for copies set up before that argument existed.
  // Only then: writing it also turns back on an entry the person switched off in Task Manager.
  if (app.isPackaged && process.platform === 'win32' && prefs.all().onboardingComplete) {
    const args = ['--opened-at-login'];
    const want = prefs.all().openAtLogin;
    if (!want || !app.getLoginItemSettings({ args }).openAtLogin)
      app.setLoginItemSettings({ openAtLogin: want, args });
  }
  // After an update Screen Recording may need turning on again; setup will say so.
  const updated = afterUpdate({
    log,
    version: app.getVersion?.() || '',
    prefs,
    packaged: !!app.isPackaged,
    screenStatus: () => systemPreferences?.getMediaAccessStatus?.('screen'),
  });
  // Walkthroughs drive the real engine against a fake service and recorder; never when packaged.
  if (flags.flag('fixture') && !app.isPackaged)
    fixture = require('../tests/helpers/fixture').createFixture({
      browserSignIn: flags.flag('fixture-browser'),
      practiceOptions: { goals: prefs.goals },
      tipsHidden,
    });
  engine =
    fixture?.engine ||
    createEngine({
      mode: 'videodb',
      goals: prefs.goals,
      dataDir: app.getPath('userData'),
      permissionStatus: (kind) =>
        systemPreferences.getMediaAccessStatus?.(kind) === 'granted',
      // False while macOS is still asking the person, so setup does not call that "off".
      permissionDecided: (kind) =>
        systemPreferences.getMediaAccessStatus?.(kind) !== 'not-determined',
      // The microphone question is asked by Record.md itself: the answer is the result, and
      // this process then reads the permission correctly. Asked by the recorder, a separate
      // process, the answer reached macOS but this process went on reading "not asked".
      askMicrophone: process.platform === 'darwin'
        ? () => systemPreferences.askForMediaAccess('microphone')
        : null,
      // Sign in with VideoDB opens the console's page in the person's browser.
      openExternal: (url) =>
        /^https:\/\//.test(url)
          ? shell.openExternal(url)
          : Promise.reject(new Error('not a web page')),
      scope: flags.flag('v1') ? 'v1' : 'full',
      tipsHidden,
      // Someone who has been through onboarding already has an account.
      signedIn: flags.flag('skip-onboarding') || prefs.all().onboardingComplete,
    });
  engine.onState(usage.observe);
  usage.observe(engine.getState());
  usage.launch(launchPrefs);
  // Test runs and the sample engine must never look at the real screen or microphone.
  const real = !fixture && !engine.getState().sample;
  const screenPreview = createScreenPreview({
    capturer: desktopCapturer,
    allowed: () =>
      real && systemPreferences.getMediaAccessStatus?.('screen') === 'granted',
  });
  quitGuard = createQuitGuard({
    engine,
    ask: (options) => dialog.showMessageBoxSync(options),
  });
  tray = createTray({ assets: flags.ASSETS });
  windows = createWindows({
    ui: flags.UI,
    preload: flags.PRELOAD,
    keepOpen: flags.flag('keep-open'),
    background: flags.automated(),
    theme,
    engine,
    prefs,
    tray,
    isQuitting: quitting,
    system: floatingSystem,
    captureVisible: flags.flag('capture-visible'),
  });
  floating = createFloating({
    screen,
    surface: windows.surface,
    prefs,
    anchor: () => windows.barBounds(),
    system: floatingSystem,
    isQuitting: quitting,
    still: !real,
    // macOS asks the first time; after a refusal only System Settings can change it.
    allowCamera: async () =>
      !real ||
      process.platform !== 'darwin' ||
      systemPreferences.askForMediaAccess('camera'),
    // The corner card after Stop (card-window.js).
    card: {
      getState: () => engine.getState(),
      // The recorded screen as it was at Stop: never in a test run.
      still: async (displayId) => {
        if (!real || systemPreferences.getMediaAccessStatus?.('screen') !== 'granted')
          return null;
        const sources = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 640, height: 360 },
        });
        const found = sources.find((s) => String(s.display_id) === String(displayId));
        return found && !found.thumbnail.isEmpty() ? found.thumbnail.toDataURL() : null;
      },
      copyLink: (id) =>
        copyRecordingLink({ engine, clipboard }, id).then((copied) => {
          if (copied) usage.share('copy_link');
          return copied;
        }),
      openRecording: (id, mode) => {
        if (mode !== 'make') usage.share('open');
        return windows.openMain(`recording/${id}${mode === 'make' ? '/make' : ''}`);
      },
      confirmDelete: (record) =>
        dialog
          .showMessageBox({
            type: 'warning',
            message: 'Delete recording?',
            detail: `Delete “${record.title}” from VideoDB? This cannot be undone.`,
            buttons: ['Cancel', 'Delete'],
            defaultId: 0,
            cancelId: 0,
          })
          .then(({ response }) => response === 1),
      deleteRecording: (id) => engine.command('deleteRecording', { id }),
    },
    cornerChanged: () => appState.broadcast(engine.getState()),
    cameraRefused() {
      engine.command('setCamera', { value: false });
      engine.notice?.(
        'Record.md cannot use the camera. Allow it in System Settings, under Privacy & Security, Camera.',
      );
    },
  });
  // AI Assist's tip card goes with the bar, wherever it is dragged or whatever it opens.
  windows.onBarMoved(() => floating.follow());
  notifications = createNotifications({
    engine,
    prefs,
    windows,
    cardShows: (id) => !!floating.card?.showingFor(id),
  });
  shortcuts = createShortcuts({ engine, windows, notifications, prefs });
  const syncMenu = installMenu({
    engine,
    windows,
    prefs,
    exportDiagnostics: () =>
      require('./export-diagnostics')
        .exportDiagnostics({
          dialog,
          shell,
          window: BrowserWindow.getFocusedWindow() || undefined,
          logDir: LOG_DIR,
          state: engine.getState(),
          prefs: prefs.all(),
          version: require('../../package.json').version,
          log,
        })
        .catch((error) => {
          log('error', 'diagnostics export failed', { error: String(error?.message || error) });
          dialog.showErrorBox(
            'Record.md couldn’t export diagnostics',
            'Choose another folder and try again.',
          );
        }),
  });
  const appState = createAppState({
    syncMenu,
    engine,
    prefs,
    theme,
    tray,
    notifications,
    windows,
    floating,
    // Electron's login item works on the Mac and Windows only; on Linux the switch would do nothing.
    loginSupported: !!app.isPackaged && process.platform !== 'linux',
    updated,
    version: app.getVersion?.() || '',
    livePreviews: real,
    usageData: usage.available(),
  });

  // Once Record.md is on its way out, nothing new starts: a recording begun in the moment
  // before it closes would be lost without a word.
  const command = engine.command.bind(engine);
  engine.command = (name, args) => {
    if (['start', 'recordAnotherTake', 'recordTake'].includes(name) && lifecycle.closing())
      return false;
    // Before the engine runs it: a start can change state before the call returns.
    usage.command(name, args, commandOrigin);
    return command(name, args);
  };

  // Each of Record.md's windows may ask for only what it needs. Electron otherwise grants
  // every permission to every page: the camera to the camera picture, the microphone to
  // setup's voice check, full screen to the player, and copying where there is a Copy.
  const MAY = {
    media: ['camera', 'onboarding', 'bar'], // the bar shows the microphone's level
    fullscreen: ['main'],
    'clipboard-sanitized-write': ['main', 'panel', 'onboarding'],
  };
  // kinds: what a media request is for ('audio', 'video'), when the system says.
  // opening: the page is asking to use the device, not only to know it is there.
  const may = (contents, permission, kinds = [], opening = false) => {
    const window = contents && BrowserWindow.fromWebContents(contents);
    const role = window && (windows.roleOf(window) || floating.roleOf(window));
    if (!role || !(MAY[permission] || []).includes(role)) return false;
    // The bar listens to the microphone, and lists the cameras by name; it never opens one.
    return !(opening && role === 'bar' && permission === 'media' && kinds.includes('video'));
  };
  session.defaultSession.setPermissionRequestHandler(
    (contents, permission, answer, details) =>
      answer(may(contents, permission, details?.mediaTypes, true)),
  );
  session.defaultSession.setPermissionCheckHandler(
    (contents, permission, _origin, details) =>
      may(contents, permission, [details?.mediaType]),
  );
  // Displays come and go: the bar and the camera must not be left on one that is no longer
  // there. The bar first: the tip card is placed beside it.
  for (const change of [
    'display-added',
    'display-removed',
    'display-metrics-changed',
  ])
    screen.on(change, () => {
      if (change !== 'display-metrics-changed') {
        const removed = change === 'display-removed';
        if (removed && !engine.getState().sources.window) windows.cancelCount?.();
        engine.displaysChanged?.(removed);
      }
      windows.barDisplaysChanged();
      floating.displaysChanged(engine.getState());
    });

  appState.applyPrefs(); // before any window exists, so the first one opens in the right theme
  tray.onClick(() => windows.togglePanel());
  theme.onChange(windows.repaint);
  windows.createPanel();
  engine.onState(appState.broadcast);
  // After Stop: Settings › When a recording finishes.
  const afterStop = createAfterStop({
    prefs,
    openRecording: (id, options) => windows.openMain(`recording/${id}`, options),
    copyLink: (id) =>
      copyRecordingLink({ engine, clipboard }, id).then((copied) => {
        if (copied) usage.share('auto_copy');
        return copied;
      }),
    card: floating.card,
    closing: () => lifecycle.closing(),
  });
  engine.onState((state) => afterStop.observe(state));
  const keepAwake = createKeepAwake({ blocker: powerSaveBlocker });
  engine.onState((state) => keepAwake.observe(state));
  powerMonitor.on('resume', () => {
    if (!lifecycle.closing()) engine.recheckLiveWaits?.();
  });
  // A long sleep during a recording stops and saves it on waking (lifecycle.js).
  watchSleep({
    powerMonitor,
    getEngine: () => engine,
    log,
    stoppingUnasked: (sessionId) => afterStop.stoppingUnasked(sessionId),
    onLongSleep: () => usage.sleptLong(),
  });
  // macOS and Linux: the system is shutting down. Saved and ended as for a signal.
  if (process.platform !== 'win32') powerMonitor.on('shutdown', (event) => lifecycle.systemShutdown(event));
  appState.broadcast(engine.getState());
  const ipc = registerIpc({
    engine,
    prefs,
    theme,
    tray,
    windows,
    appState,
    floating,
    screenPreview,
    sourcePreviews: createSourcePreviews({
      capturer: desktopCapturer,
      screen,
      allowed: () =>
        real && systemPreferences.getMediaAccessStatus?.('screen') === 'granted',
    }),
    restart: () => lifecycle.restartForPermission(),
    // Settings' Check for updates and Restart to update; nothing in a build that does not update.
    updates: {
      check: () => updater?.checkNow(),
      install: () => updater?.installNow(),
    },
    usage,
    fromWindow(role, send) {
      commandOrigin = role;
      try {
        return send();
      } finally {
        commandOrigin = null;
      }
    },
  });
  // A window or helper process that went away, by Electron's reason only.
  app.on('render-process-gone', (_event, _contents, details) => usage.processGone(details?.reason));
  app.on('child-process-gone', (_event, details) => usage.processGone(details?.reason));
  shortcuts.register();
  // A newer Record.md is downloaded in the background and goes in only when Record.md is not in
  // use, or when the person next quits. Never from source or in automated runs.
  if (
    app.isPackaged &&
    ['darwin', 'linux', 'win32'].includes(process.platform) &&
    !flags.automated()
  ) {
    updater = createUpdater({
      version: app.getVersion(),
      // The Mac's Record.md.app, or on Linux and Windows the folder Record.md is installed in
      // (/opt/Record.md, %LOCALAPPDATA%\Programs\Record.md).
      appPath:
        process.platform !== 'darwin'
          ? path.dirname(app.getPath('exe'))
          : path.resolve(app.getPath('exe'), '..', '..', '..'),
      execPath: app.getPath('exe'),
      feedUrl: flags.updateFeed(),
      updatesDir: path.join(app.getPath('userData'), 'updates'),
      getState: () => engine.getState(),
      windowsOpen: () => windows.anyVisible() || floating.camera.showing(),
      systemIdleSeconds: () => powerMonitor.getSystemIdleTime(),
      // A download, or an AI Assist review still to come (in memory, so never past a restart).
      inUse: () => ipc.downloading() || !!engine.working?.(),
      closing: lifecycle.closing,
      flushLibraries: () => engine.flush({ notify: true }),
      quit: () => app.quit(),
      fetchImpl: (url, options) => net.fetch(url, options),
      log: (message) => console.log(`[update] ${message}`),
      onOutcome: (result) => usage.update(result),
    });
    appState.setUpdate(updater.shown());
    updater.onStatus((shown) => {
      appState.setUpdate(shown);
      appState.broadcast(engine.getState());
    });
    engine.onState((state) => updater.observe(state));
    updater.start();
    appState.broadcast(engine.getState());
  }
}

app
  .whenReady()
  .then(async () => {
    if (!primaryInstance) return;
    start();
    if (await commandLineToggle(process.argv)) return;
    return openFirstWindow({
      engine,
      prefs,
      windows,
      flag: flags.flag,
      atLogin: openedAtLogin,
    });
  })
  .catch((error) => {
    // To the log only: what went wrong is for whoever is looking into it.
    console.error('Record.md could not open:', error);
    dialog.showErrorBox(
      'Record.md could not open',
      'Local state could not be opened safely. Existing files have been retained. Check available disk space and restart Record.md; do not delete pending recording data.',
    );
    lifecycle.failedToOpen();
  });

app.on('before-quit', (event) => lifecycle.beforeQuit(event));
// Whether this launch is the system opening Record.md at login rather than the person. macOS
// says so when it can; Windows passes the argument given with the login item. A launch in the
// first two minutes after start-up counts too, since newer macOS login items do not always say.
function openedAtLogin() {
  if (process.argv.includes('--opened-at-login')) return true;
  if (process.platform !== 'darwin' || !app.isPackaged) return false;
  try {
    if (app.getLoginItemSettings().wasOpenedAtLogin) return true;
  } catch {
    // not answered on this system
  }
  // Only when Record.md is set to open at login: otherwise the person opened it.
  return !!prefs?.all().openAtLogin && require('node:os').uptime() < 120;
}

// macOS reopens a running app through activation rather than a second process: the person
// opened Record.md, so the recorder bar comes up.
app.on('activate', () => windows?.showBar());
// GNOME desktops without the GlobalShortcuts portal can run these commands
// from their own keyboard settings while another application has focus.
// `--toggle-recording`, `--mark-recording` and `--toggle-panel` (`record-md` on Linux,
// `Record.md.exe` on Windows): on Linux what a desktop's custom keyboard shortcut runs (GNOME on
// Wayland gives global shortcuts to no app, and Linux sets no key for the panel, which GNOME's
// screen recorder has); on every platform, a way for a launcher or a test to start and stop a
// recording. The panel opens as from its shortcut, with the keyboard on its first control.
async function commandLineToggle(argv = []) {
  if (!engine || !shortcuts || !Array.isArray(argv)) return false;
  const toggle = argv.includes('--toggle-recording');
  const panel = argv.includes('--toggle-panel');
  if (!toggle && !panel && !argv.includes('--mark-recording')) return false;
  await engine.ready;
  if (toggle) shortcuts.toggleCapture();
  else if (panel) windows.togglePanel({ keyboard: true });
  else await engine.command('mark');
  return true;
}
app.on('second-instance', async (_event, argv) => {
  if (!(await commandLineToggle(argv))) windows?.showBar();
});
app.on('window-all-closed', () => {}); // a tray app keeps running with no windows
// A downloaded update goes in as Record.md quits (never on the system's exit), then the tray,
// windows and engine go.
app.on('will-quit', (event) => lifecycle.willQuit(event));

// Test hook: lets automation reach the tray panel, which has no window chrome to click. Only in a
// run from source: the app people install does not expose the engine this way.
if (!app.isPackaged)
  global.__bloom = {
    showPanel: () => windows.showPanel(),
    showBar: () => windows.showBar(),
    noteOnBar: () => windows.noteOnBar(),
    barBounds: () => windows.barBounds(),
    docked: () => ({ docked: windows.isDocked(), slot: windows.dockSlot() }),
    // Walkthroughs that skip setup mark it finished, as a returning person's is.
    finishSetup: () => prefs.set('onboardingComplete', true),
    // A Settings choice made without opening Settings, as the main window would send it.
    setPref(key, value) {
      if (!prefs.set(key, value)) return false;
      appState.applyPrefs();
      appState.broadcast(engine.getState());
      return true;
    },
    barShowing: () => windows.barShowing(),
    openMain: (view) => windows.openMain(view),
    toggleCapture: () => shortcuts.toggleCapture(),
    getEngine: () => engine,
    getPrefs: () => prefs.all(),
    hasTray: () => tray.isAvailable(),
    getFixture: () => (!app.isPackaged ? fixture : undefined),
    // For a walkthrough that stands in for quitting: was a reopen asked for, and carry on.
    reopenAsked: () => lifecycle.reopenAsked(),
    stayOpen: () => lifecycle.stayOpen(),
    floatingCameraShowing: () => floating.camera.showing(),
    // The recording the corner card shows, or null.
    cardFor: () => floating.card?.view().card?.id || null,
  };
