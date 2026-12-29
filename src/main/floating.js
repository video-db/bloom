// The windows that float over the person's work, besides the recorder bar: Practice
// mode's tip card above the bar, the camera picture (camera-window.js) and the corner card
// after Stop (card-window.js). Neither takes focus
// from the app being recorded and both stay above other windows. The recording controls are the
// recorder bar's (windows.js). The tip card is always kept out of the recording and of
// screenshots; the camera picture is meant to be seen, so on a display recording it is part of it.
const { createCameraWindow } = require('./camera-window');
const { coachSpot } = require('./float-placement');
const { windowSystem } = require('./window-system');
const { createCardWindow } = require('./card-window');
const { whole } = require('./float-placement');

const COACH = { width: 316, height: 230 }; // the tip card's window; its content is centred in it

// What the tip card draws (ui/control/coach.js): the coach alone, never the recordings, their
// transcripts or the account.
const coachView = (state) => ({ coach: state?.coach ?? null });

function createFloating({
  screen,
  surface,
  prefs,
  isQuitting,
  anchor = () => null, // where the recorder bar is, while it shows
  // What the system allows (window-system.js): on Linux the card cannot be kept out of a
  // recording, so it keeps to a display that is not recorded.
  system = windowSystem({ platform: process.platform, env: process.env }),
  card: forCard = null, // what the corner card after Stop needs: see card-window.js
  ...forCamera // what only the camera picture needs: see camera-window.js
}) {
  let coach = null; // Practice mode's tip card
  const alive = (window) => !!window && !window.isDestroyed();
  // The tip card goes with the bar: same window rules, above it on the same display.
  function createCoach() {
    coach = surface('coach', {
      ...COACH,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      focusable: false,
      alwaysOnTop: true,
      hiddenInMissionControl: true,
      ...(system.platform === 'darwin' ? { type: 'panel' } : {}),
    });
    coach.setAlwaysOnTop(true, 'floating');
    coach.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    // Always kept out of recordings: it says "only you see this".
    coach.setContentProtection(true);
    // Something to read, not to press: clicks go to the app beneath it.
    coach.setIgnoreMouseEvents(true);
  }
  // Where the card goes now (float-placement.js coachSpot), or null.
  function spotFor(state) {
    const bar = anchor();
    return coachSpot({
      state,
      displays: screen.getAllDisplays(),
      primary: screen.getPrimaryDisplay(),
      bar,
      barDisplay: bar && screen.getDisplayMatching(bar),
      system,
      size: COACH,
    });
  }
  // A tip while one shows, or the one line before the coach listens or when it cannot;
  // nothing when tips are in the panel or muted. (The card is never in the video: it is
  // always kept out of capture.)
  const coachWanted = (state) => {
    const c = state.coach;
    if (!c || prefs.all().practiceTips !== 'control' || c.muted) return false;
    if (c.status === 'live') return !!c.tip;
    return ['connecting', 'unavailable'].includes(c.status) && !!c.message;
  };
  let latest = null; // the state the card was last placed for
  function syncCoach(state) {
    latest = state;
    const spot = coachWanted(state) && spotFor(state);
    if (!spot) {
      if (alive(coach) && coach.isVisible()) coach.hide();
      return;
    }
    if (!alive(coach)) createCoach();
    coach.setPosition(spot.x, spot.y);
    if (!coach.isVisible()) coach.showInactive();
  }

  const camera = createCameraWindow({
    screen,
    surface,
    prefs,
    isQuitting,
    placeable: system.placeable,
    ...forCamera,
  });

  const card = forCard
    ? createCardWindow({
        screen,
        surface,
        isQuitting,
        camera: () => camera.bounds(),
        ...forCard,
      })
    : null;

  return {
    camera,
    card,
    // Called with every state change: show or hide the camera, and place the tip card by the bar.
    sync(state) {
      camera.sync(state);
      syncCoach(state);
      card?.sync(state);
    },
    // The bar moved, or what it has open changed: the card follows, also while the recording
    // is paused, when no new state comes to move it.
    follow() {
      if (latest && alive(coach) && coach.isVisible()) syncCoach(latest);
    },
    // A display was added, removed or changed. The camera is brought back if the display it
    // was on has gone.
    displaysChanged(state) {
      if (alive(coach) && coach.isVisible()) coach.hide();
      camera.displaysChanged();
      this.sync(state);
    },
    roleOf: (window) =>
      alive(coach) && window === coach
        ? 'coach'
        : camera.is(window)
          ? 'camera'
          : card?.is(window)
            ? 'card'
            : null,
    coachView,
    send(channel, payload) {
      if (alive(coach))
        coach.webContents.send(channel, channel === 'bloom:state' ? coachView(payload) : payload);
      camera.send(channel, payload);
      if (channel === 'bloom:state') card?.send(payload);
    },
    dispose() {
      if (alive(coach)) coach.destroy();
      coach = null;
      camera.dispose();
      card?.dispose();
    },
  };
}

module.exports = { createFloating, coachView };
