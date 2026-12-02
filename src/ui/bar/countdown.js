// Record counts in on its own button, 3, 2, 1, then chimes and starts, as Loom does. Pressing
// it again, or Esc, during the count stops it.
let count = 0;
let timer = 0;

export const counting = () => count;

// onTick: redraw. onDone: start the recording.
export function countIn(onTick, onDone) {
  if (count) return;
  count = 3;
  onTick();
  timer = setInterval(() => {
    count -= 1;
    if (count > 0) return onTick();
    clearInterval(timer);
    onDone();
    onTick();
  }, 800);
}

export function cancelCount(onTick) {
  if (!count) return false;
  clearInterval(timer);
  count = 0;
  onTick();
  return true;
}
