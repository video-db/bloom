# Record.md source

This folder is the Record.md desktop recorder. `npm start` runs it. See `docs/runbook.md` for flags and checks.

## How it works

Every window reads one state object and sends named commands. Nothing in a window talks to capture or VideoDB directly.

```
renderer windows  ──command──▶  main process  ──command──▶  engine
       ▲                            │                         │
       └────────── state ◀──────────┴────────── state ◀───────┘
```

- **Engine** (`engine/`): the only part that knows about capture and VideoDB. It owns the state object. `engine/index.js` documents the surface every engine implements.
- **Main process** (`main/`): tray, windows, notifications, menu, shortcuts, preferences, and the validated bridge between renderers and the engine.
- **Renderers** (`ui/`): draw the state and send commands. They are context-isolated and sandboxed, and reach the main process only through `preload.js`.

## Layout

```
src/
  preload.js          the only bridge between a renderer and the main process
  main/               main process, one responsibility per file
    index.js          lifecycle and wiring
    lifecycle.js      how Record.md ends: the quit that asks first, and the system's exits (Windows session end, signals, shutdown) that save within a deadline; sleep during a recording
    flags.js          flags and paths
    prefs.js          saved preferences
    theme.js          forced or preferred theme, window backdrop colour
    state.js          state sent to every surface, preferences applied to the app
    tray.js           tray icon and title
    windows.js        panel, workspace and onboarding windows; the panel and workspace are kept out of recordings while one is made
    bar-window.js     the recorder bar's window: when it shows, where, dragging, click-through
    bar-place.js      where the bar's controls belong (docked, floating, hidden), worked out from facts, the one mover that takes it there, and its window's size on Linux
    window-system.js  what the system lets the floating windows do: let clicks through, be kept out of recordings, be placed (Linux, Wayland)
    first-window.js   which window opens at launch
    after-stop.js     what happens after Stop (Settings › When a recording finishes): the card, the link copied when ready, or the recording opened
    card-window.js    the corner card after Stop: a window that never takes focus and is kept out of recordings
    share.js          copying a recording's link
    links.js          the only addresses Record.md opens and commands it copies for AI apps, checked against a short list of hosts
    ai-text.js        what Ask AI and Copy for AI put on the clipboard
    access.js         when setup is complete and the recording controls are available
    notifications.js  notifications and reminders
    menu.js           application menu
    shortcuts.js      global shortcuts
    ipc.js            messages from renderers
    command-roles.js  which engine commands each window may send
    ui-roles.js       which window messages and preferences each window may send
    collection-menu.js  the menu on a collection in the sidebar
    downloads.js      saving a recording to a file the person chooses
    screen-preview.js the still of the screen shown in setup
    quit-guard.js     when quitting asks first, and how long it waits for the recorder
    updater.js        self-update: the signed feed, background download and checks, install when idle
    update-key.js     the public key the update feed must be signed with
    update-signers.js who may sign a Mac update: Record.md's certificate and VideoDB's Apple team
    after-update.js   clears a stale macOS Screen Recording entry once per version, including on first setup
    floating.js       windows that float beside the recorder bar: AI Assist mode's tip card, and the wiring for the camera picture
    camera-window.js  the camera picture's window: shown while the camera is on, dragged, sized and shaped
    float-placement.js  where the camera picture goes so it is in the recording, how big its window is, and where it settles when dropped; where the tip card goes beside the bar, and on Linux the displays that are not recorded
    source-previews.js  pictures of each screen and window for the recorder bar's chooser
    clock.js          mm:ss formatting shared by the tray and notifications
    keep-awake.js     keeps the computer from sleeping on its own while a recording's file is being sent
    log-files.js      the log files: one a day, kept for 7 days and at most 50 MB
    console-log.js    copies what the main process prints, the capture program's lines included, into the log, redacted
    diagnostics.js    the Export Diagnostics zip: a readable report and the redacted logs
    diagnostic-logs.js  selects the log fields safe to include in the zip
    export-diagnostics.js  Help ▸ Export Diagnostics…: where to save the zip, writing it, showing it
    usage-data.js     usage data as the rest of main calls it: the account, consent, launch events
    analytics-catalogue.js  every usage event and value that may be sent, and the checks
    analytics-config.js     whether this build sends usage data (analytics.json beside the app)
    analytics-events.js     which usage events happen, from commands and engine state
    analytics.js      the sender: the queue in the data folder, batches, backoff, the last send at quit
  engine/
    index.js          the engine surface and factory
    capabilities.js   what a build can do, so windows hide what is not available
    videodb/          real state engine, SDK adapter, credentials, receipts and recording cache
    sample/           sample engine: records nothing; backs the main-process tests
  ui/
    app.html          the one page; ?surface=panel|recorder|workspace|onboarding|coach|camera|card says which window it is
    app.js            state in, markup out: which view shows, redraw, focus kept across redraws
    actions.js        every click, form and key, turned into an engine command or a view change
    shared/           tokens, base styles, DOM helpers, icons, the Record.md mark, motion (motion.js,
                      motion.css) and updating a page in place instead of redrawing it (morph.js);
                      the chooser of screens and windows shared by the bar and the panel
                      (source-chooser.js) and its pictures (source-previews.js); a recording's
                      stage while it is processed (stage.js), its picture (thumbnail.js), the short
                      note at the foot of a window (toast.js), AI Assist pieces used in more than one
                      window (practice.js), and the Windows and Linux adjustments, Windows High
                      Contrast included (platform.css); what screen readers are told (announce.js),
                      the pop-up menus (menus.js), where the keyboard lands after a menu choice or a
                      change of view (landing.js), what had the keyboard found again after a
                      redraw (keep-focus.js), tabs from the keyboard (tabs.js), markup that
                      escapes its values (html`` in dom.js), a held key drawn once it stops
                      (settle.js), the goal typed without a redraw (typed-goal.js), and what a
                      window's drawing depends on, so it is not redrawn for less (shape.js)
    bar/              the recorder bar: what opens when the person opens Record.md, and the
                      recording's controls, with Start over and Discard, which ask in a card
                      the bar draws. bar.js draws it; controller.js is its behaviour;
                      pointer.js its dragging, hover and click-through; countdown.js and chime.js
                      the count-in; level.js the microphone level; cameras.js the cameras to choose
                      from; tooltip.js the tooltips above its buttons
    panel/            the tray panel: sources and their choosers, each recording state, and AI Assist
                      mode before and during a recording (practice.js)
    workspace/        the main window: title bar, sidebar of places (places.js), and one
                      view per page: home, recordings, search, and the recording page
                      (recording.js) with its player, timeline, summary, transcript,
                      Make panel (make.js) and versions (versions.js), Turn into (turn-into.js,
                      with markdown.js to show it), and a practice take's Feedback (feedback.js);
                      Collections (collections.js). Make's parts: its card controls (make-controls.js),
                      Captions and Look (make-look.js), zooms and hidden parts (make-focus.js),
                      the Agent tab (make-agent.js), the divider beside the video (make-split.js),
                      dragging on the video (crop-drag.js) and on the timeline's lanes (lane-drag.js),
                      and the zoom's frame and hidden part's box from the keyboard (focus-keys.js)
    card/             the corner card after Stop
    control/          AI Assist mode's tip card (coach.js), which floats above the recorder bar
    camera/           the floating camera picture
    settings/         the Settings view
    onboarding/       first run: Connect, Permissions, Ready
  assets/             tray icons, fonts, the mark, and the licences of the fonts and icons
  tests/              unit tests, Electron walkthroughs, the fake service and recorder
build/                packaging, beside src/: the macOS signing hook (afterPack.js), the Windows and
                      Linux builds (windows.cjs, linux.cjs), the stamp each of those writes beside
                      its file (source-stamp.cjs), the release folder and signed feeds
                      (publish-update.js), and usage data's settings for a release build
                      (analytics-config.js)
```

## Conventions

- One responsibility per file, named for what it owns. If a file needs a table of contents, split it.
- State has one owner. Pass what a module needs into it; do not reach across files for shared variables.
- The main process and engine are CommonJS. Renderer code is ES modules with explicit imports, no globals. `ui/package.json` marks that folder as ES modules so its pure functions can be unit-tested from Node.
- A renderer never trusts itself: every message is validated in the main process.
- Views are small functions that return markup for one state. Keep markup readable across lines.
- Each surface has one stylesheet beside its views; shared controls live in `ui/shared/base.css`. Styles use the tokens in `ui/shared/tokens.css`. No colour or size literals that a token already covers.
- Comments say why, briefly. The what belongs in names.
- A release build has no sample data, no "preview" wording and no control that does nothing. Features that are not built are hidden through the engine's capabilities, not left as dead buttons.
- The interface follows the approved designs. Never redesign a surface while wiring it to real data.
- Behaviour changes come with a test. Run the unit tests and the walkthroughs in both themes, then look at the screens.
- A refactor that must not change how anything looks is checked, not eyeballed: run the walkthroughs with `RECORD_MD_STYLE_SNAPSHOT=1` before and after and compare with `src/tests/helpers/compare-styles.cjs`.

The real integration uses the VideoDB Node SDK 0.4.3, installed from `vendor/videodb-0.4.3.tgz` (`file:vendor/videodb-0.4.3.tgz` in `package.json`). Read [the boundary reference](../docs/reference/videodb-integration.md) before changing the SDK adapter or recovery state. Test fixtures never run in a packaged app.
