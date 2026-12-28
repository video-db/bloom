// The pop-up menus drawn as <details>: Ask AI, a recording's •••, Filter and sort, and the
// corner card's ⋯. They are disclosures (a button that shows a list of buttons), not ARIA
// menus, so Tab moves through them. Esc or a click elsewhere closes them; the keyboard goes
// back to the button that opened one.
export const MENUS =
  'details.ask-ai[open], details.record-menu[open], details.cc-more[open]';

// except: what was clicked (its own menu stays open). refocus: give the keyboard back even
// when it was not in the menu (Esc).
export function closeMenus(root, { except = null, refocus = false } = {}) {
  for (const menu of root.querySelectorAll(MENUS)) {
    if (except && menu.contains(except)) continue;
    const back = refocus || menu.contains(menu.ownerDocument?.activeElement);
    menu.open = false;
    if (back) menu.querySelector('summary')?.focus();
  }
}
