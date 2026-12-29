// Make's Agent tab: ask in plain words, get a plan of changes to check, apply it in one step.
// The engine (agent.js) asks VideoDB for the plan; this file shows it as rows of changes,
// applies the rows that are kept to the page's own settings, and undoes them in one step
// without touching edits made by hand. Approved design: design/editor/agent/ frames 1 and 2.
import { esc, clock, keys, html, raw, MAC } from '../shared/dom.js';
import { amountFor } from './make-focus.js';

const SIZES = { S: 'small', M: 'medium', L: 'large' };
const NAMES = {
  clean: 'Clean',
  boxed: 'Boxed',
  karaoke: 'Karaoke',
  highlight: 'Highlight',
  pop: 'Bold pop',
  supersize: 'Supersize',
};

// A follow-up changes the plan on the table, so the earlier requests go with it. The engine
// takes 1000 characters: the new request is kept whole and the earliest words give way.
export function followUp(earlier, request, max = 1000) {
  if (!earlier) return request.slice(0, max);
  const joined = `${earlier}. Then: ${request}`;
  if (joined.length <= max) return joined;
  const room = max - '. Then: '.length - request.length;
  if (room <= 0) return request.slice(0, max);
  return `${earlier.slice(-room)}. Then: ${request}`;
}

// The page's settings as the engine reads them (agent.js checkCurrent).
export function configOf(r, page) {
  const c = page.choices;
  return {
    cut: { silences: !!c.silences, trim: page.trim || null },
    captions: {
      on: !!c.subtitles,
      style: page.caption.style,
      size: page.caption.size,
      position: page.caption.position,
      highlight: page.caption.colour,
    },
    text: {
      title: c.title ? (page.titleText ?? r.title) : null,
      titleStyle: page.titleStyle,
      endCard: c.end ? page.endText || null : null,
    },
    look: { frame: !!page.look.frame, background: page.look.background },
  };
}

// A plan as rows of changes: only what differs from the settings now. key: what Leave out
// names; at: where Play goes.
export function rowsOf(plan, current) {
  const rows = [];
  const p = plan;
  const c = current;
  if (p.cut.silences !== c.cut.silences)
    rows.push({
      key: 'silences',
      kind: 'cut',
      title: p.cut.silences ? 'Remove the silences' : 'Keep the silences',
      detail: 'Pauses where nothing is said',
    });
  const sameTrim = JSON.stringify(p.cut.trim) === JSON.stringify(c.cut.trim);
  if (!sameTrim)
    rows.push(
      p.cut.trim
        ? {
            key: 'trim',
            kind: 'cut',
            title: `Keep ${clock(p.cut.trim.from)}–${clock(p.cut.trim.to)}`,
            detail: 'The rest is trimmed off',
            at: p.cut.trim.from,
          }
        : {
            key: 'trim',
            kind: 'cut',
            title: 'Undo the trim',
            detail: 'Keep the whole recording',
          },
    );
  p.cut.stretches.forEach((s, i) =>
    rows.push({
      key: `stretch-${i}`,
      kind: 'cut',
      title: `Cut ${clock(s.from)}–${clock(s.to)}`,
      detail: s.why ? `“${s.why}”` : '',
      at: Math.max(0, s.from - 2),
    }),
  );
  const cap = p.captions;
  if (JSON.stringify(cap) !== JSON.stringify(c.captions))
    rows.push(
      cap.on
        ? {
            key: 'captions',
            kind: 'text',
            title: `Captions: ${NAMES[cap.style]} · ${cap.position}`,
            detail: c.captions.on
              ? `Was ${NAMES[c.captions.style]} · ${c.captions.position}`
              : `${SIZES[cap.size]} size`,
          }
        : { key: 'captions', kind: 'text', title: 'No captions', detail: '' },
    );
  if (
    p.text.title !== c.text.title ||
    (p.text.title && p.text.titleStyle !== c.text.titleStyle)
  )
    rows.push(
      p.text.title
        ? {
            key: 'title',
            kind: 'text',
            title: `Title: “${p.text.title}”`,
            detail: {
              over: 'Over the first seconds',
              card: 'Opening card',
              third: 'Lower third',
            }[p.text.titleStyle],
          }
        : { key: 'title', kind: 'text', title: 'No title', detail: '' },
    );
  if (p.text.endCard !== c.text.endCard)
    rows.push(
      p.text.endCard
        ? {
            key: 'end',
            kind: 'text',
            title: `End card: “${p.text.endCard}”`,
            detail: 'After the recording',
          }
        : { key: 'end', kind: 'text', title: 'No end card', detail: '' },
    );
  if (
    p.look.frame !== c.look.frame ||
    (p.look.frame && p.look.background !== c.look.background)
  )
    rows.push({
      key: 'look',
      kind: 'look',
      title: p.look.frame ? `Frame on ${p.look.background}` : 'No frame',
      detail: p.look.frame ? 'The recording smaller, on a background' : '',
    });
  p.zooms.forEach((z, i) => {
    const [x0, y0, x1, y1] = z.box;
    rows.push({
      key: `zoom-${i}`,
      kind: 'zoom',
      title: `Zoom ${amountFor(x1 - x0, y1 - y0)}× · ${clock(z.from)}–${clock(z.to)}`,
      detail: z.why,
      check: true,
      at: z.from,
    });
  });
  p.hides.forEach((h, i) =>
    rows.push({
      key: `hide-${i}`,
      kind: 'hide',
      title: `Blur · ${clock(h.from)}–${clock(h.to)}`,
      detail: h.why,
      check: true,
      at: h.from,
    }),
  );
  return rows;
}

let serial = 0;
// Apply the kept rows to the page; returns what Undo needs to put back.
export function applyPlan(r, page, plan) {
  const skip = new Set(page.agentSkip || []);
  const keep = (key) => !skip.has(key);
  const before = {
    choices: { ...page.choices },
    caption: { ...page.caption },
    look: { ...page.look },
    trim: page.trim,
    titleText: page.titleText,
    titleStyle: page.titleStyle,
    endText: page.endText,
    added: [],
  };
  const current = configOf(r, page);
  const rows = rowsOf(plan, current);
  const has = (key) => rows.some((row) => row.key === key) && keep(key);
  if (has('silences')) page.choices.silences = plan.cut.silences;
  if (has('trim')) page.trim = plan.cut.trim;
  plan.cut.stretches.forEach((s, i) => {
    if (!keep(`stretch-${i}`)) return;
    const cut = { id: `cut-agent-${++serial}`, from: s.from, to: s.to };
    page.manual = [...page.manual, cut].sort((a, b) => a.from - b.from);
    before.added.push(cut.id);
  });
  if (has('captions')) {
    page.choices.subtitles = plan.captions.on;
    page.caption = {
      style: plan.captions.style,
      size: plan.captions.size,
      position: plan.captions.position,
      colour: plan.captions.highlight,
    };
  }
  if (has('title')) {
    page.choices.title = !!plan.text.title;
    if (plan.text.title) {
      page.titleText = plan.text.title;
      page.titleStyle = plan.text.titleStyle;
    }
  }
  if (has('end')) {
    page.choices.end = !!plan.text.endCard;
    if (plan.text.endCard) page.endText = plan.text.endCard;
  }
  if (has('look')) {
    page.look = {
      ...page.look,
      frame: plan.look.frame,
      background: plan.look.background,
    };
  }
  plan.zooms.forEach((z, i) => {
    if (!keep(`zoom-${i}`)) return;
    const [x0, y0, x1, y1] = z.box;
    const amount = amountFor(x1 - x0, y1 - y0);
    const half = 0.5 / amount;
    const zoom = {
      id: `zoom-agent-${++serial}`,
      from: z.from,
      to: z.to,
      amount,
      speed: 'smooth',
      x: Math.min(Math.max((x0 + x1) / 2, half), 1 - half),
      y: Math.min(Math.max((y0 + y1) / 2, half), 1 - half),
    };
    page.zooms = [...page.zooms, zoom].sort((a, b) => a.from - b.from);
    before.added.push(zoom.id);
  });
  plan.hides.forEach((h, i) => {
    if (!keep(`hide-${i}`)) return;
    const [x0, y0, x1, y1] = h.box;
    const hide = {
      id: `hide-agent-${++serial}`,
      from: h.from,
      to: h.to,
      box: { top: y0, left: x0, right: 1 - x1, bottom: 1 - y1 },
    };
    page.hides = [...page.hides, hide].sort((a, b) => a.from - b.from);
    before.added.push(hide.id);
  });
  page.agentSkip = [];
  return { before, count: rows.filter((row) => keep(row.key)).length };
}

// Undo a plan: the settings it changed go back; what it added goes; edits by hand stay.
export function undoPlan(page) {
  const undo = page.agentUndo;
  if (!undo) return;
  const b = undo.before;
  Object.assign(page, {
    choices: b.choices,
    caption: b.caption,
    look: { ...b.look, crop: page.look.crop },
    trim: b.trim,
    titleText: b.titleText,
    titleStyle: b.titleStyle,
    endText: b.endText,
  });
  const gone = new Set(b.added);
  page.manual = page.manual.filter((x) => !gone.has(x.id));
  page.zooms = page.zooms.filter((x) => !gone.has(x.id));
  page.hides = page.hides.filter((x) => !gone.has(x.id));
  page.agentUndo = null;
}

// What a pending plan would add, drawn dashed on the lanes until it is applied.
export function proposed(r, page) {
  const plan = r.agent?.status === 'ready' ? r.agent.plan : null;
  if (!plan) return { cuts: [], zooms: [], hides: [] };
  const skip = new Set(page.agentSkip || []);
  return {
    cuts: plan.cut.stretches.filter((_, i) => !skip.has(`stretch-${i}`)),
    zooms: plan.zooms.filter((_, i) => !skip.has(`zoom-${i}`)),
    hides: plan.hides.filter((_, i) => !skip.has(`hide-${i}`)),
  };
}
export const proposedBlocks = (list, kind, total) =>
  list
    .map(
      (x) =>
        `<i class="proposed ${kind}" style="left:${(x.from / total) * 100}%;width:${Math.max(((x.to - x.from) / total) * 100, 0.6)}%" title="Proposed"></i>`,
    )
    .join('');

const ICON = {
  cut: '<circle cx="6.5" cy="17.5" r="2.8"/><circle cx="17.5" cy="17.5" r="2.8"/><path d="M8.6 15.6L18 4M15.4 15.6L6 4"/>',
  zoom: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.2-4.2M11 8.5v5M8.5 11h5"/>',
  hide: '<rect x="4" y="6" width="16" height="12" rx="2"/><path d="M4 6l16 12"/>',
  text: '<path d="M4 6h16M4 12h10M4 18h13"/>',
  look: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><rect x="7" y="8" width="10" height="8" rx="1"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  send: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  spark:
    '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
};
const svg = (name) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;
const mark = '<span class="amark vdb" aria-hidden="true"><i></i></span>';

// The Edit and Agent tabs at the top of the Make column. A dot shows while the agent works
// and Edit is showing.
export const makeTabs = (r, page) =>
  /* HTML */ `<div class="mode-tabs" role="tablist" aria-label="Edit or ask">
    <button
      role="tab"
      id="make-tab-edit"
      aria-controls="make-tab-panel"
      aria-selected="${page.panel !== 'agent'}"
      tabindex="${page.panel !== 'agent' ? 0 : -1}"
      class="${page.panel !== 'agent' ? 'on' : ''}"
      data-make-panel="edit"
    >
      Edit
    </button>
    <button
      role="tab"
      id="make-tab-agent"
      aria-controls="make-tab-panel"
      aria-selected="${page.panel === 'agent'}"
      tabindex="${page.panel === 'agent' ? 0 : -1}"
      class="${page.panel === 'agent' ? 'on' : ''}"
      data-make-panel="agent"
      aria-keyshortcuts="${MAC ? 'Meta+K' : 'Control+K'}"
    >
      ${svg('spark')}Agent<span class="beta">Beta</span>${
        r.agent?.status === 'working' && page.panel !== 'agent'
          ? '<span class="tab-dot"></span><span class="sr-only">(working)</span>'
          : ''
      }
    </button>
    <kbd aria-hidden="true">${keys.agent}</kbd>
  </div>`;

// Suggestions for a recording: built from what it has.
function suggestions(r) {
  const chapters = r.summary?.chapters || [];
  return [
    'Tighten it: cut the pauses and any false starts',
    'Add karaoke captions at the bottom',
    chapters.length > 1
      ? `Start at “${chapters[1].title}” and cut what comes before`
      : 'Cut the first few seconds before I start talking',
    'Frame it on a dark background with a title card',
  ];
}

function thread(r, page) {
  const a = r.agent;
  const asked = (text) =>
    html`<div class="ask-recap"><span class="caption">You asked</span><p>${text}</p></div>`;
  if (!a) {
    const applied = page.agentUndo
      ? `<div class="applied">${svg('check')}<span>Applied ${page.agentUndo.count} ${page.agentUndo.count === 1 ? 'change' : 'changes'}. They are in Edit, where you can change them.</span><button class="btn" data-agent-undo>Undo</button></div>`
      : '';
    return /* HTML */ `<div class="agent-thread">
      ${applied}
      <div class="agent-empty">
        <div class="agent-hello">
          ${mark}
          <div><b>Edit by asking</b><span class="caption">VideoDB</span></div>
        </div>
        <p>
          Say what to change. You get a plan to check before anything changes;
          nothing is made until you press Make video.
        </p>
        <span class="label">For this recording</span>
        <div class="prompt-list">
          ${suggestions(r)
            .map(
              (text, i) =>
                `<button data-agent-ask="${esc(text)}">${svg(['cut', 'text', 'cut', 'look'][i])}<span>${esc(text)}</span></button>`,
            )
            .join('')}
        </div>
      </div>
    </div>`;
  }
  if (a.status === 'working')
    return /* HTML */ `<div class="agent-thread">
      ${asked(a.request)}
      <div class="plan working" role="status">
        <div class="plan-head">
          ${mark}<span
            ><b>Working out the plan…</b
            ><span class="caption">Usually under a minute</span></span
          >
        </div>
        <div class="wsteps">
          <span class="${a.step === 'words' ? 'now' : 'ok'}"
            >${a.step === 'words' ? '<span class="spin"></span>' : svg('check')}Read
            what was said</span
          >
          ${a.screen ? `<span class="ok">${svg('check')}Looked at the screen</span>` : ''}
          ${a.step === 'plan' ? '<span class="now"><span class="spin"></span>Writing the plan</span>' : ''}
        </div>
        <div class="plan-actions">
          <button class="btn" data-agent-close>Stop</button>
        </div>
      </div>
    </div>`;
  if (a.status === 'error')
    return /* HTML */ `<div class="agent-thread">
      ${asked(a.request)}
      <div class="plan">
        <p class="make-problem" data-alert>${esc(a.message)}</p>
        <div class="plan-actions">
          <button class="btn" data-agent-close>Put away</button>
          <button class="btn ink" data-agent-ask="${esc(a.request)}">
            Try again
          </button>
        </div>
      </div>
    </div>`;
  return '';
}

// The plan: summary, the rows still kept, and the notes. Apply and Discard sit under it.
function planView(r, page) {
  const a = r.agent;
  const rows = rowsOf(a.plan, configOf(r, page));
  const skip = new Set(page.agentSkip || []);
  const kept = rows.filter((row) => !skip.has(row.key));
  // A row's words come from the plan VideoDB wrote, so its markup escapes every value (html``).
  const row = (x) =>
    html`<div class="prow ${skip.has(x.key) ? 'left-out' : ''}">
      <span class="chg-ic">${raw(svg(x.kind))}</span
      ><span class="chg-text"
        ><b>${x.title}</b
        >${x.detail ? html`<span class="caption">${x.detail}</span>` : ''}${
          x.check && !skip.has(x.key)
            ? raw('<span class="check">Check its place after applying</span>')
            : ''
        }</span
      ><span class="chg-act"
        >${
          x.at !== undefined
            ? html`<button aria-label="Play it" title="Play it" data-play-from="${x.at}">${raw(svg('play'))}</button>`
            : ''
        }<button
          aria-label="${skip.has(x.key) ? 'Keep it' : 'Leave it out'}"
          title="${skip.has(x.key) ? 'Keep it' : 'Leave it out'}"
          data-agent-skip="${x.key}"
        >
          ${skip.has(x.key) ? '+' : raw(svg('x'))}
        </button></span
      >
    </div>`;
  return /* HTML */ `<div class="agent-thread">
      ${html`<div class="ask-recap">
        <span class="caption">You asked</span>
        <p>${a.request}</p>
      </div>`}
      <div class="plan">
        <div class="plan-head">
          ${mark}<span
            ><b>Plan</b
            ><span class="caption" role="status"
              >${rows.length ? `${kept.length} of ${rows.length} ${rows.length === 1 ? 'change' : 'changes'}` : 'No changes'}</span
            ></span
          >
        </div>
        ${a.plan.summary ? html`<p class="plan-sum">${a.plan.summary}</p>` : ''}
        <div class="prows">${rows.map(row).join('')}</div>
        ${a.plan.notes
          .map(
            (n) =>
              html`<div class="plan-note"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg><span>${n}</span></div>`,
          )
          .join('')}
        <span class="caption">Worked out by VideoDB in ${a.seconds} s</span>
      </div>
    </div>
    <div class="plan-bar">
      <button class="btn" data-agent-close>Discard</button>
      <button class="btn ink" data-agent-apply ${kept.length ? '' : 'disabled'}>
        ${kept.length ? `Apply ${kept.length} ${kept.length === 1 ? 'change' : 'changes'}` : 'Nothing to apply'}
      </button>
    </div>`;
}

// The box: the playhead as context, and Send (or Stop while the agent works).
const composer = (r, page, playheadText) => {
  const working = r.agent?.status === 'working';
  const planning = r.agent?.status === 'ready';
  return /* HTML */ `<div class="agent-composer ${planning ? 'short' : ''}">
    <div class="composer-box ${working ? 'busy' : ''}">
      ${planning ? '' : `<div class="ctx-chips"><span class="ctx">${esc(playheadText)}</span></div>`}
      <textarea
        class="composer-input"
        data-agent-input
        data-focus="agent-input"
        rows="2"
        maxlength="900"
        placeholder="${planning ? 'Change the plan…' : 'Ask VideoDB to change this recording…'}"
        aria-label="Ask VideoDB"
        ${working ? 'readonly' : ''}
      >
${esc(page.agentDraft || '')}</textarea>
      <div class="composer-bar">
        <span class="agent-pick">${mark}<span>VideoDB</span></span>
        <span class="grow"></span>
        ${
          working
            ? `<button class="send stop" data-focus="agent-send" data-agent-close aria-label="Stop"><svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/></svg></button>`
            : `<button class="send" data-focus="agent-send" data-agent-send aria-label="Send">${svg('send')}</button>`
        }
      </div>
    </div>
  </div>`;
};

// The Agent tab of the Make column. length: the version's length now, from the Edit view.
export function agentPanel(r, page, { length, from, playheadText }) {
  const body =
    r.agent?.status === 'ready' ? planView(r, page) : thread(r, page);
  return /* HTML */ `${makeTabs(r, page)}<div
      class="make-tab-panel"
      role="tabpanel"
      id="make-tab-panel"
      aria-labelledby="make-tab-agent"
    >
      ${body}${composer(r, page, playheadText)}
      <div class="make-foot slim">
        <span class="len"
          ><b>${clock(length)}</b
          ><span class="caption">from ${clock(from)}</span></span
        >
        <button
          class="btn make-go"
          data-make="${esc(r.id)}"
          ${r.making?.status === 'working' ? 'disabled' : ''}
        >
          ${r.making?.status === 'working' ? 'Making…' : 'Make video'}
        </button>
      </div>
    </div>`;
}
