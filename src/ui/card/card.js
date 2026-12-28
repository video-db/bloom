// The corner card after Stop, in its own small window (main/card-window.js): the recording's
// picture with its length and a close button, its title, how far processing is, and Copy link,
// Open, Make and ⋯ › Delete…. Its buttons are said to main as { action }; main does the rest.
import { esc, clock } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { stageLine, stage, progressBar } from '../shared/stage.js';

function copyButton(c) {
  if (c.copied)
    return `<button class="btn done" data-card="copy">${icon('check')}Link copied</button>`;
  if (c.ready) return '<button class="btn pri" data-card="copy">Copy link</button>';
  // Pressed while processing, it copies the moment the link exists.
  return `<button class="btn wait ${c.armed ? 'armed' : ''}" data-card="copy" aria-pressed="${c.armed}">Copy when ready</button>`;
}

function status(c) {
  if (c.ready)
    return '<span class="cc-status" role="status"><span class="dot"></span>Ready to play</span>';
  const s = stage(c);
  // Said when the stage changes, not at every percent (the bar carries the percent).
  return /* HTML */ `<span class="cc-status" role="status" data-say="${esc(s.label)}"
      ><span class="dot busy"></span>${esc(stageLine(c))}</span
    >${progressBar(s.progress)}`;
}

export function cornerCard(state) {
  const c = state?.card;
  if (!c) return '';
  return /* HTML */ `<section class="cc" aria-label="Recording finished">
    <div class="shot cc-shot ${c.ready ? '' : 'busy'}">
      ${c.picture ? `<img src="${esc(c.picture)}" alt="" referrerpolicy="no-referrer" />` : ''}
      <button class="cc-x" data-card="close" aria-label="Close" title="Close">
        ${icon('close')}
      </button>
      ${c.duration ? `<span class="cc-dur">${clock(c.duration)}</span>` : ''}
    </div>
    <div class="cc-copy"><b title="${esc(c.title)}">${esc(c.title)}</b>${status(c)}</div>
    <div class="cc-actions">
      ${copyButton(c)}<button class="btn" data-card="open">Open</button
      ><button class="btn" data-card="make" ${c.ready ? '' : 'disabled'}>Make</button>
      <details class="cc-more" data-keep="cc-more">
        <summary aria-label="More" title="More">${icon('more')}</summary>
        <div class="cc-menu">
          <button class="destructive" data-card="delete" ${c.videoId ? '' : 'disabled'}>
            ${icon('trash')}Delete…
          </button>
        </div>
      </details>
    </div>
  </section>`;
}
