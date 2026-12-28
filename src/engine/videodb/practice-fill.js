// The lines a practice take's live transcript missed, filled in afterwards: from the lines VideoDB
// stored for the live stream while the connection was down, and, when the sound never reached it
// (the internet was off), from the recording's own transcript once VideoDB has made it.
// All times are seconds into the take. A gap is { from, to }: from the last sign of life of the
// live transcript to its first line after it.

const EDGE = 1; // a line this close to a gap's ends may belong to it
const ANCHOR_WORDS = 3; // a live line is found in the recording by its first words
const ANCHOR_RANGE = 120; // seconds either side of a gap where live lines are looked for there
const AGREE = 1.5; // the anchors before and after a gap differ by less: no pause in between
// A new line starts after a silence of LINE_PAUSE at a sentence end or LINE_SILENCE anywhere,
// and once a line holds LINE_LONG seconds of speech.
const LINE_PAUSE = 1.5;
const LINE_SILENCE = 4;
const LINE_LONG = 12;

const norm = (text) =>
  String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

const overlap = (a, b) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

// Whether a line is one the take has already: the same words at about the same time, or most of
// its time taken by a line that is there.
function known(segments, line) {
  const words = norm(line.text).join(' ');
  return segments.some((s) => {
    if (Math.abs(s.start - line.start) < 3 && norm(s.text).join(' ') === words) return true;
    const shorter = Math.min(s.end - s.start, line.end - line.start);
    return shorter > 0 && overlap(s, line) > shorter / 2;
  });
}

const inGap = (line, gap) => line.end >= gap.from - EDGE && line.start <= gap.to + EDGE;

/**
 * Adds the lines that fall in a gap and are not there yet, in time order. Returns how many were added.
 * lines: [{ text, start, end }] seconds into the take.
 */
function addLines(segments, lines, gaps) {
  let added = 0;
  for (const line of lines) {
    const text = String(line?.text || '').replace(/\s+/g, ' ').trim();
    const start = Number(line?.start);
    const end = Number(line?.end);
    if (!text || !Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    const candidate = { text, start: Math.max(0, start), end, final: true };
    if (!gaps.some((g) => inGap(candidate, g)) || known(segments, candidate)) continue;
    segments.push(candidate);
    added += 1;
  }
  if (added) segments.sort((a, b) => a.start - b.start);
  return added;
}

// Where a live line is in the recording: the recording's time minus the take's, or null.
function anchorOf(seg, words, keys) {
  const want = norm(seg.text).slice(0, ANCHOR_WORDS);
  if (want.length < ANCHOR_WORDS) return null;
  let best = null;
  for (let i = 0; i + want.length <= keys.length; i++) {
    if (want.every((w, j) => keys[i + j] === w)) {
      const shift = seg.start - words[i].start;
      if (best === null || Math.abs(shift) < Math.abs(best)) best = shift;
    }
  }
  return best;
}

const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};

/**
 * The words of the recording's transcript ([{ word, start, end }], seconds into the recording)
 * that were said in a gap, as lines. The recording's clock is lined up with the take's by live
 * lines found in it near each gap; a pause stops the two clocks agreeing, so a gap with no live
 * line found near it is filled only when the take was never paused (then the two start together).
 * A gap whose anchors before and after it disagree had a pause in it, and is left as it is.
 */
function linesFromWords(segments, words, gaps, { paused = false } = {}) {
  const list = (Array.isArray(words) ? words : []).filter(
    (w) => typeof w?.word === 'string' && Number.isFinite(w.start) && Number.isFinite(w.end),
  );
  // One key per word, so a live line's words are found in order.
  const keys = list.map((w) => norm(w.word).join(''));
  const live = segments.filter((s) => s.final !== false);
  const lines = [];
  for (const gap of gaps) {
    const near = (from, to) =>
      live
        .filter((s) => s.end >= from && s.start <= to)
        .map((s) => anchorOf(s, list, keys))
        .filter((x) => x !== null);
    const before = median(near(gap.from - ANCHOR_RANGE, gap.from + EDGE));
    const after = median(near(gap.to - EDGE, gap.to + ANCHOR_RANGE));
    let shift;
    if (before !== null && after !== null) {
      if (Math.abs(before - after) > AGREE) continue;
      shift = (before + after) / 2;
    } else if (before !== null || after !== null) shift = before ?? after;
    else if (!paused) shift = 0;
    else continue;
    let line = null;
    let previous = null;
    for (const w of list) {
      const start = w.start + shift;
      const end = w.end + shift;
      if (end < gap.from - EDGE || start > gap.to + EDGE) continue;
      // A word a live line already has.
      const middle = (start + end) / 2;
      if (live.some((s) => middle >= s.start - 0.2 && middle <= s.end + 0.2)) continue;
      const silence = previous ? start - previous.end : 0;
      const ended = previous && /[.!?…]["')\]]?$/.test(previous.word);
      if (!line || silence >= LINE_SILENCE || (ended && silence >= LINE_PAUSE) || end - line.start > LINE_LONG) {
        line = { text: '', start, end };
        lines.push(line);
      }
      line.text = line.text ? `${line.text} ${w.word}` : w.word;
      line.end = end;
      previous = { word: w.word, end };
    }
  }
  return lines;
}

module.exports = { addLines, linesFromWords, known };
