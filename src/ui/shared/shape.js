// What a window's drawing depends on, as a string: a state with the same key draws the same
// page, so nothing is redrawn. The recording's clock is updated in place ([data-clock]), and
// each surface leaves out what it does not draw. AI Assist's live readings change every 2 s
// during a take: the main window and the recorder bar never show them, the tray panel puts them
// in place (readingsKey), and the tip card, which shows nothing else, is drawn again.
export function shapeKey(surface, s, around = {}) {
  if (surface === 'coach') return JSON.stringify({ coach: s.coach ?? null, ...around });
  const coach = s.coach?.readings ? { ...s.coach, readings: null } : s.coach;
  return JSON.stringify({ ...s, elapsed: 0, coach, ...around });
}

// The live readings the tray panel shows, apart from the rest of its page.
export const readingsKey = (s) => JSON.stringify(s.coach?.readings ?? null);
