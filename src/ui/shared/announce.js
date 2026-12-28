// What screen readers are told. A live region that a redraw replaces is announced unreliably
// (often not at all, sometimes twice), so status text is said from two regions that stay on the
// page outside #root (app.html): polite for status, assertive for alerts. The page's own status
// elements keep their role but are quiet. Its alerts are marked data-alert, not role="alert",
// as a screen reader reads an inserted alert whatever its aria-live, which would say it twice.
// The regions here say what is new. data-say: the words to say, when they are not the text
// (the card's stage, without its percent).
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
const waiting = {}; // words still to be said, joined, so a second message does not drop the first
export function announce(text, kind = 'polite') {
  if (!text) return;
  const el = region(kind);
  el.textContent = '';
  waiting[kind] = [waiting[kind], text].filter(Boolean).join('. ');
  clearTimeout(pending[kind]);
  pending[kind] = setTimeout(() => {
    el.textContent = waiting[kind];
    waiting[kind] = '';
  }, SAY_AFTER_MS);
}

const words = (el) =>
  el.getAttribute('data-say') ||
  (el.textContent || '').replace(/\s+/g, ' ').trim() ||
  el.getAttribute('aria-label') ||
  '';
const assertive = (el) => el.getAttribute('role') === 'alert' || el.hasAttribute('data-alert');

// After each redraw of root: the status and alert text it shows, and what of it is new is
// said. The first look only takes note, as a page's own regions are not announced on load.
export function watchStatus() {
  let said = null;
  return (root) => {
    const now = { polite: [], assertive: [] };
    let described = null;
    for (const el of root.querySelectorAll('[role="status"], [role="alert"], [data-alert]')) {
      el.setAttribute('aria-live', 'off'); // said from the regions above instead
      if (el.closest('[hidden], [aria-hidden="true"]')) continue;
      const text = words(el);
      // Settings restores focus before this pass. Count the Version hint as said
      // when it already describes the focused button, even after focus moves away.
      if (el.id === 'hint-update' && document.activeElement?.getAttribute('aria-describedby') === el.id)
        described = text;
      if (text) now[assertive(el) ? 'assertive' : 'polite'].push(text);
    }
    if (said)
      for (const kind of ['polite', 'assertive']) {
        const fresh = now[kind].filter(
          (text) => !said[kind].includes(text) && !(kind === 'polite' && text === described),
        );
        if (fresh.length) announce(fresh.join('. '), kind);
      }
    said = now;
  };
}
