// A note can be on its way across the bridge when the next recording starts.
// Only sessions that actually began can receive one, never a Start placeholder.
function createMarks() {
  let latest = null;
  let previous = null;
  return {
    started(sessionId) {
      previous = latest;
      latest = sessionId;
    },
    add(state, { sessionId, at, text = '', markId }, fallback) {
      const live = ['recording', 'paused'].includes(state.phase);
      if (sessionId === undefined && !live) return;
      const target = sessionId ?? state.sessionId;
      if (!target || (target !== latest && target !== previous)) return;
      const current = target === state.sessionId;
      const record = state.recordings.find((r) => r.sessionId === target);
      if (!current && !record) return;
      const elapsed = current ? state.elapsed : record.duration;
      // Playback can report a different duration. Keep the bar's original time after Stop.
      const when = at === undefined ? elapsed : current && live ? Math.min(at, elapsed) : at;
      const marks = [...(record?.marks ?? state.marks), { at: when, text: text.trim() || fallback }]
        .sort((a, b) => a.at - b.at);
      const patch = {
        ...(current ? { marks } : {}),
        ...(markId ? { lastMarkId: markId } : {}),
      };
      return { record, marks, patch };
    },
  };
}

module.exports = { createMarks };
