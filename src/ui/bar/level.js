// The microphone's live level in the recorder bar, so a person sees the mic hears them before
// they start. It listens only while the bar is on screen with the mic on, and lets go of the
// microphone the moment the bar hides, before the recorder opens it. Nothing is recorded or sent.
let stream = null;
let context = null;
let frame = 0;
let name = ''; // the system's default microphone, as the system names it
let opening = null;

export const micName = () => name;

// Four bars whose heights follow the level; drawn by the bar, moved here without a redraw.
export const levelBars = () =>
  '<span class="rb-level" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';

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
  for (const bars of document.querySelectorAll('.rb.on .rb-level')) {
    bars.classList.toggle('live', level > 0.04);
    [...bars.children].forEach((bar, index) => {
      const lit = Math.max(0.18, Math.min(1, level * 1.6 - index * 0.22));
      bar.style.transform = `scaleY(${lit.toFixed(2)})`;
    });
  }
  frame = requestAnimationFrame(() => draw(analyser, data));
}

// onName: called once the microphone's name is known, so the bar can show it.
export async function listen(onName = () => {}) {
  if (stream || opening) return;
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
      if (reduced()) return; // the bars stay still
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
}
