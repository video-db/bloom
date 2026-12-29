// Motion, so the app moves rather than jumps. Pages and lists come in once when they change
// (data-enter), and the highlight behind a chosen item glides from the old choice to the new
// one. Every render rebuilds the page, so where things were is remembered here. Nothing moves
// when the system asks for reduced motion (motion.css).
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const forced = () => globalThis.matchMedia?.('(forced-colors: active)').matches;

// Containers whose chosen item has a gliding highlight: [container, chosen item].
const GLIDES = [
  ['.sidebar', ':scope > .place.on'],
  ['.seg', ':scope > button.on'],
  ['.mode-tabs', ':scope > button.on'],
  ['.tabs', ':scope > .tab.on'],
  ['.rbp-windows', ':scope > .rbp-window.on'],
];
const was = new Map(); // where each highlight was: key -> { x, y, w, h }
const seen = new Map(); // data-enter keys already shown: element kind -> key

function key(box, selector, index) {
  return `${selector}:${box.getAttribute('aria-label') || ''}:${index}`;
}

function glide(root) {
  if (forced()) return;
  for (const [selector, chosen] of GLIDES)
    root.querySelectorAll(selector).forEach((box, index) => {
      const on = box.querySelector(chosen);
      if (!on) return;
      const k = key(box, selector, index);
      // Positioned first, so the chosen item is measured from this box.
      box.classList.add('has-glide');
      const now = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight };
      const bar = document.createElement('span');
      bar.className = 'glide';
      bar.setAttribute('aria-hidden', 'true');
      box.prepend(bar);
      const place = (r) => {
        bar.style.transform = `translate(${r.x}px, ${r.y}px)`;
        bar.style.width = `${r.w}px`;
        bar.style.height = `${r.h}px`;
      };
      const before = was.get(k);
      was.set(k, now);
      if (!before || reduced() || (before.x === now.x && before.y === now.y && before.w === now.w)) {
        place(now);
        return;
      }
      place(before);
      void bar.offsetWidth; // start from where it was
      bar.classList.add('moving');
      place(now);
    });
}

// An element marked data-enter="<what it shows>" plays its entrance once per change of what it
// shows, not on every redraw of the same thing.
function enter(root) {
  const present = new Set();
  for (const el of root.querySelectorAll('[data-enter]')) {
    const kind = el.dataset.enterKind || el.className.split(' ')[0];
    present.add(kind);
    if (seen.get(kind) === el.dataset.enter) continue;
    seen.set(kind, el.dataset.enter);
    if (reduced()) continue;
    // Removed and added again, so it plays on an element that has played before.
    el.classList.remove('enter');
    void el.offsetWidth;
    el.classList.add('enter');
  }
  // What is no longer shown plays again when it comes back.
  for (const kind of seen.keys()) if (!present.has(kind)) seen.delete(kind);
}

export function motion(root) {
  glide(root);
  enter(root);
}
