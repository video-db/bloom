// The recorder bar's tooltips: a few words in a small pill above a button (below it when the bar
// is at the top of the screen), after a short pause, fading in. The system's own tooltip is
// slow and plain, and does not follow a window that lets clicks through. The pill lives outside
// the page's root, so redrawing the bar never touches it.
const WAIT_MS = 450; // how long the pointer rests on a button before it is named
let pill = null;
let timer = 0;
let shownFor = null;

function make() {
  pill = document.createElement('div');
  pill.className = 'rb-tooltip';
  pill.setAttribute('role', 'tooltip');
  document.body.append(pill);
}

function place(button) {
  const box = button.getBoundingClientRect();
  pill.textContent = button.dataset.tip;
  const width = pill.offsetWidth;
  const height = pill.offsetHeight;
  const above = box.top - height - 8 >= 0;
  pill.style.left = `${Math.round(Math.max(4, box.left + box.width / 2 - width / 2))}px`;
  pill.style.top = `${Math.round(above ? box.top - height - 8 : box.bottom + 8)}px`;
  pill.dataset.side = above ? 'above' : 'below';
}

// The button under the pointer, or null when it is on none.
export function tooltipFor(button) {
  if (!button?.dataset?.tip || button.closest('.gone')) button = null;
  if (button === shownFor) return;
  clearTimeout(timer);
  // Moving from one button to the next names it at once: the person is reading the bar.
  const moving = !!shownFor && !!button;
  shownFor = button;
  if (!pill) make();
  if (!button) {
    pill.classList.remove('on');
    return;
  }
  const show = () => {
    if (shownFor !== button || !button.isConnected) return;
    place(button);
    pill.classList.add('on');
  };
  if (moving) show();
  else timer = setTimeout(show, WAIT_MS);
}
