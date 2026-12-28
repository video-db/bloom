// What screen readers are told. A live region that a redraw replaces is announced unreliably
// (often not at all, sometimes twice), so status text is said from two regions that stay on the
// page outside #root (app.html): polite for status, assertive for alerts. The page's own status
// and alert elements keep their roles but are quiet; the regions here say what is new.
const IDS = { polite: 'announcer', assertive: 'alerter' };
const SAY_AFTER_MS = 50; // emptied first, then filled, so the same words can be said again

function region(kind) {
  const id = IDS[kind];
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('div');
    el.id = id;
    el.className = 'sr-only';
    el.setAttribute('aria-live', kind);
    el.setAttribute('aria-atomic', 'true');
    document.body.append(el);
  }
  return el;
}

const pending = {};
export function announce(text, kind = 'polite') {
  if (!text) return;
  const el = region(kind);
  el.textContent = '';
  clearTimeout(pending[kind]);
  pending[kind] = setTimeout(() => {
    el.textContent = text;
  }, SAY_AFTER_MS);
}

const words = (el) =>
  (el.textContent || '').replace(/\s+/g, ' ').trim() || el.getAttribute('aria-label') || '';

// After each redraw of root: the status and alert text it shows, and what of it is new is
// said. The first look only takes note, as a page's own regions are not announced on load.
export function watchStatus() {
  let said = null;
  return (root) => {
    const now = { polite: [], assertive: [] };
    for (const el of root.querySelectorAll('[role="status"], [role="alert"]')) {
      el.setAttribute('aria-live', 'off'); // said from the regions above instead
      if (el.closest('[hidden], [aria-hidden="true"]')) continue;
      const text = words(el);
      if (text) now[el.getAttribute('role') === 'alert' ? 'assertive' : 'polite'].push(text);
    }
    if (said)
      for (const kind of ['polite', 'assertive']) {
        const fresh = now[kind].filter((text) => !said[kind].includes(text));
        if (fresh.length) announce(fresh.join('. '), kind);
      }
    said = now;
  };
}
