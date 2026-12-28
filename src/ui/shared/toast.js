// A short dark note at the foot of the window that says what just happened ("Copied for AI ·
// paste into any assistant") and goes by itself. It sits outside the page, so a redraw keeps it.
// Screen readers hear it from the page's announcer (announce.js): a region added with its
// words already in it is often not read.
import { esc } from './dom.js';
import { icon } from './icons.js';
import { announce } from './announce.js';

let current = null;
let timers = [];

export function toast(said, then = '', ms = 3200) {
  current?.remove();
  // A note replaced by a newer one takes its timers with it.
  for (const timer of timers) clearTimeout(timer);
  const note = document.createElement('div');
  note.className = 'toast';
  note.innerHTML = `${icon('check')}${esc(said)}${then ? `<span>· ${esc(then)}</span>` : ''}`;
  document.body.append(note);
  current = note;
  announce(then ? `${said} · ${then}` : said);
  timers = [
    setTimeout(() => {
      note.classList.add('going');
      timers = [setTimeout(() => note.remove(), 200)];
    }, ms),
  ];
}
