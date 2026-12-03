// Copying a recording's link: from the main window, the tray panel, the corner card, or by
// itself after Stop when Settings says so. Only a ready recording has a link to give.
const { mediaUrl } = require('../engine/videodb/library');

// One of Record.md's own recordings, or one in the collection being browsed.
const findRecord = (state, id) =>
  state.recordings.find((r) => r.id === id) ||
  state.browsing?.recordings?.find((r) => r.id === id);

// The link to copy for a recording, or for one of its versions; null while there is none.
function linkFor(record, versionId) {
  if (record?.status !== 'ready') return null;
  return mediaUrl(
    typeof versionId === 'string'
      ? record.versions?.find((v) => v.id === versionId)?.playerUrl
      : record.playerUrl,
  );
}

// Copies the link and says so; true when there was one to copy.
function copyRecordingLink({ engine, clipboard }, id, versionId) {
  const url = linkFor(findRecord(engine.getState(), id), versionId);
  if (!url) {
    engine.notice?.('The playback link is not ready yet.');
    return false;
  }
  clipboard.writeText(url);
  engine.notice?.('Link copied. Access follows your VideoDB collection settings.');
  return true;
}

module.exports = { findRecord, linkFor, copyRecordingLink };
