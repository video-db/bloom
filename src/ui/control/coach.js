// AI Assist mode's tip card, in its own small window above the recorder bar, always kept out
// of the recording. One tip at a time with its reason, a
// thin bar that empties while it stays, the live readings under it, and a line that says
// only the person sees it. Before the coach listens, or if it cannot, one quiet line.
import { esc, clock } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { paceRange, shortCheck } from '../shared/practice.js';

const SHOWN = 7; // seconds a tip stays, as the engine keeps it

// When this window first drew the tip showing now, so a redraw does not restart its bar.
let showing = { id: null, since: 0 };

function tags(c) {
  const r = c.readings || {};
  const [lo, hi] = paceRange(r.range);
  const list = [];
  if (Number.isFinite(r.pace))
    list.push([r.pace < lo || r.pace > hi ? 'warn' : '', `Pace ${r.pace}`]);
  const [word, count] = r.fillers?.top?.[0] || [];
  if (word) list.push(['warn', `“${esc(word)}” × ${count}`]);
  for (const k of c.checks || [])
    if (k.status === 'met')
      list.push([
        'ok',
        `${esc(shortCheck(k.label))} ✓${Number.isFinite(k.at) ? ` ${clock(k.at)}` : ''}`,
      ]);
  return list
    .map(([kind, text]) => `<span class="chip ${kind}">${text}</span>`)
    .join('');
}

export function coachCard(s) {
  const c = s.coach;
  if (!c || c.muted || !['live', 'connecting', 'unavailable'].includes(c.status)) {
    showing = { id: null, since: 0 };
    return '';
  }
  if (c.status !== 'live' || !c.tip) {
    showing = { id: null, since: 0 };
    return c.status !== 'live' && c.message
      ? `<div class="coach-card quiet" role="status">${esc(c.message)}</div>`
      : '';
  }
  if (showing.id !== c.tip.id) showing = { id: c.tip.id, since: Date.now() };
  const gone = Math.min(SHOWN, (Date.now() - showing.since) / 1000);
  const say = [c.tip.text, c.tip.reason].filter(Boolean).join('. ');
  return /* HTML */ `<div class="coach-card" role="status" data-say="${esc(say)}">
      <span class="coach-head"
        ><span class="coach-live"></span>Coach · ${clock(c.tip.at)}</span
      >
      <b class="coach-text">${esc(c.tip.text)}</b>
      <span class="coach-reason">${esc(c.tip.reason)}</span>
      <span class="coach-tags">${tags(c)}</span>
      <span class="coach-bar"
        ><i style="animation-duration:${SHOWN}s;animation-delay:-${gone.toFixed(2)}s"></i
      ></span>
    </div>
    <p class="coach-private">
      ${icon('private')}Only you see this · not in the video
    </p>`;
}
