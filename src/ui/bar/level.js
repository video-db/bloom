// The microphone's live level in the recorder bar, so a person sees the mic hears them before
// they start. It listens only while the bar is on screen with the mic on, between recordings,
// and lets go of the microphone before the recorder is asked to start (the count-in stops it).
// Nothing is recorded or sent.
let stream = null;
let context = null;
let frame = 0;
let name = ''; // the system's default microphone, as the system names it
let opening = null;

export const micName = () => name;

const reduced = () =>
  globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function draw(analyser, data) {
  analyser.getByteTimeDomainData(data);
  let sum = 0;
  for (const value of data) {
    const v = (value - 128) / 128;
    sum += v * v;
  }
  // Speech sits far below full scale; a square root and a gain make it fill the bars.
  const level = Math.min(1, Math.sqrt(sum / data.length) * 5.5);
  // The level shows inside the microphone's button, as a fill that rises with the voice.
  for (const button of document.querySelectorAll('.rb.mic'))
    button.style.setProperty('--level', level.toFixed(2));
  frame = requestAnimationFrame(() => draw(analyser, data));
}

// onName: called once the microphone's name is known, so the bar can show it.
export async function listen(onName = () => {}) {
  // With reduced motion there is no level to show, so the microphone is not opened at all.
  if (stream || opening || reduced()) return;
  opening = (async () => {
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      if (!opening) {
        media.getTracks().forEach((t) => t.stop()); // let go while it was opening
        return;
      }
      stream = media;
      const label = media.getAudioTracks()[0]?.label || '';
      // "Default - MacBook Air Microphone (Built-in)" reads as "MacBook Air Microphone".
      const clean = label
        .replace(/^Default\s*-\s*/i, '')
        .replace(/\s*\((Built-in|[0-9a-f]{4}:[0-9a-f]{4})\)\s*$/i, '')
        .trim();
      if (clean && clean !== name) {
        name = clean;
        onName();
      }
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      context.createMediaStreamSource(media).connect(analyser);
      draw(analyser, new Uint8Array(analyser.fftSize));
    } catch {
      // No microphone or no permission: the bar shows "Microphone" and no level.
    } finally {
      opening = null;
    }
  })();
  return opening;
}

export function stop() {
  opening = null;
  cancelAnimationFrame(frame);
  frame = 0;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  context?.close().catch(() => {});
  context = null;
  for (const button of document.querySelectorAll('.rb.mic'))
    button.style.removeProperty('--level');
}
