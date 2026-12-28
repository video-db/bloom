// The pointer on the recorder bar, on the rules Call.md's controls proved:
// 1. The bar's window is larger than the bar and never resizes (a resize redraws a see-through
//    window a frame late, which shows as flicker). Where it draws nothing, clicks pass through:
//    main is told when the pointer is over the bar or its chooser ('bar-pointer').
// 2. The bar is dragged from here with pointer capture, never with -webkit-app-region: a drag
//    region swallows the mouse events rule 1 depends on. The page only says a drag is under
//    way; main moves the window by the system's own cursor position, since the page's
//    screenX/screenY trail a window that has just moved and made the bar jump back a step.
// 3. Hover is drawn from the pointer (.is-hover), and so are the tooltips (tooltip.js): :hover
//    and the system's tooltips do not follow reliably while the window lets clicks through.
import { tooltipFor } from './tooltip.js';

const SOLID = '.rbar, .rb-pop, .rb-notes, .rb-tip, .rb-note, .rb-pad';

// dragStart, dragEnd: called as a drag of the bar begins and ends.
// Hover and tooltips drawn from the pointer, for the bar's buttons inside `scope` (a selector).
// Returns the function that moves the hover, so the floating bar can share it.
export function bindHover(root, scope = '') {
  let hover = null;
  const hoverTo = (el) => {
    tooltipFor(el);
    if (el === hover) return;
    hover?.classList.remove('is-hover');
    hover = el;
    hover?.classList.add('is-hover');
  };
  if (scope)
    root.addEventListener(
      'mousemove',
      (event) =>
        hoverTo(event.target.closest?.(`${scope} button:not(:disabled)`) || null),
      { passive: true },
    );
  return hoverTo;
}

export function bindBarPointer(root, { dragStart = () => {}, dragEnd = () => {} } = {}) {
  const send = (name, args) => window.bloom.ui(name, args);
  let over = null;
  let sentAt = 0;
  const hoverTo = bindHover(root);
  document.addEventListener(
    'mousemove',
    (event) => {
      const target = event.target;
      hoverTo(target.closest?.('button:not(:disabled)') || null);
      const inside = !!target.closest?.(SOLID);
      // Said again every half second while over the bar: the system can put the window back to
      // letting clicks through behind our back (seen on Windows after a remote reconnect).
      const now = Date.now();
      if (inside === over && !(inside && now - sentAt > 500)) return;
      over = inside;
      sentAt = now;
      send('bar-pointer', { inside });
    },
    { passive: true },
  );
  document.addEventListener('mouseleave', () => {
    hoverTo(null);
    if (over === false) return;
    over = false;
    send('bar-pointer', { inside: false });
  });

  // Drag by the capsule, anywhere that is not a button; a press that barely moves is a click.
  let press = null;
  root.addEventListener('pointerdown', (event) => {
    const capsule = event.target.closest?.('.rbar');
    if (event.button !== 0 || !capsule || event.target.closest('button')) return;
    capsule.setPointerCapture(event.pointerId);
    press = { capsule, x: event.screenX, y: event.screenY, moved: false };
  });
  root.addEventListener('pointermove', (event) => {
    if (!press) return;
    const dx = event.screenX - press.x;
    const dy = event.screenY - press.y;
    if (!press.moved && Math.hypot(dx, dy) < 4) return;
    if (!press.moved) {
      tooltipFor(null); // no names while it moves
      dragStart();
      send('bar-drag', { start: true });
    }
    press.moved = true;
    send('bar-drag', { move: true });
  });
  const release = (event) => {
    if (!press) return;
    const { capsule, moved } = press;
    press = null;
    try {
      capsule.releasePointerCapture(event.pointerId);
    } catch {
      // already released
    }
    if (!moved) return;
    send('bar-drag', { end: true });
    dragEnd();
  };
  root.addEventListener('pointerup', release);
  root.addEventListener('pointercancel', release);

  // Main says where the pointer is (x, y in the window) when it may have arrived unheard (on
  // Windows after a remote reconnect, an unlock or the bar shown again): what is under it is said
  // at once, so a click without a move lands where it is aimed.
  return {
    at(x, y) {
      const target = document.elementFromPoint(x, y);
      const inside = !!target?.closest?.(SOLID);
      hoverTo(inside ? target.closest?.('button:not(:disabled)') || null : null);
      over = inside;
      sentAt = Date.now();
      send('bar-pointer', { inside });
    },
  };
}
