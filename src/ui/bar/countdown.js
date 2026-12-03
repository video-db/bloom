// Record counts in on its own button: 3, 2, 1, a short chime, then the recording starts.
// Pressing it again stops the count; so does anything that hides the bar, until the start is
// sent. After that the
// button says "Starting…" until the recording begins, so it never flashes back to Record.
export const STARTING = -1;
let count = 0; // 3, 2, 1, then STARTING, then 0 again
let timer = 0;
let sent = false; // the start has gone to the recorder: too late to cancel

export const counting = () => count;

// onTick: redraw. chime: play the chime, returning how long it sounds (0 for none).
// start: begin the recording.
export function countIn(onTick, { chime, start }) {
  if (count) return;
  count = 3;
  sent = false;
  onTick();
  // One timer at a time, each setting the next, so stopping is always one clearTimeout.
  const next = () => {
    count -= 1;
    if (count > 0) {
      onTick();
      timer = setTimeout(next, 800);
      return;
    }
    count = STARTING;
    onTick();
    // The chime ends before the recording begins, so it is not in the recording.
    timer = setTimeout(() => {
      sent = true;
      start();
      // A start that is refused never changes the phase: the button comes back.
      timer = setTimeout(() => endCount(onTick), 3000);
    }, chime());
  };
  timer = setTimeout(next, 800);
}

// Stops the count. False when there is none, or the start has already been sent.
export function cancelCount(onTick) {
  if (!count || sent) return false;
  endCount(onTick);
  return true;
}

// The recording began, or the bar went: nothing is counting any more.
export function endCount(onTick = () => {}) {
  if (!count) return;
  clearTimeout(timer);
  count = 0;
  onTick();
}
