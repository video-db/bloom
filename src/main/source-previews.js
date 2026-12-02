// Small live pictures of each screen and open window for the recorder bar's chooser, so the
// person picks what they see rather than a name. Returned to that window only, never stored
// or sent anywhere; taken at most every few seconds.
const FRESH_MS = 4000;

// capturer: Electron's desktopCapturer. screen: Electron's screen. allowed(): Screen
// Recording is granted and this is not a test run.
function createSourcePreviews({ capturer, screen, allowed }) {
  let latest = null;
  let takenAt = 0;
  let takenOf = ''; // which screens and windows the pictures are of
  let inFlight = null;
  const listOf = (state) =>
    JSON.stringify([
      (state.channels?.displays || []).map((d) => d.id),
      (state.windows?.list || []).map((w) => w.id),
    ]);

  async function take(state) {
    const empty = { screens: {}, windows: {} };
    if (!allowed()) return empty;
    let sources = [];
    try {
      sources = await capturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 400, height: 250 },
      });
    } catch {
      return empty; // the chooser shows its plain cards
    }
    const picture = (source) =>
      source && !source.thumbnail.isEmpty() ? source.thumbnail.toDataURL() : null;
    const displays = screen.getAllDisplays();
    const screens = {};
    for (const d of state.channels?.displays || []) {
      // The recorder's 'display:<n>' carries Electron's display id.
      const id = String(d.id).split(':')[1];
      const display = displays.find((x) => String(x.id) === id);
      screens[d.id] = {
        image: picture(sources.find((s) => s.display_id === id)),
        size: display
          ? `${Math.round(display.size.width * display.scaleFactor)} × ${Math.round(display.size.height * display.scaleFactor)}`
          : '',
      };
    }
    const windows = {};
    for (const w of state.windows?.list || []) {
      const source = sources.find(
        (s) => s.id.startsWith('window:') && s.name === w.title,
      );
      const image = picture(source);
      if (image) windows[w.id] = image;
    }
    return { screens, windows };
  }

  return {
    capture(state) {
      const of = listOf(state);
      if (latest && of === takenOf && Date.now() - takenAt < FRESH_MS)
        return Promise.resolve(latest);
      inFlight ||= take(state)
        .then((result) => {
          latest = result;
          takenAt = Date.now();
          takenOf = of;
          return result;
        })
        .finally(() => {
          inFlight = null;
        });
      return inFlight;
    },
    // The bar has gone: the pictures are not kept.
    clear() {
      latest = null;
    },
  };
}

module.exports = { createSourcePreviews };
