// Versions of a recording on the recording page: which one is playing, the "Playing" row
// that lists them, and the plain-words account of what a version is.
import { esc, clock } from '../shared/dom.js';

// A moment of the original as a moment of a version: the cuts before it are gone, a moment
// inside a cut lands where the cut was, and an opening card (lead) comes first. The same
// sum as the engine's make.js, to the hundredth; a test holds the two together.
export function remap(at, cuts = [], lead = 0) {
  let gone = 0;
  for (const cut of cuts) {
    if (at <= cut.from) break;
    gone += Math.min(at, cut.to) - cut.from;
  }
  return Math.round((Math.max(0, at - gone) + lead) * 100) / 100;
}

// The version being watched, or null for the original. Make always works on the original.
export const playingVersion = (r, page) =>
  (page.mode === 'watch' && r?.versions?.find((v) => v.id === page.playing)) ||
  null;

// What Make works on: the recording, or its joined take once there is one. The joined take
// is a video of its own: its length, transcript and silences; marks and chapters before the
// take still apply.
export function working(r) {
  const take = r?.take;
  if (take?.status !== 'ready' || !take.videoId) return r;
  const before = (list = []) => list.filter((x) => x.at < take.from);
  return {
    ...r,
    videoId: take.videoId,
    duration: take.duration,
    streamUrl: take.streamUrl,
    playerUrl: take.playerUrl,
    transcript: take.transcript || '',
    // The take's own transcript: still being prepared, or never came. Asking for one here
    // would ask for the recording's, so the take's status is what Make shows.
    transcriptStatus: take.transcript ? 'ready' : take.transcriptStatus || 'processing',
    transcriptRequested: false,
    paragraphs: take.paragraphs || [],
    quiet: take.quiet || [],
    marks: before(r.marks),
    summary: r.summary
      ? { ...r.summary, chapters: before(r.summary.chapters) }
      : r.summary,
  };
}

// What the player is given: the recording itself, or one of its versions.
export function playable(r, page) {
  if (page.mode === 'make') return { ...working(r), id: `${r.id}:make` };
  const version = playingVersion(r, page);
  return version
    ? {
        id: `${r.id}:${version.id}`,
        streamUrl: version.streamUrl,
        duration: version.duration,
        cuts: version.cuts,
        lead: version.lead || 0,
      }
    : r;
}

// The recording as the timeline should draw it while a version plays: the version's
// length and chapters, and the person's marks where they now fall. A version made from a
// take (takeFrom) keeps only the marks before the take, as the engine's chapters do.
export const timed = (r, version) =>
  version
    ? {
        duration: version.duration,
        summary: { chapters: version.chapters || [] },
        marks: (r.marks || [])
          .filter((m) => !Number.isFinite(version.takeFrom) || m.at < version.takeFrom)
          .map((m) => ({
            ...m,
            at: remap(m.at, version.cuts, version.lead || 0),
          })),
      }
    : r;

// What a version is, in full for whoever wants to know. It says nothing of where anything
// is kept: that is never the person's concern.
export const versionsNote = () =>
  /* HTML */ `<details class="versions-note" data-keep="versions-note">
    <summary><u>What is a version?</u></summary>
    <ul>
      <li>
        A version is a new video made from this recording, for example a tighter
        walkthrough with subtitles.
      </li>
      <li>
        The original is never changed. Choose Original to watch it as it was
        recorded.
      </li>
      <li>
        Each version has its own link. Copy link copies whichever one is
        playing.
      </li>
      <li>
        Removing a version leaves the original as it is. A link to the version
        that you already shared keeps working.
      </li>
    </ul>
  </details>`;

// What is playing: the original and each version, one click apart.
export function playingRow(r, page) {
  const current = playingVersion(r, page);
  const versions = r.versions || [];
  const chip = (id, name, seconds, on, fresh) =>
    /* HTML */ `<button
      class="version ${on ? 'on' : ''}"
      data-play="${esc(id)}"
      aria-pressed="${on}"
    >
      <b>${esc(name)}</b><span class="caption">${clock(seconds)}</span>${
        fresh ? '<span class="chip ok">Ready</span>' : ''
      }
    </button>`;
  return /* HTML */ `<div class="now-playing">
      <span class="label">Playing</span>
      ${chip('original', 'Original', r.duration, !current, false)}${versions
        .map((v) =>
          chip(
            v.id,
            v.name,
            v.duration,
            current?.id === v.id,
            r.making?.status === 'ready' && r.making.version === v.id,
          ),
        )
        .join('')}
      ${
        current
          ? /* HTML */ `<details class="record-menu version-menu">
              <summary
                aria-label="${esc(current.name)} actions"
                title="${esc(current.name)} actions"
              >
                •••
              </summary>
              <div>
                <button
                  data-ui="copy-link"
                  data-id="${esc(r.id)}"
                  data-version="${esc(current.id)}"
                >
                  Copy link
                </button>
                <button
                  class="destructive"
                  data-remove-version="${esc(current.id)}"
                  data-id="${esc(r.id)}"
                >
                  Remove version…
                </button>
              </div>
            </details>`
          : ''
      }
    </div>
    ${versions.length ? versionsNote() : ''}`;
}
