// Turn into: a tab on the recording page that writes the recording up as a step-by-step guide,
// a bug report, a PR description, a message or a prompt for an AI agent, as Markdown made by
// VideoDB from what was said. A result is kept with the recording and opens again at once.
import { esc } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { withoutTranscript } from './transcript.js';
import { markdown } from './markdown.js';

export const KINDS = [
  { id: 'guide', glyph: 'steps', name: 'Step-by-step guide', hint: 'Numbered steps, each with its time.', writing: 'the step-by-step guide' },
  { id: 'bug', glyph: 'bug', name: 'Bug report', hint: 'What happened, steps to reproduce, the link.', writing: 'the bug report' },
  { id: 'pr', glyph: 'pr', name: 'PR description', hint: 'What changed and how to check it.', writing: 'the PR description' },
  { id: 'message', glyph: 'message', name: 'Message', hint: 'A short note for Slack or email.', writing: 'the message' },
  { id: 'agent', glyph: 'agent', name: 'Prompt for an AI agent', hint: 'Tasks with quotes and times.', writing: 'the prompt' },
];

const back = /* HTML */ `<button class="crumb" data-turn-back>
  ${icon('back')}<span>Turn into</span>
</button>`;

function list(r, signedIn) {
  const ready = !!r.transcript;
  return /* HTML */ `<p class="caption turn-intro">Write something from this recording.</p>
    <div class="turn-list">
      ${KINDS.map(
        (k) => /* HTML */ `<button class="turn" data-turn="${k.id}" ${ready ? '' : 'disabled'}>
          <span class="turn-ico">${icon(k.glyph)}</span><b>${k.name}</b><small>${k.hint}</small>
        </button>`,
      ).join('')}
    </div>
    ${ready ? '' : withoutTranscript(r, signedIn)}
    <p class="caption turn-foot">Made from what was said. Uses VideoDB credits.</p>`;
}

function result(r, kind) {
  const k = KINDS.find((item) => item.id === kind);
  const t = r.turns?.[kind];
  if (!t || t.status === 'working')
    return /* HTML */ `<div class="doc-bar">${back}</div>
      <p class="reading-empty" role="status">Writing ${k.writing}…</p>`;
  if (t.status === 'error')
    return /* HTML */ `<div class="doc-bar">${back}</div>
      <p class="reading-empty" role="alert">
        ${esc(t.message || 'VideoDB couldn’t write this.')}
        <button class="page-link" data-turn-again="${kind}">Try again</button>
      </p>`;
  return /* HTML */ `<div class="doc-bar">
      ${back}
      <button class="btn sm" data-turn-copy="${kind}" data-id="${esc(r.id)}">
        ${icon('copy')}<span>Copy</span></button
      ><button class="btn sm quiet" data-turn-again="${kind}">Make another</button>
    </div>
    <article class="doc" aria-label="${esc(k.name)}">${markdown(t.markdown)}</article>`;
}

// The tab's view: the five choices, or the one open (page.turn).
export const turnInto = (r, signedIn, s, page = {}) =>
  /* HTML */ `<section class="reading turn-into" aria-label="Turn into">
    ${page.turn && KINDS.some((k) => k.id === page.turn) ? result(r, page.turn) : list(r, signedIn)}
  </section>`;
