// Make: the recording page as a light editor. The video and timeline stay where they are;
// lanes under the timeline show what would change, and a panel of choices says what each
// does in numbers. "Make video" asks the engine for a new version; the original is never
// changed.
import { esc, clock } from '../shared/dom.js';
import { icon } from '../shared/icons.js';
import { withoutTranscript } from './transcript.js';
import { versionsNote } from './versions.js';
import {
  captionChoices,
  captionSummary,
  lookChoices,
  lookSummary,
} from './make-look.js';
import { focusChoices, focusSummary, focusLanes } from './make-focus.js';

// How long each title shows; the engine's editing.js and make.js agree.
const TITLE_SECONDS = 2.5; // over the first seconds
const THIRD_SECONDS = 4; // a label in the corner
const CARD_SECONDS = 3; // an opening or end card, which adds its own time
export const TITLE_STYLES = [
  ['over', 'Over video'],
  ['card', 'Opening card'],
  ['third', 'Lower third'],
];

// Silences are found down to 0.5 s; Natural keeps only those of 0.8 s or more, with the
// 0.15 s margin left beside speech counted back in. The engine's make.js agrees.
const NATURAL = 0.8;
const KEEP = 0.15;
const natural = (q, duration) =>
  q.to -
    q.from +
    (q.from > 0 ? KEEP : 0) +
    (q.to < (duration || 0) - 0.005 ? KEEP : 0) >=
  NATURAL - 1e-6;
const total = (list) => list.reduce((sum, q) => sum + (q.to - q.from), 0);

// The silences that would be cut at a strength, and what cutting them saves.
export const silences = (r, strength = 'natural') => {
  const list = (r.quiet || []).filter(
    (q) => q.to > q.from && (strength === 'tight' || natural(q, r.duration)),
  );
  return { list, saves: total(list) };
};
// Filler sounds ("um", "uh") the engine found in the word timings.
export const fillerSounds = (r) => {
  const list = (r.fillers || []).filter((q) => q.to > q.from);
  return { list, saves: total(list) };
};

// Everything that would be cut, in order, each with its kind; saves counts a moment cut
// for two reasons once. all: the same with the ones the person kept, marked kept.
export function cutsFor(r, page) {
  const on = chosen(r, page);
  const keep = new Set(page.kept || []);
  const all = [
    ...(on.silences
      ? silences(r, on.strength).list.map((q) => ({ ...q, kind: 'silence' }))
      : []),
    ...(on.fillers
      ? fillerSounds(r).list.map((q) => ({ ...q, kind: 'filler' }))
      : []),
  ]
    .sort((a, b) => a.from - b.from)
    .map((q) => ({ ...q, kept: keep.has(q.from) }));
  const list = all.filter((q) => !q.kept);
  let saves = 0;
  let at = 0;
  for (const q of list) {
    saves += Math.max(0, q.to - Math.max(q.from, at));
    at = Math.max(at, q.to);
  }
  return { list, all, saves };
}
// Where to start: a recipe sets every choice; the person can change any of them after.
// Tutorial and Social clip join when zooms and vertical versions are built.
export const RECIPES = {
  walkthrough: {
    name: 'Walkthrough',
    hint: 'Tight, easy to follow',
    choices: {
      silences: true,
      fillers: true,
      subtitles: true,
      title: true,
      chapters: true,
      end: false,
    },
  },
  tidy: {
    name: 'Just tidy',
    hint: 'Cuts only',
    choices: {
      silences: true,
      fillers: true,
      subtitles: false,
      title: false,
      chapters: false,
      end: false,
    },
  },
};
// A recipe whose choices have been changed since it was chosen.
export const edited = (page) =>
  Object.entries(RECIPES[page.recipe]?.choices || {}).some(
    ([key, on]) => !!page.choices[key] !== on,
  );

// Chapters a version would carry: the summary's, or else the person's marks.
const chapterSource = (r) =>
  (r.summary?.chapters || []).length > 1
    ? { count: r.summary.chapters.length, word: 'chapters' }
    : { count: (r.marks || []).length, word: 'marks' };

// What the choices come to for this recording: a choice with nothing to act on is off.
export function chosen(r, page) {
  const c = page.choices;
  const text = (page.titleText ?? r.title).trim().slice(0, 80);
  const endText = (page.endText || '').trim().slice(0, 80);
  return {
    strength: page.strength === 'tight' ? 'tight' : 'natural',
    silences:
      c.silences &&
      silences(r, page.strength === 'tight' ? 'tight' : 'natural').list.length >
        0,
    fillers: !!c.fillers && fillerSounds(r).list.length > 0,
    subtitles: c.subtitles,
    title: c.title && !!text, // a title with no words is not one
    titleStyle: TITLE_STYLES.some(([id]) => id === page.titleStyle)
      ? page.titleStyle
      : 'over',
    chapters: c.chapters && chapterSource(r).count > 0,
    end: !!c.end && !!endText, // nor is an end card
    text,
    endText,
  };
}

// The chosen title, drawn over the picture while the video is at its start: a preview of
// what "Make video" will ask for.
export function titlePreview(r, page) {
  const on = chosen(r, page);
  if (!on.title) return '';
  return `<div class="title-preview ${on.titleStyle}" aria-hidden="true"><span>${esc(on.text)}</span></div>`;
}

// Blocks along a lane, placed on the original's time.
const blocks = (kind, spans, total) =>
  spans
    .map(
      ({ from, to }) =>
        `<i class="${kind}" style="left:${(from / total) * 100}%;width:${Math.max(((to - from) / total) * 100, 0.4)}%"></i>`,
    )
    .join('');

// Each cut is a button: clicking one opens its card under the lanes.
const cutBlocks = (all, total, selected) =>
  all
    .map((q) => {
      const name = q.kind === 'filler' ? 'Filler word' : 'Silence';
      return `<button class="cut-block ${q.kind === 'filler' ? 'x f' : 'x'} ${q.kept ? 'kept' : ''} ${q.from === selected ? 'sel' : ''}" data-cut="${q.from}" style="left:${(q.from / total) * 100}%;width:${Math.max(((q.to - q.from) / total) * 100, 0.6)}%" aria-label="${name} ${clock(q.from)} to ${clock(q.to)}, ${q.kept ? 'kept' : 'cut'}" aria-pressed="${q.from === selected}"></button>`;
    })
    .join('');

// The chosen cut: what it is, and keep it or cut it again, or hear it in place.
const cutCard = (q) => {
  if (!q) return '';
  const name = q.kind === 'filler' ? 'Filler word' : 'Silence';
  return /* HTML */ `<div class="cut-card" role="group" aria-label="${name}">
    <span
      ><b>${name} · ${clock(q.from)} to ${clock(q.to)}</b
      ><span class="caption"
        >${q.kept ? 'Kept in this version' : 'Cut in this version'}</span
      ></span
    >
    <button class="btn" data-play-from="${Math.max(0, q.from - 2)}">
      Play around it
    </button>
    ${
      q.kept
        ? `<button class="btn" data-uncut="${q.from}">Cut it again</button>`
        : `<button class="btn" data-keep-cut="${q.from}">Keep this one</button>`
    }
  </div>`;
};

// Under the timeline: exactly what would change, lane by lane. A choice that is off has
// an empty lane.
export function lanes(r, page) {
  const total = Math.max(r.duration || 0, 1);
  const on = chosen(r, page);
  const { list: cuts, all } = cutsFor(r, page);
  // Subtitles run wherever something is said: everything between the silences.
  const said = [];
  let at = 0;
  for (const cut of cuts) {
    if (cut.from > at) said.push({ from: at, to: cut.from });
    at = Math.max(at, cut.to);
  }
  if (total > at) said.push({ from: at, to: total });
  const lane = (name, content) =>
    /* HTML */ `<div class="lane-row">
      <span>${name}</span>
      <div class="lane">${content}</div>
    </div>`;
  const card = cutCard(all.find((q) => q.from === page.selected));
  return /* HTML */ `<div class="lanes" aria-label="What will change">
    ${lane('Cuts', cutBlocks(all, total, page.selected))}
    ${lane(
      'Subtitles',
      on.subtitles && r.transcript ? blocks('s', said, total) : '',
    )}
    ${lane(
      'Titles',
      `${
        on.title
          ? on.titleStyle === 'card'
            ? '<i class="t card" style="left:0"></i>'
            : blocks(
                't',
                [
                  {
                    from: 0,
                    to: Math.min(
                      on.titleStyle === 'third' ? THIRD_SECONDS : TITLE_SECONDS,
                      total,
                    ),
                  },
                ],
                total,
              )
          : ''
      }${on.end ? '<i class="t card" style="right:0"></i>' : ''}`,
    )}
    ${focusLanes(page, total, lane)}
  </div>
  ${card}`;
}

const option = ({ key, on, label, detail = '', disabled = false }) =>
  /* HTML */ `<button
    class="opt-row"
    role="checkbox"
    aria-checked="${on}"
    data-choice="${key}"
    ${disabled ? 'disabled' : ''}
  >
    <span class="opt-check">${on ? '✓' : ''}</span><span>${label}</span
    ><span class="caption">${detail}</span>
  </button>`;

// One kind of change: a heading that says what it will do, and its choices when open.
const section = (page, id, name, summary, content) => {
  const open = page.open === id;
  return /* HTML */ `<section class="make-sec ${open ? 'open' : ''}">
    <button
      class="sec-head"
      data-section="${id}"
      aria-expanded="${open}"
    >
      ${icon(id)}<b>${name}</b><span class="caption">${summary}</span
      ><span class="sec-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
    </button>
    ${open ? `<div class="sec-body">${content}</div>` : ''}
  </section>`;
};

const recipes = (page) =>
  /* HTML */ `<div>
    <span class="label">Start from</span>
    <div class="recipes" role="group" aria-label="Start from">
      ${Object.entries(RECIPES)
        .map(([id, { name, hint }]) => {
          const on = page.recipe === id;
          return `<button class="recipe ${on ? 'on' : ''}" aria-pressed="${on}" data-recipe="${id}"><b>${name}${on && edited(page) ? ' · edited' : ''}</b><span>${hint}</span></button>`;
        })
        .join('')}
    </div>
  </div>`;

const STYLE_NAMES = { over: 'Title', card: 'Opening card', third: 'Lower third' };

// The choices, the new length and the button.
export function makePanel(r, page, signedIn) {
  if (r.status !== 'ready' || !r.videoId)
    return /* HTML */ `<aside class="make-panel" aria-label="Make a video">
      <p class="reading-empty">
        This recording is still being processed. A video can be made from it
        once it is ready.
      </p>
    </aside>`;
  if (!r.transcript)
    return /* HTML */ `<aside class="make-panel" aria-label="Make a video">
      <p class="reading-empty">
        Making a video needs a transcript: silences and subtitles come from what
        was said.
      </p>
      ${withoutTranscript(r, signedIn)}
    </aside>`;
  const on = chosen(r, page);
  const quiet = silences(r, on.strength);
  const tight = silences(r, 'tight').list.length;
  const ums = fillerSounds(r);
  const cuts = cutsFor(r, page);
  const chapters = chapterSource(r);
  // Cards add their own seconds before and after the recording.
  const opening = on.title && on.titleStyle === 'card';
  const added = (opening ? CARD_SECONDS : 0) + (on.end ? CARD_SECONDS : 0);
  const length =
    Math.max(0, (r.duration || 0) - cuts.saves) + added;
  const includes =
    opening && on.end
      ? ' · includes the opening and end cards'
      : opening
        ? ' · includes the opening card'
        : on.end
          ? ' · includes the end card'
          : '';
  const working = r.making?.status === 'working';
  const nothing =
    !on.silences && !on.fillers && !on.subtitles && !on.title && !on.end;
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const cut =
    on.silences || on.fillers
      ? [
          // What will be cut: a kept one is not counted.
          on.silences &&
            count(
              cuts.list.filter((q) => q.kind === 'silence').length,
              'silence',
              'silences',
            ),
          on.fillers &&
            count(
              cuts.list.filter((q) => q.kind === 'filler').length,
              'filler',
              'fillers',
            ),
          `saves ${clock(cuts.saves)}`,
        ]
          .filter(Boolean)
          .join(' · ')
      : tight || ums.list.length
        ? 'Off'
        : 'Nothing to cut';
  const text =
    [
      on.title && STYLE_NAMES[on.titleStyle],
      on.end && 'End card',
      on.chapters && 'Chapters',
    ]
      .filter(Boolean)
      .join(' · ') || 'Off';
  return /* HTML */ `<aside class="make-panel" aria-label="Make a video">
    <div class="make-choices" data-scroll="make">
      ${recipes(page)}
      ${section(
        page,
        'cut',
        'Cut',
        cut,
        /* HTML */ `${option({
          key: 'silences',
          on: on.silences,
          label: quiet.list.length
            ? `Remove ${count(quiet.list.length, 'silence', 'silences')}`
            : 'No silences to remove',
          detail: quiet.list.length ? `saves ${clock(quiet.saves)}` : '',
          disabled: !quiet.list.length,
        })}
        ${
          // Tight only matters when it would find more than Natural does.
          tight > silences(r, 'natural').list.length
            ? /* HTML */ `<div class="opt-field opt-line">
                <span class="caption">Pauses longer than</span>
                <span class="mini-seg" role="group" aria-label="Pauses longer than">
                  ${[
                    ['natural', 'Natural', '0.8 seconds'],
                    ['tight', 'Tight', 'half a second'],
                  ]
                    .map(
                      ([id, name, hint]) =>
                        `<button class="${on.strength === id ? 'on' : ''}" aria-pressed="${on.strength === id}" data-strength="${id}" title="${hint}">${name}</button>`,
                    )
                    .join('')}
                </span>
              </div>`
            : ''
        }
        ${option({
          key: 'fillers',
          on: on.fillers,
          label: ums.list.length
            ? `Remove ${count(ums.list.length, 'filler word', 'filler words')}`
            : 'No filler words',
          detail: ums.list.length ? `saves ${clock(ums.saves)}` : '',
          disabled: !ums.list.length,
        })}
        ${
          ums.list.length
            ? '<p class="caption opt-hint">“um”, “uh”, “erm” and “ah”.</p>'
            : ''
        }`,
      )}
      ${section(
        page,
        'captions',
        'Captions',
        captionSummary(page, on.subtitles),
        `${option({
          key: 'subtitles',
          on: on.subtitles,
          label: 'Subtitles',
          detail: 'from what was said',
        })}${on.subtitles ? captionChoices(page) : ''}`,
      )}
      ${section(page, 'look', 'Look', lookSummary(page.look), lookChoices(page))}
      ${section(page, 'focus', 'Focus', focusSummary(page), focusChoices(page, r))}
      ${section(
        page,
        'text',
        'Text',
        text,
        /* HTML */ `${option({
          key: 'title',
          on: page.choices.title,
          label: 'Title',
        })}
        ${
          page.choices.title
            ? /* HTML */ `<div class="opt-field">
                <div class="title-styles" role="group" aria-label="Title style">
                  ${TITLE_STYLES.map(
                    ([id, label]) =>
                      `<button class="title-style ${id === on.titleStyle ? 'on' : ''}" aria-pressed="${id === on.titleStyle}" data-title-style="${id}"><span class="mini ${id}"><i></i></span><span>${label}</span></button>`,
                  ).join('')}
                </div>
                <input
                  class="field"
                  data-title-text
                  data-focus="title-text"
                  maxlength="80"
                  value="${esc(page.titleText ?? r.title)}"
                  aria-label="Title text"
                />
              </div>`
            : ''
        }
        ${option({ key: 'end', on: !!page.choices.end, label: 'End card' })}
        ${
          page.choices.end
            ? /* HTML */ `<div class="opt-field">
                <input
                  class="field"
                  data-end-text
                  data-focus="end-text"
                  maxlength="80"
                  value="${esc(page.endText || '')}"
                  placeholder="Closing words"
                  aria-label="End card text"
                />
              </div>`
            : ''
        }
        ${option({
          key: 'chapters',
          on: on.chapters,
          label: 'Chapters',
          detail: chapters.count
            ? `${chapters.count} ${chapters.word}`
            : 'none',
          disabled: !chapters.count,
        })}`,
      )}
    </div>
    <div class="make-foot">
      <div class="make-length">
        <b>${clock(length)}</b>
        <span class="caption">from ${clock(r.duration)}${includes}</span>
      </div>
      ${
        r.making?.status === 'error'
          ? `<p class="make-problem" role="alert">${esc(r.making.message)}</p>`
          : ''
      }
      <button
        class="btn make-go"
        data-make="${esc(r.id)}"
        ${working || nothing ? 'disabled' : ''}
      >
        ${working ? 'Making…' : 'Make video'}
      </button>
      ${
        working
          ? '<p class="caption" role="status">This can take a minute. You can keep using Record.md; the page comes back to Watch when it is ready.</p>'
          : '<p class="caption">Nothing changes the original.</p>'
      }
      ${versionsNote()}
    </div>
  </aside>`;
}
