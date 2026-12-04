// A short dark note at the foot of the window that says what just happened ("Copied for AI ·
// paste into any assistant") and goes by itself. It sits outside the page, so a redraw keeps it.
import { esc } from './dom.js';
import { icon } from './icons.js';

let current = null;

export function toast(said, then = '', ms = 3200) {
  current?.remove();
  const note = document.createElement('div');
  note.className = 'toast';
  note.setAttribute('role', 'status');
  note.innerHTML = `${icon('check')}${esc(said)}${then ? `<span>· ${esc(then)}</span>` : ''}`;
  document.body.append(note);
  current = note;
  setTimeout(() => {
    note.classList.add('going');
    setTimeout(() => note.remove(), 200);
  }, ms);
}
