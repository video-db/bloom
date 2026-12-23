// Copying a recording's link: from the main window, the tray panel, the corner card, or by
// itself after Stop when Settings says so. Only a ready recording has a link to give.
const { mediaUrl } = require('../engine');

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

// Electron resolves the write only once the system clipboard has accepted it.
async function copyText(clipboard, text) {
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

async function copyRecordingLink({ engine, clipboard }, id, versionId) {
  const url = linkFor(findRecord(engine.getState(), id), versionId);
  if (!url) {
    engine.notice?.('The playback link is not ready yet.');
    return false;
  }
  if (!(await copyText(clipboard, url))) return false;
  engine.notice?.('Link copied. Access follows your VideoDB collection settings.');
  return true;
}

module.exports = { findRecord, linkFor, copyText, copyRecordingLink };
