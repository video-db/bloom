// Where the keyboard goes when a redraw took it away. After a menu choice, opening a recording or
// going back it is never left on the page itself (the body), where a screen reader starts again
// from the top: it goes to the menu's button, the recording it came back from, or the page's
// heading. The heading takes the focus without becoming a Tab stop. Nothing here runs unless the
// person did something: a change of view (app.js go) or a choice in a menu.

// The menu the keyboard is in, found again after a redraw by its kind and its place among menus
// of that kind.
const sameKind = (root, menu) =>
  [...root.querySelectorAll('details')].filter((d) => d.className === menu.className);
export function menuOf(root, focused) {
  const menu = focused?.closest?.('details');
  return menu ? { menu, at: sameKind(root, menu).indexOf(menu) } : null;
}

// A button in the page itself, not in the sidebar or the title bar, which stay through a change of
// view; a field being typed in keeps the keyboard.
const inPage = (el) => !!el?.closest?.('main') && el.dataset?.focus === undefined;

// landing: set by a change of view, { record } when it is back from that recording. focused: what
// had the keyboard before the redraw. menu: menuOf() before the redraw.
export function land(root, { landing = null, focused = null, menu = null } = {}) {
  const lost = !root.contains((root.ownerDocument || document).activeElement);
  if (!landing && !(menu && lost)) return null;
  // In Make the recording's header is in the title bar, outside the page.
  const headings = root.querySelectorAll('h1');
  const heading = [...headings].find((h) => h.closest('main')) || headings[0] || null;
  const tile =
    landing?.record &&
    [...root.querySelectorAll('[data-record]')].find((el) => el.dataset.record === landing.record);
  const summary = menu && sameKind(root, menu.menu)[menu.at]?.querySelector('summary');
  const target =
    (landing && (lost || inPage(focused)) ? tile || heading : null) ||
    (lost ? summary || heading : null);
  if (!target) return null;
  if (target === heading && !heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
  return target;
}
