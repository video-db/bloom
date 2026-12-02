// The chooser's pictures of each screen and window, asked for when it opens (main's
// source-previews.js). Until they come the cards show a plain placeholder.
let latest = { screens: {}, windows: {} };
let asking = null;

export const previews = () => latest;

// onReady: called when new pictures arrive, so the chooser can draw them.
export function loadPreviews(onReady) {
  if (asking || !window.bloom.sourcePreviews) return;
  asking = window.bloom
    .sourcePreviews()
    .then((result) => {
      if (result) {
        latest = result;
        onReady();
      }
    })
    .catch(() => {})
    .finally(() => {
      asking = null;
    });
}
