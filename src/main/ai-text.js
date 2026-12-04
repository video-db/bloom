// What Ask Claude, Ask ChatGPT and Copy for AI put on the clipboard. Nothing here is secret:
// the AI app signs in to VideoDB itself, so a recording is named by its IDs, never a key.
// m:ss, as the recording page writes times.
const clock = (seconds = 0) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// The collection a recording is in: Record.md's own, or the one being browsed.
function collectionOf(state, record) {
  if (record.collectionId) return record.collectionId;
  if (state.browsing?.recordings?.some((r) => r.id === record.id)) return state.browsing.id;
  return state.collections?.find((c) => c.bloom)?.id || '';
}

const day = (at) => (Number.isFinite(at) && at > 0 ? new Date(at).toISOString().slice(0, 10) : '');
const oneLine = (text) => String(text || '').replace(/\s+/g, ' ').trim();
const ids = (record, collectionId) =>
  `video ${record.videoId}${collectionId ? ` in collection ${collectionId}` : ''}`;

// A short request for an AI app connected to VideoDB, left open for the person to finish.
function askPrompt(record, collectionId) {
  const when = day(record.createdAt);
  return `In VideoDB, open my Record.md recording "${oneLine(record.title)}" (${ids(record, collectionId)}${
    when ? `, recorded ${when}` : ''
  }). Read its transcript, then `;
}

const point = (p) => `- ${p.at === null || p.at === undefined ? '' : `[${clock(p.at)}] `}${oneLine(p.text)}`;

// The recording as Markdown for any AI: what it is, the link, the summary, the timed
// transcript, and the IDs a connected AI can use to go further.
function forAI(record, { collectionId = '', link = '' } = {}) {
  const out = [`# ${oneLine(record.title)}`, ''];
  const facts = [day(record.createdAt), record.duration ? clock(record.duration) : '']
    .filter(Boolean)
    .join(' · ');
  if (facts) out.push(`Recorded ${facts}`);
  if (link) out.push(`Link: ${link}`);
  if (facts || link) out.push('');
  const s = record.summary;
  if (s?.text) {
    out.push('## Summary', '', oneLine(s.text), '');
    if (s.keyPoints?.length) out.push('### Key points', '', ...s.keyPoints.map(point), '');
    if (s.actionItems?.length) out.push('### Action items', '', ...s.actionItems.map(point), '');
  }
  const paragraphs = record.paragraphs?.length
    ? record.paragraphs.map((p) => `[${clock(p.at)}] ${oneLine(p.text)}`)
    : record.transcript
      ? [oneLine(record.transcript)]
      : [];
  if (paragraphs.length) out.push('## Transcript', '', ...paragraphs.flatMap((p) => [p, '']));
  out.push(`VideoDB: ${ids(record, collectionId)}`);
  return `${out.join('\n')}\n`;
}

module.exports = { askPrompt, forAI, collectionOf };
