// The floating recording control: a small capsule of round buttons, on the left edge like
// Loom's. Stop with the running time, pause or resume, mark, the coach in a practice
// recording, each sound source on its own, and hiding the window when a window is being
// recorded.
import { clock } from '../shared/dom.js';
import { icon } from '../shared/icons.js';

const round = ({ command, label, glyph, attrs = '', off = false, kind = '' }) =>
  /* HTML */ `<button
    class="fb nodrag ${kind} ${off ? 'off' : ''}"
    data-command="${command}"
    ${attrs}
    aria-label="${label}"
    title="${label}"
  >
    ${icon(glyph)}${off ? '<span class="fb-slash"></span>' : ''}
  </button>`;

const mute = (s, key, glyph, name) =>
  s.sources[key]
    ? round({
        command: 'setMuted',
        attrs: `data-key="${key}" data-value="${!s.muted[key]}"`,
        label: s.muted[key] ? `Unmute ${name}` : `Mute ${name}`,
        glyph,
        off: s.muted[key],
      })
    : '';

// Practice mode's Coach button. Beside the control it shows the last tip again, mutes tips
// while one is showing, and turns them back on; with tips in the panel it opens the panel.
// A dot says a tip has arrived. None when tips would be in the video.
function coach(s) {
  const c = s.coach;
  if (!c || c.status === 'hidden') return '';
  const inPanel = s.prefs?.practiceTips === 'panel';
  const [action, label] = inPanel
    ? ['data-ui="show-panel"', 'Open the coach']
    : c.muted
      ? ['data-command="muteCoach" data-flag="false"', 'Turn tips back on']
      : c.tip
        ? ['data-command="muteCoach" data-flag="true"', 'Mute tips for this recording']
        : ['data-command="showLastTip"', c.tips?.length ? 'Show the last tip' : 'No tips yet'];
  const idle = !inPanel && !c.muted && !c.tip && !c.tips?.length;
  return /* HTML */ `<button
    class="fb nodrag coach ${c.fresh ? 'fresh' : ''} ${c.muted ? 'off' : ''}"
    ${action}
    ${!inPanel && (idle || c.status !== 'live') ? 'disabled' : ''}
    aria-label="${label}"
    title="${label}"
  >
    ${icon('coach')}${c.muted ? '<span class="fb-slash"></span>' : ''}${
      c.fresh ? '<span class="fb-dot"></span>' : ''
    }
  </button>`;
}

export function control(s) {
  const paused = s.phase === 'paused';
  return /* HTML */ `<div class="float drag ${paused ? 'paused' : ''}">
    ${round({ command: 'stop', label: 'Stop recording', glyph: 'stop', kind: 'stop' })}
    <span class="float-time" data-clock aria-label="Recorded so far"
      >${clock(s.elapsed)}</span
    >
    ${round(
      paused
        ? { command: 'resume', label: 'Resume', glyph: 'play' }
        : { command: 'pause', label: 'Pause', glyph: 'pause' },
    )}
    ${round({ command: 'mark', label: 'Mark this moment', glyph: 'mark' })}${coach(s)}
    ${mute(s, 'mic', 'microphone', 'microphone')}${mute(
      s,
      'systemAudio',
      'audio',
      'system audio',
    )}
    ${
      s.sources.window
        ? round({
            command: 'setWindowHidden',
            attrs: `data-flag="${!s.windowHidden}"`,
            label: s.windowHidden ? 'Show window' : 'Hide window',
            glyph: 'window',
            off: s.windowHidden,
          })
        : ''
    }
  </div>`;
}
