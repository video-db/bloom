// One recording in focus, in one of two modes. Watch: the video is the main thing, with its
// playbar and a timeline of chapters and marks under it; the summary, transcript and marks
// are a column beside it, and every time in them jumps the video. Make: the same video and
// timeline, with lanes showing what would change and a panel of choices beside them.
import { esc, clock, button, keys } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { meta, status } from './format.js';
import { stage, progressBar } from '../shared/stage.js';
import { transcript } from './transcript.js';
import { summary } from './summary.js';
import { timeline } from './timeline.js';
import { playingRow, playingVersion, timed, working } from './versions.js';
import { lanes, makePanel, cutsFor, chosen, titlePreview } from './make.js';
import { playerLook, captionPreview, cropEditor } from './make-look.js';
import { focusOverlay, focusTools } from './make-focus.js';
import { widthFor } from './make-split.js';
import { feedback, checkMoments } from './feedback.js';
import { turnInto } from './turn-into.js';

// What can be done with a recording, as tabs. Adding one is an entry here and its view;
// `when` limits a tab to the recordings it is for.
export const TABS = [
  { id: 'summary', label: 'Summary', view: summary },
  { id: 'transcript', label: 'Transcript', view: transcript },
  { id: 'marks', label: 'Notes', view: marks },
  { id: 'feedback', label: 'Feedback', view: feedback, when: (r) => !!r.practice },
  { id: 'turn', label: 'Turn into', view: turnInto, when: (r) => !r.readOnly },
];
const tabsFor = (r) => TABS.filter((t) => !t.when || t.when(r));
const tabs = (r, current) =>
  /* HTML */ `<div class="tabs" role="tablist">
    ${tabsFor(r).map(
      (t) =>
        `<button role="tab" class="tab ${t.id === current ? 'on' : ''}" aria-selected="${t.id === current}" id="tab-${t.id}" aria-controls="tab-panel" tabindex="${t.id === current ? 0 : -1}" data-tab="${t.id}">${t.label}</button>`,
    ).join('')}
  </div>`;

// Watch or Make. Only Record.md's own recordings can be made into something.
const modes = (page) =>
  /* HTML */ `<span class="seg" role="group" aria-label="Watch or make">
    ${['watch', 'make']
      .map(
        (m) =>
          `<button class="${page.mode === m ? 'on' : ''}" aria-pressed="${page.mode === m}" data-mode="${m}">${m === 'watch' ? 'Watch' : 'Make'}</button>`,
      )
      .join('')}
  </span>`;

// Copy link copies what is playing: the original, or the version being watched.
// cls: the page's own header row, or 'bar-head' when it sits in the title bar (Make).
const head = (s, r, page, cls = 'page-head watch-head') => {
  const version = playingVersion(r, page);
  const ready = version
    ? !!version.playerUrl
    : r.playerUrl && r.status === 'ready';
  return /* HTML */ `<header class="${cls}">
    ${back(s)}
    <h1 title="${esc(r.title)}">${esc(r.title)}</h1>
    <span class="caption"
      >${esc([meta(r), status(r)].filter(Boolean).join(' · '))}</span
    >
    <span class="grow"></span>
    ${r.readOnly ? '' : modes(page)}
    <button
      class="btn"
      data-ui="copy-link"
      data-id="${esc(r.id)}"
      ${version ? `data-version="${esc(version.id)}"` : ''}
      ${ready ? '' : 'disabled'}
    >
      Copy link
    </button>
    ${askAI(r)}
    ${r.readOnly ? '' : menu(r)}
  </header>`;
};

// Ask AI: open Claude or ChatGPT with what to ask on the clipboard, or copy the recording
// for any AI. Only a ready recording has the IDs an AI needs.
const askAI = (r) => {
  const ready = r.status === 'ready' && !!r.videoId;
  const label = `${icon('coach')}<span>Ask AI</span>${icon('down')}`;
  // Off until then, but reached by the keyboard, so the reason can be read (actions.js).
  if (!ready)
    return `<button class="btn ask-ai-off" aria-disabled="true" aria-describedby="ask-ai-why" title="Ready once the recording is processed">${label}</button><span id="ask-ai-why" class="sr-only">Ready once the recording is processed</span>`;
  const item = (app, glyph, name, hint) =>
    /* HTML */ `<button data-ask="${app}" data-id="${esc(r.id)}">
      ${icon(glyph)}<b>${name}</b><small>${hint}</small>
    </button>`;
  return /* HTML */ `<details class="ask-ai" data-keep="ask-ai">
    <summary class="btn" aria-label="Ask AI">${label}</summary>
    <div>
      ${item('claude', 'chat', 'Ask Claude', 'Opens Claude with this recording')}
      ${item('chatgpt', 'chat', 'Ask ChatGPT', 'Opens ChatGPT with this recording')}
      <hr />
      ${item('copy', 'copy', 'Copy for AI', 'Summary, timed transcript, link and IDs')}
    </div>
  </details>`;
};

// Changes to a recording. Not offered for a video from another collection.
const menu = (r) =>
  /* HTML */ `<details class="record-menu">
    <summary aria-label="Recording actions" title="Recording actions">
      •••
    </summary>
    <div>
      <button
        data-dialog="rename"
        data-id="${esc(r.id)}"
        ${r.pendingOperation ? 'disabled' : ''}
      >
        Rename
      </button>
      <button
        data-ui="download"
        data-id="${esc(r.id)}"
        ${r.status !== 'ready' ? 'disabled' : ''}
      >
        Download
      </button>
      <button
        data-ask="copy"
        data-id="${esc(r.id)}"
        ${r.status === 'ready' && r.videoId ? '' : 'disabled'}
      >
        Copy for AI
      </button>
      <button
        class="destructive"
        data-dialog="delete"
        data-id="${esc(r.id)}"
        ${!r.videoId || r.pendingOperation ? 'disabled' : ''}
      >
        Delete…
      </button>
    </div>
  </details>`;

const notices = (r) =>
  `${
    r.pendingOperation
      ? /* HTML */ `<div class="processing-banner" role="status">
          <div><b>Checking the ${esc(r.pendingOperation)}…</b></div>
          ${button('reconcileRecording', 'Check result', `data-id="${esc(r.id)}"`)}
        </div>`
      : ''
  }${progressBar(stage(r).progress)}`;

// The person's notes on moments of the recording, as their own tab. A function, so TABS above
// can name it. (Called marks in the code and the data.)
function marks(r) {
  return /* HTML */ `<section class="reading" aria-label="Your notes">
    ${
      r.marks
        .map(
          (m) =>
            /* HTML */ `<button class="mark-row" data-seek="${m.at}">
              <span class="ts">${clock(m.at)}</span
              ><span>${esc(m.text || 'Note')}</span>
            </button>`,
        )
        .join('') ||
      `<p class="reading-empty">No notes. While recording, press ${keys.mark} or choose ⋮ › Add a note.</p>`
    }
  </section>`;
}

// The video with its own playbar: play, the time, speed and full screen.
// playing: { streamUrl, duration } of the original or of a version. over: markup drawn
// on top of the picture (Make's previews). look: Make's frame and crop.
const player = (playing, over = '', look = {}) =>
  playing.streamUrl
    ? /* HTML */ `<div class="player ${look.cls || ''}" style="${look.player || ''}">
          <video
            preload="metadata"
            data-player
            aria-label="Recorded video"
            style="${look.video || ''}"
          ></video>
          ${over}
          <div class="player-bar">
            <button data-player-toggle aria-label="Play">
              ${icon('play')}${icon('pause')}
            </button>
            <span data-player-time>0:00 / ${clock(playing.duration)}</span>
            <span class="grow"></span>
            <button data-player-speed aria-label="Playback speed 1×">1×</button>
            <button data-player-full aria-label="Full screen">
              ${icon('expand')}
            </button>
          </div>
        </div>
        <p class="caption player-error" data-player-error role="status"></p>`
    : '<div class="player player-empty">Playback is not ready yet.</div>';

const back = (s) =>
  /* HTML */ `<button class="crumb" data-view="${s.browsing ? 'collections' : 'recordings'}">
    ${icon('back')}<span
      >${s.browsing ? esc(s.browsing.name) : 'Recordings'}</span
    >
  </button>`;

const find = (s, id) =>
  s.recordings.find((item) => item.id === id) ||
  s.browsing?.recordings.find((item) => item.id === id);

// In Make the window is for editing: the recording's header moves up into the title bar
// (see workspace.js), so the page itself starts with the video.
export const editing = (s, id, page) => {
  const r = page.mode === 'make' && find(s, id);
  return r && !r.readOnly ? r : null;
};
export const barHead = (s, r, page) => head(s, r, page, 'bar-head');

// tab: which of TABS is showing. page: { mode, playing, choices, titleText } for this
// recording, kept by the window.
export function recording(s, id, tab, page) {
  const r = find(s, id);
  if (!r)
    return /* HTML */ `<section class="page">
      ${back(s)}
      <div class="page-empty">
        <b>This recording is not here any more</b>
        <p>It may have been deleted. Choose another from Recordings.</p>
      </div>
    </section>`;
  const signedIn = s.account.status === 'signed-in';
  if (page.mode === 'make' && !r.readOnly)
    return make(r, page, signedIn);
  return watch(s, r, tab, page, signedIn);
}

// Make works on the recording, or on its joined take (versions.js, working()).
function make(original, page, signedIn) {
  const r = working(original);
  return /* HTML */ `<section class="page recording">
      ${notices(r)}
      <div
        class="watch make"
        style="--make-w:${widthFor(page.panel === 'agent' ? 'agent' : 'edit')}px"
      >
        <div class="watch-stage">
          <div class="watch-video">
            ${player(
              r,
              titlePreview(r, page) +
                captionPreview(r, page, chosen(r, page).subtitles) +
                cropEditor(page) +
                focusOverlay(page) +
                (page.cropping ? '' : focusTools(page)),
              playerLook(page),
            )}${timeline(r, {
              cuts: cutsFor(r, page).list,
              trim: page.trim || true,
            })}${lanes(r, page)}
          </div>
        </div>
        ${makePanel(r, page, signedIn)}
      </div>
    </section>`;
}

function watch(s, r, tab, page, signedIn) {
  const current = tabsFor(r).find((t) => t.id === tab) || TABS[0];
  const version = playingVersion(r, page);
  return /* HTML */ `<section class="page recording">
    ${head(s, r, page)}${notices(r)}
    <div class="watch">
      <div class="watch-stage">
        <div class="watch-video">
          ${player(version || r)}${timeline(timed(r, version))}${
            current.id === 'feedback' && !version ? checkMoments(r) : ''
          }${playingRow(r, page)}
        </div>
      </div>
      <aside class="watch-read" aria-label="Summary, transcript and marks">
        ${tabs(r, current.id)}
        <div class="watch-text" data-scroll="read" role="tabpanel" id="tab-panel" aria-labelledby="tab-${current.id}">
          ${current.view(r, signedIn, s, page)}
        </div>
      </aside>
    </div>
  </section>`;
}
