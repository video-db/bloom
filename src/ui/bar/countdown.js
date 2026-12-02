// Record counts in on its own button, 3, 2, 1, then chimes and starts, as Loom does. Pressing
// it again, or Esc, during the count stops it. Once the count is done the button says
// "Starting…" until the recording begins, so it never flashes back to Record.
export const STARTING = -1;
let count = 0; // 3, 2, 1, then STARTING, then 0 again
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
    count = STARTING;
    onTick();
    onDone();
    // A start that is refused never changes the phase: the button comes back.
    timer = setTimeout(() => endCount(onTick), 3000);
  }, 800);
}

// Stops a count that is still counting. False when there was none, or it had already started.
export function cancelCount(onTick) {
  if (count <= 0) return false;
  endCount(onTick);
  return true;
}

// The recording began, or the bar went: nothing is counting any more.
export function endCount(onTick = () => {}) {
  if (!count) return;
  clearInterval(timer);
  clearTimeout(timer);
  count = 0;
  onTick();
}
