// What had the keyboard before a page was drawn again, found in the new drawing. A control is
// found by its data-focus, a name it keeps whatever state it shows; failing that, by its data
// attributes, which say what it does. A switch's data-value, data-flag or data-practice says
// what its next press does, so it changes with every press: every switch carries a data-focus.
const sameAs = (el) => JSON.stringify(Object.entries(el.dataset).sort());

// focused: the element that had the keyboard, or null. Returns what to look for, or null.
export function focusMark(focused) {
  if (!focused) return null;
  const key = focused.dataset?.focus;
  if (key) return { key };
  return Object.keys(focused.dataset || {}).length
    ? { tag: focused.tagName, like: sameAs(focused) }
    : null;
}

// The element in root that focusMark() described, or null.
export function findAgain(root, mark) {
  if (!mark) return null;
  if (mark.key)
    return (
      [...root.querySelectorAll('[data-focus]')].find((el) => el.dataset.focus === mark.key) ||
      null
    );
  return [...root.querySelectorAll(mark.tag)].find((el) => sameAs(el) === mark.like) || null;
}
