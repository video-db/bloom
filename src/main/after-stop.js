// What happens after Stop, as Settings › When a recording finishes says: the corner card
// (card-window.js, which follows the state by itself once shown), the link copied the moment
// it exists, or the recording opened in the main window. It follows the recording that was stopped by its id, so starting the next
// recording while this one is processed changes nothing.

// The recording a Stop has just finished capturing, or null. A take continues another
// recording and is joined to it, so it is not a recording of its own here.
function justStopped(before, state) {
  if (before?.phase !== 'stopping' || !['saving', 'finished'].includes(state.phase))
    return null;
  const record = state.recordings.find((r) => r.sessionId === state.sessionId);
  return record && !record.takeOf ? record : null;
}

function createAfterStop({ prefs, openRecording, copyLink, card = null }) {
  let before = null; // the state seen last
  let waitingToCopy = null; // the id whose link is copied once it exists

  function observe(state) {
    const stopped = justStopped(before, state);
    before = state;
    // Setup's own recording is not one to act on.
    if (stopped && prefs.all().onboardingComplete) {
      const choice = prefs.all().whenFinished;
      waitingToCopy = choice === 'copy' ? stopped.id : null;
      if (choice === 'open') openRecording(stopped.id);
      if (choice === 'card') card?.show(stopped.id);
    }
    if (waitingToCopy) {
      const record = state.recordings.find((r) => r.id === waitingToCopy);
      if (!record) waitingToCopy = null;
      else if (record.status === 'ready' && record.playerUrl) {
        waitingToCopy = null;
        copyLink(record.id);
      }
    }
  }

  return { observe };
}

module.exports = { createAfterStop, justStopped };
