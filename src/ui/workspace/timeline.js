// The timeline under the video: the recording's chapters as segments, the person's marks as
// diamonds, and the playhead. player.js moves the playhead and fills the segments as the
// video plays; clicking or dragging along it moves through the recording.
import { esc, clock } from '../shared/dom.js';

// How long the recording is taken to be before the video says: its stored length, and
// never shorter than its last chapter or mark.
const length = (r) =>
  Math.max(
    r.duration || 0,
    ...(r.summary?.chapters || []).map((c) => c.at + 1),
    ...(r.marks || []).map((m) => m.at),
    1,
  );

// The recording as parts: its chapters when the summary has them, otherwise one part.
export function parts(r) {
  const total = length(r);
  const chapters = (r.summary?.chapters || []).filter((c) => c.at < total);
  const list = chapters.length > 1 ? chapters : [{ title: '', at: 0 }];
  return list.map((chapter, index) => ({
    title: chapter.title,
    from: chapter.at,
    to: list[index + 1]?.at ?? total,
  }));
}

// One second must remain between trim ends; accessible bounds reflect that constraint.
export const trimBounds = (from, to, total) => ({
  startMax: Math.max(0, Math.round(to - 1)),
  endMin: Math.min(Math.round(total), Math.round(from + 1)),
});

// cuts: [{ from, to }] to draw as hatched stretches (Make mode). trim: Make's { from, to },
// or true for none yet: a handle at each end, dragged to trim the start and the end.
export function timeline(r, { cuts = [], trim = null } = {}) {
  const total = length(r);
  const laneTotal = Math.max(r.duration || 0, 1);
  const list = parts(r);
  const span = (p) =>
    `style="flex:${p.to - p.from} 1 0" data-from="${p.from}" data-to="${p.to}"`;
  return /* HTML */ `<div class="tl" data-timeline>
      <div
        class="tl-seek"
        data-timeline-seek
        role="slider"
        tabindex="0"
        aria-label="Position in the recording"
        aria-valuemin="0"
        aria-valuemax="${Math.round(total)}"
        aria-valuenow="0"
      ></div>
      <div class="tl-track">
        ${list.map((p) => `<span class="tl-part" ${span(p)}></span>`).join('')}
      </div>
      ${(r.marks || [])
        .filter((m) => m.at <= total)
        .map((m) => {
          const label = `${clock(m.at)} · ${m.text || 'Note'}`;
          return `<button class="tl-mark" style="left:${(m.at / total) * 100}%" data-at="${m.at}" title="${esc(label)}" aria-label="Mark at ${esc(label)}"></button>`;
        })
        .join('')}
      ${cuts
        .map(
          (c) =>
            `<span class="tl-cut" style="left:${(c.from / total) * 100}%;width:${((c.to - c.from) / total) * 100}%"></span>`,
        )
        .join('')}
      ${
        trim
          ? (() => {
              const from = trim === true ? 0 : trim.from;
              const to = trim === true ? laneTotal : trim.to;
              const { startMax, endMin } = trimBounds(from, to, laneTotal);
              const left = (from / laneTotal) * 100;
              const right = (to / laneTotal) * 100;
              return `<span class="tl-trim-out" style="left:0;width:${left}%"></span><span class="tl-trim-out" style="left:${right}%;right:0"></span><span class="tl-trim l" data-trim="l" role="slider" tabindex="0" aria-label="Trim the start" aria-valuemin="0" aria-valuemax="${startMax}" aria-valuenow="${Math.round(from)}" aria-valuetext="${clock(from)}" style="left:${left}%"></span><span class="tl-trim r" data-trim="r" role="slider" tabindex="0" aria-label="Trim the end" aria-valuemin="${endMin}" aria-valuemax="${Math.round(laneTotal)}" aria-valuenow="${Math.round(to)}" aria-valuetext="${clock(to)}" style="left:${right}%"></span>`;
            })()
          : ''
      }
      <span class="tl-pin"></span>
    </div>
    ${
      list.length > 1
        ? /* HTML */ `<div class="tl-chapters" aria-label="Chapters">
            ${list
              .map(
                (p) =>
                  `<button class="tl-chapter" ${span(p)} data-at="${p.from}" title="${esc(p.title)} · ${clock(p.from)}"><b>${esc(p.title)}</b> ${clock(p.from)}</button>`,
              )
              .join('')}
          </div>`
        : ''
    }`;
}
