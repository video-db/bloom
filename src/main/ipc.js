// Handlers for every message a renderer sends: the state request, engine commands and window-level actions.
// Messages are accepted only from our own live windows, and their arguments are checked before use.
const {
  app,
  BrowserWindow,
  ipcMain,
  clipboard,
  shell,
  dialog,
  Menu,
} = require('electron');
const { cameraDevices } = require('./camera-menu');
const { barMenu, menuAt } = require('./bar-menu');
const { canStart } = require('../engine/videodb/model');
const { collectionMenu } = require('./collection-menu');
const { createDownloads } = require('./downloads');
const { mediaUrl } = require('../engine/videodb/library');

const copyLink = () =>
  clipboard.writeText('https://example.invalid/sample-recording'); // sample data: there is no real link yet

// Windows that only show something (the camera picture, AI Assist mode's tip card) may read
// what they draw and send nothing that acts.
const DISPLAY_ONLY = ['camera', 'coach'];

// One of Record.md's own recordings, or one in the collection being browsed.
const findRecord = (state, id) =>
  state.recordings.find((r) => r.id === id) ||
  state.browsing?.recordings?.find((r) => r.id === id);

function registerIpc({
  engine,
  prefs,
  theme,
  tray,
  windows,
  appState,
  floating,
  screenPreview,
  sourcePreviews = { capture: async () => null, clear() {} },
  restart,
  updates = { check() {}, install() {} },
}) {
  // Which of Record.md's windows a message came from, floating ones included.
  const roleOf = (window) =>
    windows.roleOf(window) || floating?.roleOf(window) || null;
  const download = createDownloads({ engine, dialog });
  const fromOnboarding = (event) =>
    roleOf(BrowserWindow.fromWebContents(event.sender)) === 'onboarding';
  // Paste in onboarding: the web clipboard API can wait forever on a permission question
  // nobody sees, so the main process answers, and only that window.
  ipcMain.handle('bloom:clipboard-text', (event) =>
    fromOnboarding(event) ? clipboard.readText().slice(0, 4096) : '',
  );
  ipcMain.handle('bloom:screen-preview', (event) =>
    fromOnboarding(event) ? screenPreview.capture() : null,
  );
  // Pictures of the screens and windows, for the chooser in the recorder bar and the panel.
  ipcMain.handle('bloom:source-previews', (event) =>
    ['bar', 'panel', 'main'].includes(roleOf(BrowserWindow.fromWebContents(event.sender)))
      ? sourcePreviews.capture(engine.getState())
      : null,
  );
  ipcMain.handle('bloom:get-state', (event) => {
    const role = roleOf(BrowserWindow.fromWebContents(event.sender));
    if (!role) return null;
    // The camera window gets what it draws and nothing about the account or recordings.
    if (role === 'camera') return floating.camera.state();
    return appState.withPrefs(engine.getState());
  });

  // A display chosen by hand is the one the next recording starts on, after a restart too.
  function rememberDisplay(id) {
    const state = engine.getState();
    const display = state.channels?.displays?.find((d) => d.id === id);
    if (!display || state.sources.screen !== id) return;
    const last = prefs.all().lastDisplay;
    if (last.id === display.id && last.name === display.name) return;
    if (prefs.set('lastDisplay', { id: display.id, name: String(display.name || '') }))
      appState.applyPrefs();
  }

  ipcMain.on('bloom:command', (event, name, args) => {
    const from = BrowserWindow.fromWebContents(event.sender);
    const role = roleOf(from);
    // The camera window only shows a picture.
    if (!role || DISPLAY_ONLY.includes(role)) return;
    const previousSession = engine.getState().sessionId;
    engine.command(name, args);
    if (name === 'setSource' && args?.key === 'screen') rememberDisplay(args.value);
    // The goal is kept for the next take, after a restart too.
    if (name === 'setPracticeGoal' && typeof args?.text === 'string')
      prefs.set('practiceGoal', args.text.slice(0, 500));
    if (
      role === 'onboarding' &&
      name === 'start' &&
      engine.getState().sessionId !== previousSession
    )
      windows.ownOnboardingSession(
        engine.getState().operationId || engine.getState().sessionId,
      );
  });

  ipcMain.on('bloom:ui', (event, name, args = {}) => {
    const from = BrowserWindow.fromWebContents(event.sender);
    const role = roleOf(from);
    if (
      !role ||
      typeof name !== 'string' ||
      !args ||
      typeof args !== 'object' ||
      Array.isArray(args)
    )
      return;
    if (
      name === 'collection-menu' &&
      role === 'main' &&
      typeof args.id === 'string'
    ) {
      const collection = engine
        .getState()
        .collections.find((c) => c.id === args.id);
      if (!collection) return;
      Menu.buildFromTemplate(
        collectionMenu(collection, (action) => {
          if (event.sender.isDestroyed()) return;
          if (action === 'copy-id') {
            clipboard.writeText(collection.id);
            engine.notice?.('Collection ID copied.');
          } else
            event.sender.send('bloom:collection-action', {
              action,
              id: collection.id,
            });
        }),
      ).popup({ window: from });
      return;
    }
    if (name === 'main-ready' && role === 'main') {
      windows.mainRendererReady();
      return;
    }
    if (name === 'check-update' && role === 'main') {
      Promise.resolve(updates.check()).catch(() => {});
      return;
    }
    if (name === 'install-update' && role === 'main') {
      updates.install();
      return;
    }
    // The tip card sends nothing that acts (reduced-motion is its to say).
    if (role === 'coach' && name !== 'reduced-motion') return;
    if (name === 'bar-drag' && role === 'bar') windows.dragBar(args);
    if (name === 'bar-keyboard' && role === 'bar') windows.keyboard(!!args.on);
    if (name === 'dock-slot' && role === 'main') windows.setDockSlot(args);
    // The bar's ⋮ menu, from the floating bar or its docked controls in the main window.
    if (name === 'bar-menu' && ['bar', 'main'].includes(role)) {
      const menu = barMenu(engine.getState(), {
        canStart,
        act: {
          note: () => windows.noteOnBar() || engine.command('mark'),
          assist(on) {
            engine.command('setPractice', { on });
            windows.tellBar({
              type: 'say',
              text: on
                ? 'AI Assist is on: live tips while you record, feedback after'
                : 'AI Assist is off',
            });
          },
          notes: () => windows.tellBar({ type: 'notes' }),
          open: () => windows.openMain('home'),
          settings: () => windows.openMain('settings'),
          quit: () => app.quit(),
        },
      });
      Menu.buildFromTemplate(menu).popup({ window: from, ...menuAt(menu, args) });
    }
    // A camera chosen on the bar: the picture comes on showing that camera.
    if (
      name === 'camera-pick' &&
      ['bar', 'main'].includes(role) &&
      typeof args.id === 'string' &&
      args.id.length <= 200
    ) {
      floating.camera.set('camDevice', args.id);
      engine.command('setCamera', { value: true });
      appState.broadcast(engine.getState());
    }
    if (name === 'bar-close' && role === 'bar') windows.closeBar();
    if (name === 'bar-hidden' && role === 'bar') sourcePreviews.clear();
    if (name === 'bar-pointer' && role === 'bar') windows.barPointer(!!args.inside);
    // The camera window moves and sets up its own picture, and nothing else.
    if (role === 'camera') {
      const { camera } = floating;
      if (name === 'camera-drag') camera.drag(args.dx, args.dy);
      if (name === 'camera-drop') camera.drop();
      if (name === 'camera-size') camera.set('camSize', args.size);
      if (name === 'camera-menu') {
        const devices = cameraDevices(args.devices);
        if (devices)
          Menu.buildFromTemplate(camera.menu(devices)).popup({ window: from });
      }
      return;
    }
    if (
      name === 'panel-height' &&
      role === 'panel' &&
      Number.isFinite(args.height)
    )
      windows.resizePanel(args.height);
    if (name === 'reduced-motion' && typeof args.value === 'boolean') {
      windows.setReducedMotion(args.value);
      tray.setReducedMotion(!!args.value);
      tray.paint(engine.getState());
    }
    if (name === 'preview-help') app.showAboutPanel();
    if (name === 'open-preferences') {
      windows.hidePanel();
      windows.hideBar();
      windows.openMain('settings');
    }
    if (name === 'close-panel') windows.hidePanel();
    if (name === 'set-pref' && typeof args.key === 'string') {
      const ok = prefs.set(String(args.key), args.value);
      appState.setPrefError(
        ok
          ? ''
          : 'Could not save this preference. Check available disk space and try again.',
      );
      if (ok) {
        if (args.key === 'floatingControl') windows.syncBar();
        if (args.key === 'controlsInRecording') windows.applyProtection();
        if (
          args.key === 'openAtLogin' &&
          app.isPackaged &&
          !engine.getState().sample
        )
          app.setLoginItemSettings({
            openAtLogin: !!args.value,
            args: ['--opened-at-login'], // Windows: so a login launch stays in the tray
          });
        if (args.key === 'appearance') theme.releaseForced();
        appState.applyPrefs();
      }
      appState.broadcast(engine.getState());
    }
    if (
      name === 'open-main' &&
      (args.view === undefined || typeof args.view === 'string') &&
      (args.id === undefined || typeof args.id === 'string')
    ) {
      windows.hidePanel();
      windows.hideBar();
      windows.openMain(args.id ? `recording/${args.id}` : args.view);
    }
    if (name === 'copy-link') {
      if (engine.getState().sample) copyLink();
      else {
        const state = engine.getState();
        const record = findRecord(state, args.id || state.result?.id);
        // A version of the recording, when that is what is being watched.
        const version =
          typeof args.version === 'string'
            ? record?.versions?.find((v) => v.id === args.version)
            : null;
        const url = mediaUrl(
          args.version ? version?.playerUrl : record?.playerUrl,
        );
        if (url && record.status === 'ready') {
          clipboard.writeText(url);
          engine.notice?.(
            'Link copied. Access follows your VideoDB collection settings.',
          );
        } else engine.notice?.('The playback link is not ready yet.');
      }
    }
    if (name === 'copy-transcript' && typeof args.id === 'string') {
      const record = findRecord(engine.getState(), args.id);
      if (record?.transcript) {
        clipboard.writeText(record.transcript);
        engine.notice?.('Transcript copied.');
      }
    }
    if (
      name === 'download' &&
      !engine.getState().sample &&
      typeof args.id === 'string'
    )
      void download(from, args.id);
    if (name === 'get-api-key' && ['onboarding', 'main'].includes(role)) {
      // The renderer selects an action, never an arbitrary external destination.
      shell.openExternal('https://console.videodb.io/').catch(() => {
        appState.setPrefError(
          'Could not open your browser. Visit console.videodb.io to get an API key.',
        );
      });
    }
    if (name === 'open-settings')
      shell.openExternal(
        args.key === 'mic'
          ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
          : 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      );
    if (name === 'onboarding-done') {
      if (
        !engine.getState().sample &&
        (engine.getState().account.status !== 'signed-in' ||
          !engine.getState().permissions.screen ||
          (engine.getState().sources.mic && !engine.getState().permissions.mic))
      )
        return;
      if (!prefs.set('onboardingComplete', true)) {
        const detail =
          'Could not save setup completion. Check available disk space and try again.';
        appState.setPrefError(detail);
        appState.broadcast(engine.getState());
        dialog
          .showMessageBox(from, {
            type: 'error',
            message: 'Setup could not be saved',
            detail,
          })
          .catch(() => {});
        return;
      }
      appState.setPrefError('');
      if (app.isPackaged && !engine.getState().sample)
        app.setLoginItemSettings({
          openAtLogin: prefs.all().openAtLogin,
          args: ['--opened-at-login'],
        });
      appState.setHint('first-recording');
      appState.broadcast(engine.getState());
      windows.closeOnboarding();
      windows.showPanel();
    }
    // macOS can hold a new screen-recording permission until the app reopens. Setup resumes
    // on the same step, because the account is saved and the step follows from state.
    if (name === 'relaunch' && role === 'onboarding') restart();
    if (name === 'show-panel') windows.showPanel();
    if (name === 'open-onboarding') {
      windows.hidePanel();
      windows.hideBar();
      windows.openOnboarding();
    }
    if (name === 'quit') app.quit();
  });
}

module.exports = { registerIpc };
