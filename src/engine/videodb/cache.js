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
  'continueLater',
  'titleOrigin',
  'titleAttempted',
  'pendingOperation',
  'paused',
  'practice', // a practice take's goal
  'captureSessionId', // a practice take's live session, to know it after a restart
  'feedback', // a practice take's feedback, once made
  'takeOf', // a take: the recording it continues, and from when
  'take', // a recording's joined take, once made
  'screen', // what is on screen, read once for the agent
  'discardedAt', // when the person discarded it; hidden, and deleted from VideoDB 7 days on
  'turns', // Turn into: what has been written from the recording, by kind
];

// What signing out leaves of a recording the recorder has not yet sent to VideoDB: enough to
// finish it as it would have been at the next sign-in to the same account (its place, the
// title asked for, set aside or not, a practice take's goal, the take it continues, a discard,
// and the notes made while recording). Its transcript and the rest come once it is in VideoDB.
const unsentFields = [
  'id',
  'sessionId',
  'recordingId',
  'captureSessionId',
  'title',
  'requestedTitle',
  'titleOrigin',
  'duration',
  'createdAt',
  'status',
  'jobStage',
  'marks',
  'pauses',
  'paused',
  'continueLater',
  'practice',
  'takeOf',
  'discardedAt',
];
const unsent = (r) => r.recordingId && !r.videoId;

// Turn into's results that are written; one still being written would never finish after a restart.
const keptTurns = (turns) =>
  Object.fromEntries(
    Object.entries(turns || {}).filter(([, t]) => t?.status === 'ready'),
  );

function createRecordingCache(file) {
  let scopes = {};
  let warning = null;
  if (file && fs.existsSync(file)) {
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
    } catch {
      // Preserve local-only marks and metadata for inspection rather than overwriting corruption.
      fs.copyFileSync(file, `${file}.corrupt-${randomUUID()}`);
      warning =
        'The library cache was damaged. A copy was retained; cloud recordings and native pending jobs will be reloaded.';
    }
  }
  function write(next) {
    try {
      if (file)
        atomicWrite(file, JSON.stringify({ version: 1, scopes: next }));
    } catch {
      throw new ServiceError('storage', SAVE_FAILED);
    }
    scopes = next;
  }
  return {
    warning,
    load(id) {
      // Versions and silences are kept only here, so they are checked as they are read.
      return structuredClone(scopes[id] || []).map((record) => ({
        ...record,
        // A practice take whose feedback was not finished before Record.md closed never gets it.
        ...(record.practice && record.feedback?.status !== 'ready'
          ? { feedback: { status: 'failed', goal: record.practice.goal || '' } }
          : {}),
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
      const projected = records.map((r) =>
        Object.fromEntries(
          fields
            .filter((key) => r[key] !== undefined)
            // Feedback still being made is not kept: after a restart it would never finish.
            .filter((key) => key !== 'feedback' || r.feedback?.status !== 'pending')
            .map((key) => [key, key === 'turns' ? keptTurns(r.turns) : r[key]]),
        ),
      );
      write({ ...scopes, [id]: projected });
    },
    // Signing out: the account's library leaves this computer, other accounts' stay. Only the
    // recordings the recorder still has to send are kept, and only what finishing them needs.
    forget(id, records = []) {
      if (!/^[a-f0-9]{64}$/.test(id))
        throw new ServiceError('storage', 'The account scope is unavailable.');
      const kept = records
        .filter(unsent)
        .map((r) =>
          Object.fromEntries(unsentFields.filter((key) => r[key] !== undefined).map((key) => [key, r[key]])),
        );
      const { [id]: _, ...others } = scopes;
      write(kept.length ? { ...others, [id]: kept } : others);
    },
  };
}

module.exports = { createRecordingCache, SAVE_FAILED };
