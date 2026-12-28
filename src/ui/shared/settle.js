// A key held down moves something many times a second. Each press moves it in place; the page
// is drawn once, a moment after the last press, so a held key does not rebuild it every time.
export const SETTLE_MS = 300;

export function settler(render, ms = SETTLE_MS) {
  let timer = null;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      render(true);
    }, ms);
  };
}
