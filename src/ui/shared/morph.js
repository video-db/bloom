// Updates a live element to match new markup, changing only what differs. The recorder bar
// redraws on every state change; replacing its whole markup restarted its animations and
// blanked its microphone level for a frame, which showed as flicker.
// Kept as they are: inline styles (set by code, never by markup) and the classes that run an
// animation or mark the pointer, so a redraw does not cut either.
const KEEP = new Set(['enter', 'has-glide', 'closing', 'is-hover']);

function syncAttributes(from, to) {
  for (const { name } of [...from.attributes])
    if (name !== 'style' && !to.hasAttribute(name)) from.removeAttribute(name);
  for (const { name, value } of [...to.attributes]) {
    if (name === 'style') continue;
    if (name === 'class') {
      // Only while it is still the same thing (its first class), not whatever took its place.
      const same = from.classList[0] === to.classList[0];
      const kept = same ? [...from.classList].filter((c) => KEEP.has(c)) : [];
      const next = [...new Set([...to.classList, ...kept])].join(' ');
      if (from.getAttribute('class') !== next) from.setAttribute('class', next);
    } else if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  }
}

function same(a, b) {
  return a.nodeType === b.nodeType && a.nodeName === b.nodeName;
}

function morphNode(from, to) {
  if (from.nodeType === Node.TEXT_NODE || from.nodeType === Node.COMMENT_NODE) {
    if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue;
    return;
  }
  syncAttributes(from, to);
  morphChildren(from, to);
}

// The same element in both, by its kind and its first class.
const kin = (a, b) =>
  a.nodeType === Node.ELEMENT_NODE && same(a, b) && !!a.classList[0] && a.classList[0] === b.classList[0];

// from: a live element; to: the element (or fragment) whose children it is to match.
export function morphChildren(from, to) {
  const next = [...to.childNodes];
  next.forEach((child, index) => {
    let current = from.childNodes[index];
    if (current && !same(current, child)) {
      // Something before an element that stays went or came (the ⋮ menu folding away above a
      // note being written, a notice appearing above it): that is taken out or put in, so the
      // element that stays is kept, not replaced. Replaced, it would lose the keyboard and
      // whatever was being typed into it.
      const kept = [...from.childNodes].slice(index + 1).find((node) => kin(node, child));
      if (kept) {
        while (from.childNodes[index] !== kept) from.childNodes[index].remove();
        current = kept;
      } else if (next.slice(index + 1).some((node) => kin(current, node))) {
        from.insertBefore(child, current);
        return;
      }
    }
    if (!current) from.appendChild(child);
    else if (same(current, child)) morphNode(current, child);
    else from.replaceChild(child, current);
  });
  while (from.childNodes.length > next.length) from.lastChild.remove();
}

// root: the element whose children are brought in line with `html`.
export function morph(root, html) {
  // What motion inserts is drawn again after every render, so it is cleared first.
  root.querySelectorAll('.glide').forEach((el) => el.remove());
  const template = document.createElement('template');
  template.innerHTML = html;
  morphChildren(root, template.content);
}
