// Practice mode in the tray panel. Before a recording: the switch under the sources, the goal
// in the person's words and presets for common jobs. While one runs with tips "In the panel":
// the goal, live readings, the goal checklist and the latest tip, above the usual buttons.
import { esc, clock } from '../shared/dom.js';
import { checkMark, paceRange } from '../shared/practice.js';

// Goals for common jobs; the field stays editable after one is chosen.
export const PRESETS = [
  [
    'YouTube intro',
    'A 60-second launch intro for YouTube. Hook in the first 10 seconds, no filler words, end with “link below”.',
  ],
  [
    'Pitch',
    'A 2-minute pitch. Say the problem in the first 20 seconds, give one number that proves it, no filler words, end with “the ask”.',
  ],
  [
    'Talk practice',
    'A 5-minute talk. Keep a steady pace, pause after each point, no filler words, end with a one-line summary.',
  ],
  [
    'Tutorial',
    'A 3-minute tutorial. Say what we’ll build first, explain each step before doing it, end with what to try next.',
  ],
  [
    'Interview',
    'Interview answers. Answer each question in under 90 seconds, lead with the result, give one real example, no filler words.',
  ],
];

// Between recordings: one switch, then the goal and presets once it is on.
export function practiceSetup(s) {
  if (!s.practice) return ''; // an engine without Practice mode
  const { on, goal } = s.practice;
  return /* HTML */ `<section class="practice" aria-label="Practice mode">
    <div class="practice-row">
      <div>
        <b>Practice mode</b><small
          >Live tips while you record · never in the video</small
        >
      </div>
      <button
        class="tgl ${on ? 'on' : ''}"
        data-practice="${!on}"
        aria-pressed="${on}"
        aria-label="Practice mode"
      ></button>
    </div>
    ${
      on
        ? /* HTML */ `<label class="label practice-label" for="practice-goal"
              >Your goal</label
            >
            <textarea
              id="practice-goal"
              class="field practice-goal"
              data-focus="goal"
              data-practice-goal
              maxlength="500"
              rows="3"
              placeholder="What should this take do? For example: 60 seconds, hook in the first 10."
            >${esc(goal)}</textarea>
            <div class="practice-presets" role="group" aria-label="Goal presets">
              ${PRESETS.map(
                ([name, text], index) =>
                  /* HTML */ `<button
                    class="chip ${goal === text ? 'on' : ''}"
                    data-preset="${index}"
                    aria-pressed="${goal === text}"
                  >
                    ${name}
                  </button>`,
              ).join('')}
            </div>`
        : ''
    }
  </section>`;
}

// True when this recording's coach shows in the panel rather than beside the control.
export const coachInPanel = (s) =>
  !!s.coach && s.prefs?.practiceTips === 'panel';

const metric = (name, value, unit, extra = '', warn = false) =>
  /* HTML */ `<div class="coach-metric">
    <span class="label">${name}</span>
    <span class="coach-value ${warn ? 'warn' : ''}"
      >${value}<small>${unit}</small></span
    >
    ${extra}
  </div>`;

// Where the pace sits against the goal's range, on a scale a little wider than it.
function paceBar(pace, [lo, hi]) {
  const from = lo - 60,
    to = hi + 60;
  const at = (v) => Math.max(0, Math.min(100, ((v - from) / (to - from)) * 100));
  return /* HTML */ `<span class="pace-bar" aria-hidden="true"
    ><span
      class="pace-ok"
      style="left:${at(lo)}%;width:${at(hi) - at(lo)}%"
    ></span
    >${pace === null ? '' : `<span class="pace-now" style="left:${at(pace)}%"></span>`}</span
  >`;
}

function readings(c) {
  const r = c.readings || {};
  const range = paceRange(r.range);
  const pace = Number.isFinite(r.pace) ? r.pace : null;
  const fillers = r.fillers || { total: 0, top: [] };
  return /* HTML */ `<div class="coach-metrics">
    ${metric(
      'Pace',
      pace ?? '–',
      'words / min',
      paceBar(pace, range),
      pace !== null && (pace < range[0] || pace > range[1]),
    )}${metric(
      'Filler words',
      fillers.total,
      esc(fillers.top.map(([word]) => word).join(', ')),
      '',
      fillers.total > 0,
    )}${metric(
      'Longest pause',
      Number.isFinite(r.longestPause) ? r.longestPause : '–',
      's',
    )}${metric(
      'Length',
      '<span data-clock>0:00</span>',
      Number.isFinite(r.target) ? `of ${clock(r.target)}` : 'so far',
    )}
  </div>`;
}

const checks = (c) =>
  c.checks?.length
    ? /* HTML */ `<div class="coach-checks" aria-label="Your goal">
        ${c.checks
          .map(
            (k) =>
              /* HTML */ `<div class="coach-check">
                ${checkMark(k.status)}<span>${esc(k.label)}</span>${
                  k.status !== 'pending' && Number.isFinite(k.at)
                    ? `<span class="ts">${clock(k.at)}</span>`
                    : '<span class="soft tray-small">to come</span>'
                }
              </div>`,
          )
          .join('')}
      </div>`
    : '';

// The tip showing now, or the last one shown.
function tip(c) {
  const latest = c.tip || c.tips?.at(-1);
  if (!latest || c.muted) return '';
  return /* HTML */ `<div class="coach-tip" role="status">
    <b>${esc(latest.text)}</b><span>${esc(latest.reason)}</span>
  </div>`;
}

// The live coach above the panel's buttons. Readings, checks and tips only while it listens;
// otherwise the one line that says why not.
export function liveCoach(s) {
  const c = s.coach;
  return /* HTML */ `${
      c.goal
        ? `<p class="coach-goal">Goal · <b>${esc(c.goal)}</b></p>`
        : ''
    }${
      c.status === 'live'
        ? `${readings(c)}${checks(c)}${tip(c)}`
        : c.message
          ? `<p class="soft tray-small" role="status">${esc(c.message)}</p>`
          : ''
    }`;
}
