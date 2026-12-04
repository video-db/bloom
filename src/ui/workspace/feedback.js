// The Feedback tab of a practice recording: how the take did against its goal, in words, each
// check with what happened and when (every time jumps the video), pace across the recording
// against the goal's range, filler words and length, and Record another take with the same
// goal. Also the check moments drawn under the timeline while the tab is open.
import { esc, clock } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { checkMark, paceRange, shortCheck } from '../shared/practice.js';

// Which take with this goal the recording is, counting from the oldest; 0 when it is the only one.
function takeNumber(s, r) {
  const takes = (s?.recordings || [])
    .filter((x) => x.practice?.goal === r.practice.goal)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  return takes.length > 1 ? takes.findIndex((x) => x.id === r.id) + 1 : 0;
}

// While another recording is being made, the next take waits for it.
const busy = (s) =>
  ['starting', 'recording', 'paused', 'stopping', 'stopped'].includes(s?.phase);

// A ring that fills with the share of checks met.
function ring(met, total) {
  const share = total ? met / total : 0;
  const around = 2 * Math.PI * 15;
  return /* HTML */ `<svg class="feedback-ring" viewBox="0 0 36 36" aria-hidden="true">
    <circle cx="18" cy="18" r="15" />
    <circle
      class="feedback-ring-met"
      cx="18"
      cy="18"
      r="15"
      stroke-dasharray="${(share * around).toFixed(1)} ${around.toFixed(1)}"
      transform="rotate(-90 18 18)"
    />
  </svg>`;
}

const check = (c) =>
  /* HTML */ `<div class="feedback-check">
    ${checkMark(c.status)}<span
      >${esc(c.detail || c.label)}${c.quote ? `: “${esc(c.quote)}”` : ''}</span
    >${
      Number.isFinite(c.at)
        ? `<button class="ts" data-seek="${c.at}" title="Play from ${clock(c.at)}">${clock(c.at)}</button>`
        : ''
    }
  </div>`;

// Pace across the recording as a line, with the goal's range shaded behind it.
function paceChart(pace, length) {
  const points = (pace?.series || []).filter((p) => Number.isFinite(p.wpm));
  if (points.length < 2) return '';
  const [lo, hi] = paceRange(pace.range);
  const values = points.map((p) => p.wpm);
  const top = Math.max(hi + 20, ...values),
    bottom = Math.max(0, Math.min(lo - 20, ...values));
  const end = Math.max(length || 0, points.at(-1).at, 1);
  const x = (at) => ((at / end) * 300).toFixed(1);
  const y = (wpm) => (((top - wpm) / (top - bottom)) * 58).toFixed(1);
  return /* HTML */ `<div class="feedback-chart">
    <div class="feedback-chart-head">
      <span>Pace, words a minute</span><span>goal ${lo}–${hi}</span>
    </div>
    <svg
      viewBox="0 0 300 58"
      preserveAspectRatio="none"
      role="img"
      aria-label="Pace across the recording${pace.average ? `, ${pace.average} words a minute on average` : ''}"
    >
      <rect
        class="feedback-chart-range"
        x="0"
        y="${y(hi)}"
        width="300"
        height="${(y(lo) - y(hi)).toFixed(1)}"
      />
      <polyline
        class="feedback-chart-line"
        points="${points.map((p) => `${x(p.at)},${y(p.wpm)}`).join(' ')}"
      />
    </svg>
  </div>`;
}

// Filler words and length, as the panel shows them while recording.
function totals(f) {
  const fillers = f.fillers || { total: 0, top: [] };
  const length = f.length || {};
  return /* HTML */ `<div class="feedback-totals">
    <div>
      <span class="label">Filler words</span
      ><b>${fillers.total}</b
      ><small
        >${esc(fillers.top.map(([w, n]) => `${w} ${n}`).join(', ') || 'none')}</small
      >
    </div>
    <div>
      <span class="label">Length</span><b>${clock(length.seconds || 0)}</b
      ><small
        >${Number.isFinite(length.target) ? `of ${clock(length.target)}` : 'no target'}</small
      >
    </div>
  </div>`;
}

export function feedback(r, _signedIn, s) {
  const f = r.feedback;
  const goal = r.practice.goal;
  const take = takeNumber(s, r);
  const again = /* HTML */ `<button
    class="btn take-again"
    data-command="recordAnotherTake"
    data-id="${esc(r.id)}"
    ${busy(s) ? 'disabled' : ''}
  >
    ${icon('retake')} Record another take
  </button>`;
  if (!f || f.status === 'pending')
    return /* HTML */ `<section class="reading" aria-label="Feedback">
      <p class="reading-empty" role="status">
        Going through this take against your goal…
      </p>
    </section>`;
  if (f.status === 'failed')
    return /* HTML */ `<section class="reading" aria-label="Feedback">
      <p class="reading-empty">Feedback couldn’t be made for this take.</p>
      ${again}
    </section>`;
  return /* HTML */ `<section class="reading feedback" aria-label="Feedback">
    <div class="feedback-score">
      ${ring(f.met, f.total)}
      <div>
        <b>${f.met} of ${f.total} ${f.total === 1 ? 'goal' : 'goals'} met</b>
        <small title="${esc(goal)}"
          >${esc(goal)}${take ? ` · take ${take}` : ''}</small
        >
      </div>
    </div>
    ${
      f.checks?.length
        ? `<div class="feedback-checks">${f.checks.map(check).join('')}</div>`
        : ''
    }
    ${paceChart(f.pace, f.length?.seconds)}${totals(f)}${again}
  </section>`;
}

// The checks' moments under the timeline, while the Feedback tab is open. A name too close to
// the one before it is left to the tooltip, so names never run into each other.
export function checkMoments(r) {
  const f = r.feedback;
  if (f?.status !== 'ready') return '';
  const end = Math.max(r.duration || 0, f.length?.seconds || 0, 1);
  const list = (f.checks || [])
    .filter((c) => Number.isFinite(c.at))
    .map((c) => ({ ...c, left: Math.min(100, (c.at / end) * 100) }))
    .sort((a, b) => a.left - b.left);
  if (!list.length) return '';
  let named = -Infinity;
  return /* HTML */ `<div class="tl-checks" aria-label="Goal checks">
    ${list
      .map((c) => {
        const name = c.left - named >= 18;
        if (name) named = c.left;
        const edge = c.left > 88 ? 'end' : c.left < 12 ? 'start' : '';
        return /* HTML */ `<button
          class="tl-check ${c.status} ${edge}"
          style="left:${c.left}%"
          data-at="${c.at}"
          title="${esc(c.label)} · ${clock(c.at)}"
          aria-label="${esc(c.label)} · ${clock(c.at)}"
        >
          ${name ? esc(shortCheck(c.label)) : ''}
        </button>`;
      })
      .join('')}
  </div>`;
}
