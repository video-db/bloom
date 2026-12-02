// The short chime as a recording starts, made here rather than from a sound file: two soft
// notes, a fifth apart, that fade out. Settings ▸ "Chime when recording starts" turns it off.
// How long it sounds; a recording starts once it has ended.
export const CHIME_MS = 560;

export function chime() {
  try {
    const context = new AudioContext();
    const now = context.currentTime;
    [
      [659.25, 0],
      [987.77, 0.11],
    ].forEach(([frequency, at]) => {
      const tone = context.createOscillator();
      const level = context.createGain();
      tone.type = 'sine';
      tone.frequency.value = frequency;
      level.gain.setValueAtTime(0.0001, now + at);
      level.gain.exponentialRampToValueAtTime(0.16, now + at + 0.015);
      level.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.42);
      tone.connect(level).connect(context.destination);
      tone.start(now + at);
      tone.stop(now + at + 0.45);
    });
    setTimeout(() => context.close().catch(() => {}), CHIME_MS + 240);
  } catch {
    // no audio output: the count-in alone says it has started
  }
}
