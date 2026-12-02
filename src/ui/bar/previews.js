// The chooser's pictures of each screen and window, asked for when it opens (main's
// source-previews.js). Until they come the cards show a plain placeholder.
let latest = { screens: {}, windows: {} };
let asking = null;
let again = false; // asked again while an answer was on its way

export const previews = () => latest;

// onReady: called when new pictures arrive, so the chooser can draw them.
export function loadPreviews(onReady) {
  if (asking) {
    again = true;
    return;
  }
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
      if (!again) return;
      again = false;
      loadPreviews(onReady);
    });
}
