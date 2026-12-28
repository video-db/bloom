// The corner card after Stop (Settings › When a recording finishes › Show the card): a small
// window in the bottom-left of the screen that was recorded, with the recording's picture, its
// title, how far processing is, and Copy link, Open, Make and Delete. It floats above other
// windows, never takes focus, and is kept out of recordings and screenshots. It goes when
// closed, when Open or Make is used, when a new recording starts, when its recording is gone,
// or two minutes after the recording is ready (or could not be processed).
//
// Linux cannot keep a window out of a recording, and macOS and Windows still show it while
// the next recording runs only as a distraction, so the card goes as soon as a recording starts.
const { whole } = require('./float-placement');
const { CAPTURING_PHASES } = require('../engine');

const CARD = { width: 340, height: 304 }; // the card itself
const PAD = 14; // room round it in its window for its shadow
const MARGIN = 18; // between the card and the edges of the screen
const READY_FOR = 120000; // how long the card stays once the recording is ready

// Where the card's window goes: bottom-left of the work area, clear of the camera picture
// when that is there.
function cardBounds(area, camera = null) {
  const width = CARD.width + PAD * 2;
  const height = CARD.height + PAD * 2;
  let x = area.x + MARGIN - PAD;
  const y = area.y + area.height - MARGIN - CARD.height - PAD;
  const overlaps =
    camera &&
    camera.x < x + width &&
    camera.x + camera.width > x &&
    camera.y < y + height &&
    camera.y + camera.height > y;
  if (overlaps) x = camera.x + camera.width + 12 - PAD;
  x = Math.min(x, area.x + area.width - width);
  return { x: whole(x), y: whole(y), width, height };
}

// The display that was recorded: its id is in the screen source, as the camera's is. A window
// recording has no display of its own, so the card goes where the pointer is.
function recordedDisplay(state, screen) {
  const id = String(state.sources?.screen || '').split(':')[1];
  if (!state.sources?.window) {
    const display = screen.getAllDisplays().find((d) => String(d.id) === id);
    if (display) return display;
  }
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
}

function createCardWindow({
  screen,
  surface,
  getState,
  isQuitting,
  camera = () => null, // the camera picture's bounds, while it shows
  still = async () => null, // a picture of a display as it is now, as a data URL
  copyLink = () => false, // copies a ready recording's link; true when it did
  openRecording = () => {}, // the main window on a recording, in Watch or Make
  confirmDelete = async () => false, // asks before a recording is deleted
  deleteRecording = () => {},
  readyFor = READY_FOR,
  timers = { setTimeout, clearTimeout },
}) {
  let win = null;
  let card = null; // { id, armed, copied, readyAt, picture }
  const deleting = new Set(); // recordings whose delete question is open
  let readyTimer = null;
  let copiedTimer = null;
  const alive = () => !!win && !win.isDestroyed();

  function create() {
    win = surface('card', {
      width: CARD.width + PAD * 2,
      height: CARD.height + PAD * 2,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      focusable: false,
      alwaysOnTop: true,
      hiddenInMissionControl: true,
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    });
    win.setAlwaysOnTop(true, 'floating');
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    // Never in a recording or a screenshot (where the system allows it: not on Linux).
    win.setContentProtection(true);
  }

  // What the card's window draws, and nothing else about the account or the library.
  function view(state = getState()) {
    const r = card && state.recordings.find((item) => item.id === card.id);
    if (!r) return { card: null };
    return {
      card: {
        id: r.id,
        title: r.title,
        duration: r.duration || 0,
        picture: r.thumbnailUrl || card.picture || '',
        status: r.status,
        jobStage: r.jobStage,
        progress: r.progress ?? null,
        videoId: r.videoId || null,
        ready: r.status === 'ready' && !!r.playerUrl,
        armed: card.armed,
        copied: card.copied,
      },
    };
  }
  // With the state at hand when there is one: reading it again copies the whole library.
  const send = (state) => alive() && win.webContents.send('bloom:state', view(state));

  function hide() {
    timers.clearTimeout(readyTimer);
    timers.clearTimeout(copiedTimer);
    readyTimer = copiedTimer = null;
    card = null;
    if (alive()) win.destroy();
    win = null;
  }

  async function copy(current) {
    if (!(await copyLink(current.id)) || card !== current) return;
    card.copied = true;
    card.armed = false;
    timers.clearTimeout(copiedTimer);
    copiedTimer = timers.setTimeout(() => {
      if (!card) return;
      card.copied = false;
      send();
    }, 3000);
    send();
    copiedTimer?.unref?.(); // a timer for the card never keeps the app running
  }

  function sync(state = getState()) {
    if (!card) return;
    const r = state.recordings.find((item) => item.id === card.id);
    if (
      !r ||
      r.discardedAt || // discarded from the bar: nothing to share
      CAPTURING_PHASES.includes(state.phase) || // a recording under way, its Stop not yet confirmed
      state.account?.status !== 'signed-in'
    )
      return hide();
    const ready = r.status === 'ready' && !!r.playerUrl;
    // The card's time runs once processing has ended, however it ended: ready without a link
    // to copy yet, or not processed, the card would otherwise stay up for good. The recording
    // is in the library either way.
    if (['ready', 'error'].includes(r.status) && !card.readyAt) {
      card.readyAt = Date.now();
      readyTimer = timers.setTimeout(hide, readyFor);
      readyTimer?.unref?.();
    }
    // Copy when ready was pressed while it was processed: copied the moment the link exists.
    // Disarmed first: copying says so, and that new state comes back here.
    if (ready && card.armed) {
      card.armed = false;
      void copy(card);
    }
    send(state);
  }

  return {
    // A recording has just been stopped: show its card.
    show(id) {
      if (isQuitting()) return;
      const state = getState();
      hide();
      if (!state.recordings.some((r) => r.id === id && !r.discardedAt)) return;
      card = { id, armed: false, copied: false, readyAt: null, picture: '' };
      create();
      const display = recordedDisplay(state, screen);
      const bounds = cardBounds(display.workArea, camera());
      win.setBounds(bounds);
      win.showInactive();
      sync(state);
      // The screen as it was at Stop, until VideoDB has a picture of its own.
      if (!state.sources?.window)
        Promise.resolve(still(display.id))
          .catch(() => null)
          .then((picture) => {
            if (!picture || !card || card.id !== id) return;
            card.picture = picture;
            send();
          });
    },
    sync,
    // A button on the card: copy, open, make, delete or close.
    async act(action) {
      if (!card) return;
      const { id } = card;
      const r = getState().recordings.find((item) => item.id === id);
      if (!r) return hide();
      if (action === 'close') return hide();
      if (action === 'copy') {
        if (r.status === 'ready' && r.playerUrl) return copy(card);
        card.armed = true; // Copy when ready
        return send();
      }
      if (action === 'open' || (action === 'make' && r.status === 'ready')) {
        hide();
        return openRecording(id, action === 'make' ? 'make' : 'watch');
      }
      if (action === 'delete' && r.videoId) {
        // The card never takes focus, so a second press can arrive while the question is open;
        // and another recording's card may be showing by the time it is answered.
        if (deleting.has(id)) return;
        deleting.add(id);
        try {
          if (!(await confirmDelete(r))) return;
        } finally {
          deleting.delete(id);
        }
        if (card?.id === id) hide();
        deleteRecording(id);
      }
    },
    view,
    showingFor: (id) => !!card && card.id === id && alive(),
    is: (window) => alive() && window === win,
    send,
    dispose: hide,
  };
}

module.exports = { createCardWindow, cardBounds, CARD, PAD };
