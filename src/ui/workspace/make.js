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
  cropForMake,
  lookChoices,
  lookSummary,
} from './make-look.js';
import { focusChoices, focusSummary, focusLanes } from './make-focus.js';
import { toggle, seg, actions } from './make-controls.js';
import { agentPanel, makeTabs, proposed, proposedBlocks } from './make-agent.js';
import { divider } from './make-split.js';

// How long each title shows; the engine's editing.js and make.js agree, and a test holds
// them together.
export const TITLE_SECONDS = 2.5; // over the first seconds
export const THIRD_SECONDS = 4; // a label in the corner
export const CARD_SECONDS = 3; // an opening or end card, which adds its own time
export const TITLE_STYLES = [
  ['over', 'Over video'],
  ['card', 'Opening card'],
  ['third', 'Lower third'],
];

const total = (list) => list.reduce((sum, q) => sum + (q.to - q.from), 0);
// VideoDB's editor takes about 800 clips; a long recording cuts its longest silences up to
// this many, which keeps most of the saving. The engine's make.js agrees.
export const MAX_SILENCES = 600;

// The silences that would be cut, and what cutting them saves. found: how many there are.
export const silences = (r) => {
  const all = (r.quiet || []).filter((q) => q.to > q.from);
  const list =
    all.length > MAX_SILENCES
      ? [...all]
          .sort((a, b) => b.to - b.from - (a.to - a.from))
          .slice(0, MAX_SILENCES)
          .sort((a, b) => a.from - b.from)
      : all;
  return { list, saves: total(list), found: all.length };
};

// Everything that would be cut, in order, each with its kind; saves counts a moment cut
// for two reasons once. all: the same with the ones the person kept, marked kept.
// What a trim leaves off: the start before it and the end after it.
export const trimmed = (r, page) => {
  const t = page.trim;
  if (!t) return [];
  const end = r.duration || 0;
  return [
    ...(t.from > 0 ? [{ from: 0, to: t.from, kind: 'trim' }] : []),
    ...(t.to < end ? [{ from: t.to, to: end, kind: 'trim' }] : []),
  ];
};
// To the hundredth, as the engine's make.js keeps times.
const hundredth = (seconds) => Math.round(seconds * 100) / 100;
export function cutsFor(r, page) {
  const on = chosen(r, page);
  const keep = new Set((page.kept || []).map(hundredth));
  const all = [
    ...(on.silences
      ? silences(r).list.map((q) => ({ ...q, kind: 'silence' }))
      : []),
  ]
    .map((q) => ({ ...q, kept: keep.has(hundredth(q.from)) }))
    // The person's own cuts, and what a trim leaves off the start and the end.
    .concat((page.manual || []).map((q) => ({ ...q, kind: 'manual' })))
    .concat(trimmed(r, page))
    .sort((a, b) => a.from - b.from);
  const list = all.filter((q) => !q.kept);
  let saves = 0;
  let at = 0;
  for (const q of list) {
    saves += Math.max(0, q.to - Math.max(q.from, at));
    at = Math.max(at, q.to);
  }
  return { list, all, saves };
}
// How long the recording is once these cuts are made, worked out as the engine's make.js
// plan() does, so the length Make shows is the version's: the recording's length down to
// the hundredth, cuts held inside it, each kept stretch to the hundredth. A test holds the
// two together.
export function keptLength(r, cuts) {
  const duration = Math.floor(Math.max(r.duration || 0, 0) * 100 + 1e-6) / 100;
  const list = cuts
    .map((q) => ({ from: Math.max(0, q.from), to: Math.min(duration, q.to) }))
    .filter((q) => q.to > q.from)
    .sort((a, b) => a.from - b.from);
  let kept = 0;
  let at = 0;
  for (const q of list) {
    if (q.from > at) kept += hundredth(q.from) - hundredth(at);
    at = Math.max(at, q.to);
  }
  if (duration > at) kept += duration - hundredth(at);
  return hundredth(kept);
}

// True when the choices change something, as the engine's make-commands.js asks before it
// makes a version: a version that only crops, frames, zooms or hides a part is one too.
export const changesSomething = (on, page) =>
  !!(
    on.silences ||
    (page.manual || []).length ||
    page.trim ||
    on.subtitles ||
    on.title ||
    on.end ||
    page.look?.frame ||
    cropForMake(page) ||
    (page.zooms || []).length ||
    (page.hides || []).length
  );

// Where to start: a recipe sets every choice; the person can change any of them after.
// Tutorial and Social clip join when zooms and vertical versions are built.
export const RECIPES = {
  walkthrough: {
    name: 'Walkthrough',
    hint: 'Tight, easy to follow',
    choices: {
      silences: true,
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
    silences: c.silences && silences(r).list.length > 0,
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
    .filter((q) => q.kind !== 'trim') // shown on the timeline's ends instead
    .map((q) => {
      // The person's own cut: a block moved and stretched like a zoom's.
      if (q.kind === 'manual')
        return `<span class="span-block m ${q.id === selected ? 'sel' : ''}" role="button" tabindex="0" data-span="${q.id}" style="left:${(q.from / total) * 100}%;width:${((q.to - q.from) / total) * 100}%" aria-label="Your cut, ${clock(q.from)} to ${clock(q.to)}" aria-pressed="${q.id === selected}"><i class="span-edge l" data-span-edge="l"></i><i class="span-edge r" data-span-edge="r"></i></span>`;
      const name = q.kind === 'filler' ? 'Filler word' : 'Silence';
      return `<button class="cut-block ${q.kind === 'filler' ? 'x f' : 'x'} ${q.kept ? 'kept' : ''} ${q.from === selected ? 'sel' : ''}" data-cut="${q.from}" style="left:${(q.from / total) * 100}%;width:${Math.max(((q.to - q.from) / total) * 100, 0.6)}%" aria-label="${name} ${clock(q.from)} to ${clock(q.to)}, ${q.kept ? 'kept' : 'cut'}" aria-pressed="${q.from === selected}"></button>`;
    })
    .join('');

// A take: the row that shows where it starts, and its card. r is what Make works on
// (versions.js, working()): the joined take once it is ready.
function takeParts(r, total, lane) {
  const take = r.take;
  if (!take) return { row: '', card: '' };
  const at = (take.from / total) * 100;
  const row =
    take.status === 'ready'
      ? lane(
          'Takes',
          `<i class="take orig" style="left:0;width:${at}%"></i><i class="take new" style="left:${at}%;right:0"><b>Take</b></i>`,
        )
      : '';
  const replaced = Math.max(0, (take.baseLength || 0) - take.from);
  const text = {
    joining: ['Joining the take…', 'Usually about a minute. You can keep working.', ''],
    ready: [
      `Take · from ${clock(take.from)}`,
      `Replaces ${clock(take.from)}–${clock(take.baseLength || 0)} (${clock(replaced)}) with ${clock(take.takeLength || 0)}`,
      `<button class="btn" data-play-from="${Math.max(0, take.from - 3)}">Play the join</button>`,
    ],
    error: [
      'The take could not be joined',
      'The recording and the take are both kept.',
      `<button class="btn" data-command="retryTake" data-id="${esc(r.id)}">Try again</button>`,
    ],
  }[take.status];
  if (!text) return { row, card: '' };
  return {
    row,
    card: /* HTML */ `<div class="cut-card take-card" role="group" aria-label="Take">
      <span><b>${text[0]}</b><span class="caption">${text[1]}</span></span>
      ${text[2]}
      <button class="btn" data-command="useOriginal" data-id="${esc(r.id)}">
        Use the original
      </button>
    </div>`,
  };
}

// The chosen cut: what it is, and keep it or cut it again, or hear it in place.
const cutCard = (q) => {
  if (!q) return '';
  if (q.kind === 'manual')
    return /* HTML */ `<div class="cut-card" role="group" aria-label="Your cut">
      <span
        ><b>Your cut · ${clock(q.from)} to ${clock(q.to)}</b
        ><span class="caption">Drag it or its ends on the Cuts lane</span></span
      >
      <button class="btn" data-play-from="${Math.max(0, q.from - 2)}">
        Play around it
      </button>
      <button class="btn" data-manual-remove="${q.id}">Remove</button>
    </div>`;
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
  // Each lane is named by its icon, as in other editors; the name shows on hover.
  const ICONS = {
    Takes: 'takes',
    Cuts: 'cut',
    Subtitles: 'captions',
    Titles: 'text',
    Zoom: 'zoomin',
    Hidden: 'hidden',
  };
  const lane = (name, content, attrs = '') =>
    /* HTML */ `<div class="lane-row">
      <span class="lane-head" title="${name}" aria-label="${name}"
        >${icon(ICONS[name] || 'cut')}</span
      >
      <div class="lane" ${attrs}>${content}</div>
    </div>`;
  const take = takeParts(r, total, lane);
  // A plan not yet applied: what it would add, dashed on the lanes.
  const plan = proposed(r, page);
  const card = cutCard(
    all.find((q) =>
      q.kind === 'manual' ? q.id === page.selected : q.from === page.selected,
    ),
  );
  return /* HTML */ `<div
    class="lanes"
    aria-label="What will change"
    data-total="${total}"
  >
    ${take.row}
    ${lane('Cuts', cutBlocks(all, total, page.selected) + proposedBlocks(plan.cuts, 'x', total), 'data-lane-add="cut"')}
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
    ${focusLanes(page, total, lane, {
      zooms: proposedBlocks(plan.zooms, 'z', total),
      hides: proposedBlocks(plan.hides, 'h', total),
    })}
  </div>
  ${take.card}${card}`;
}

const option = (o) => toggle(o);

// One kind of change: a heading that says what it will do, and its choices when open.
const section = (page, id, name, summary, content) => {
  const open = page.open === id;
  return /* HTML */ `<section class="make-sec ${open ? 'open' : ''}">
    <button
      class="sec-head"
      data-section="${id}"
      aria-expanded="${open}"
    >
      <span class="sec-icon">${icon(id)}</span
      ><span class="sec-title"
        ><b>${name}</b><span class="caption">${summary}</span></span
      ><span class="sec-chev" aria-hidden="true">${icon('down')}</span>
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
  const quiet = silences(r);
  const cuts = cutsFor(r, page);
  const chapters = chapterSource(r);
  // Cards add their own seconds before and after the recording.
  const opening = on.title && on.titleStyle === 'card';
  const added = (opening ? CARD_SECONDS : 0) + (on.end ? CARD_SECONDS : 0);
  const length = keptLength(r, cuts.list) + added;
  const includes =
    opening && on.end
      ? ' · includes the opening and end cards'
      : opening
        ? ' · includes the opening card'
        : on.end
          ? ' · includes the end card'
          : '';
  const working = r.making?.status === 'working';
  const own = (page.manual || []).length;
  const nothing = !changesSomething(on, page);
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const cut =
    on.silences || own || page.trim
      ? [
          // What will be cut: a kept one is not counted.
          on.silences &&
            count(
              cuts.list.filter((q) => q.kind === 'silence').length,
              'silence',
              'silences',
            ),
          own && count(own, 'cut', 'cuts'),
          page.trim && 'trimmed',
          `saves ${clock(cuts.saves)}`,
        ]
          .filter(Boolean)
          .join(' · ')
      : quiet.list.length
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
  if (page.panel === 'agent')
    return /* HTML */ `<aside class="make-panel agent-mode" aria-label="Ask VideoDB">
      ${divider('agent')}${agentPanel(r, page, { length, from: r.duration, playheadText: 'At the playhead' })}
    </aside>`;
  return /* HTML */ `<aside class="make-panel" aria-label="Make a video">
    ${divider('edit')}${makeTabs(r, page)}
    <div
      class="make-tab-panel"
      role="tabpanel"
      id="make-tab-panel"
      aria-labelledby="make-tab-edit"
    >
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
            ? quiet.found > quiet.list.length
              ? `Remove the ${quiet.list.length} longest silences`
              : `Remove ${count(quiet.list.length, 'silence', 'silences')}`
            : 'No silences to remove',
          detail: quiet.list.length
            ? quiet.found > quiet.list.length
              ? `Of ${quiet.found} pauses · saves ${clock(quiet.saves)}`
              : `Pauses with nothing said · saves ${clock(quiet.saves)}`
            : 'Nothing long enough to cut',
          disabled: !quiet.list.length,
        })}
        ${actions(
          'Cut a stretch',
          'Or drag across the Cuts lane. Drag either end of the timeline to trim the start or the end.',
          `<button class="btn" data-cut-add>Cut at the playhead</button>${page.trim ? '<button class="btn" data-trim-reset>Undo trim</button>' : ''}`,
        )}
        ${actions(
          'Re-record from here',
          'Record again from the playhead; the new take replaces the rest.',
          '<button class="btn" data-take-record>Re-record from the playhead</button>',
        )}`,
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
      ${section(
        page,
        'look',
        'Look',
        lookSummary({ ...page.look, crop: cropForMake(page) }),
        lookChoices(page),
      )}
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
          detail: 'Words at the start',
        })}
        ${
          page.choices.title
            ? /* HTML */ `<div class="make-set">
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
        ${option({
          key: 'end',
          on: !!page.choices.end,
          label: 'End card',
          detail: 'Closing words after the recording',
        })}
        ${
          page.choices.end
            ? /* HTML */ `<div class="make-set">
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
            ? `${chapters.count} ${chapters.word}, in the player`
            : 'No chapters or marks',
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
          ? `<p class="make-problem" data-alert>${esc(r.making.message)}</p>`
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
    </div>
  </aside>`;
}
