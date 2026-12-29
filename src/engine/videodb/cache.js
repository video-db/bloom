const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { atomicWrite } = require('./files');
const { ServiceError } = require('./errors');
const { spans, storedVersions } = require('./make');

const SAVE_FAILED = 'The library could not be saved. Check disk space and try again.';

const fields = [
  'id',
  'videoId',
  'sessionId',
  'recordingId',
  'title',
  'duration',
  'createdAt',
  'status',
  'jobStage',
  'marks',
  'pauses',
  'transcript',
  'transcriptStatus',
  'transcriptRequested',
  'paragraphs',
  'quiet',
  'versions',
  'summary',
  'requestedTitle',
  'titleOrigin',
  'titleAttempted',
  'pendingOperation',
  'paused',
  'practice', // a practice take's goal
  'captureSessionId', // a practice take's live session, to know it after a restart
  'liveWaitUntil', // a restored take keeps its deadline across launches
  'feedback', // a practice take's feedback, once made
  'takeOf', // a take: the recording it continues, and from when
  'take', // a recording's joined take, once made
  'screen', // what is on screen, read once for the agent
  'discardedAt', // when the person discarded it; hidden, and deleted from VideoDB 7 days on
  'turns', // Turn into: what has been written from the recording, by kind
];

// Disk keeps completed results. A retained library can also have a live request
// that will still write its answer when this account returns.
const keptTurns = (turns, working) =>
  Object.fromEntries(
    Object.entries(turns || {}).filter(([kind, t]) =>
      t?.status === 'ready' || (t?.status === 'working' && working?.(kind)),
    ),
  );

// Whether a record's field is kept in library.json: a change to any other field (an upload's
// progress, signed links) needs no write.
const persisted = (key) => fields.includes(key);
// A practice take whose feedback was not finished in this run of its account's library never
// gets it: after a restart, or as an account comes back while the review it waited for has ended.
function settled(record, working) {
  const restored = record.turns ? { ...record, turns: keptTurns(record.turns, working) } : record;
  return record.practice && record.feedback?.status !== 'ready'
    ? { ...restored, feedback: { status: 'failed', goal: record.practice.goal || '' } }
    : restored;
}

// The file is read when the library is first needed, not when Record.md starts.
function createRecordingCache(file) {
  let scopes = {};
  let warning = null;
  let read = false;
  // Scopes as parsed from the file and not yet handed out: nothing else holds them, so the
  // first load needs no copy.
  let fresh = new Set();
  function readFile() {
    if (read) return;
    read = true;
    if (!file || !fs.existsSync(file)) return;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (
        saved.version !== 1 ||
        !saved.scopes ||
        typeof saved.scopes !== 'object' ||
        Array.isArray(saved.scopes)
      )
        throw new Error();
      for (const [id, records] of Object.entries(saved.scopes)) {
        if (
          !/^[a-f0-9]{64}$/.test(id) ||
          !Array.isArray(records) ||
          !records.every(
            (r) =>
              r &&
              typeof r.id === 'string' &&
              typeof r.title === 'string' &&
              Array.isArray(r.marks),
          )
        )
          throw new Error();
      }
      scopes = saved.scopes;
      fresh = new Set(Object.keys(scopes));
    } catch {
      // Preserve local-only marks and metadata for inspection rather than overwriting corruption.
      fs.copyFileSync(file, `${file}.corrupt-${randomUUID()}`);
      warning =
        'The library cache was damaged. A copy was retained; cloud recordings and native pending jobs will be reloaded.';
    }
  }
  return {
    get warning() {
      readFile();
      return warning;
    },
    load(id) {
      readFile();
      const kept = fresh.delete(id) ? scopes[id] || [] : structuredClone(scopes[id] || []);
      // Versions and silences are kept only here, so they are checked as they are read.
      return kept.map((record) => ({
        ...settled(record),
        // A take still being joined when Record.md closed is never finished: it can be tried again.
        ...(record.take?.status === 'joining' ? { take: { ...record.take, status: 'error' } } : {}),
        ...(record.quiet !== undefined ? { quiet: spans(record.quiet) } : {}),
        ...(record.versions !== undefined
          ? { versions: storedVersions(record.versions) }
          : {}),
      }));
    },
    save(id, records) {
      if (!/^[a-f0-9]{64}$/.test(id))
        throw new ServiceError('storage', 'The account scope is unavailable.');
      readFile();
      const projected = records.map((r) =>
        Object.fromEntries(
          fields
            .filter((key) => r[key] !== undefined)
            // Feedback still being made is not kept: after a restart it would never finish.
            .filter((key) => key !== 'feedback' || r.feedback?.status !== 'pending')
            .map((key) => [key, key === 'turns' ? keptTurns(r.turns) : r[key]]),
        ),
      );
      const next = { ...scopes, [id]: projected };
      try {
        if (file)
          atomicWrite(file, JSON.stringify({ version: 1, scopes: next }));
      } catch {
        throw new ServiceError('storage', SAVE_FAILED);
      }
      scopes = next;
      fresh.delete(id);
    },
  };
}

module.exports = { createRecordingCache, persisted, settled, SAVE_FAILED };
