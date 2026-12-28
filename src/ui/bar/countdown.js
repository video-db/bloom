// Record counts in on its own button: 3, 2, 1, a short chime, then the recording starts.
// Pressing it again stops the count; so does anything that hides the bar, until the start is
// sent. After that the button says "Starting…" until the recording begins, so it never flashes
// back to Record.
export const STARTING = -1;
let count = 0; // 3, 2, 1, then STARTING, then 0 again
let timer = 0;
let sent = false; // the start has gone to the recorder: too late to cancel
let before = ''; // the problem showing when the start was sent: not this start's refusal
let begunAt = 0; // when the count began (Date.now())

export const counting = () => count;
export const cancellable = () => !!count && !sent;
const problemKey = (problem) => (problem ? JSON.stringify(problem) : '');

// onTick: redraw. chime: play the chime, returning how long it sounds (0 for none).
// start: begin the recording. problem(): the problem showing now, if any.
export function countIn(onTick, { chime, start, problem = () => null, canRecord = () => true }) {
  if (count || !canRecord()) return;
  count = 3;
  sent = false;
  begunAt = Date.now();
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
      if (!canRecord()) return endCount(onTick);
      sent = true;
      before = problemKey(problem());
      start();
      // A start that is refused never changes the phase: the button comes back.
      timer = setTimeout(() => endCount(onTick), 3000);
    }, chime());
  };
  timer = setTimeout(next, 800);
}

// Called with each state's problem. A problem that arrives after the start was sent is that
// start's refusal: the count ends and the button comes back with the reason. One already
// showing (a stop that needs attention, say) is not: during the chime, or after the start,
// it must not end a count that is about to record. True when the count ended.
export function sawProblem(problem, onTick = () => {}) {
  if (count !== STARTING || !sent) return false;
  const now = problemKey(problem);
  if (!now) {
    before = ''; // cleared: the same words again would be a new refusal
    return false;
  }
  if (now === before) return false;
  endCount(onTick);
  return true;
}

// Stops the count. False when there is none, or the start has already been sent.
// notWithin: a press this soon (ms) after the count began is the same press as the one that
// began it (the second click of a double-click): it is taken, and the count goes on.
export function cancelCount(onTick, { notWithin = 0 } = {}) {
  if (!cancellable()) return false;
  if (Date.now() - begunAt < notWithin) return true;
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
