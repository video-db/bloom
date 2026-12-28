const { capabilitiesFor } = require('../capabilities');

function initialState() {
  return {
    sample: false,
    capabilities: capabilitiesFor('v1'),
    account: { status: 'signed-out', label: '' }, // signed-out | checking | signed-in | invalid | offline
    recorder: { status: 'idle', message: '' }, // idle | preparing | ready | failed
    online: true,
    phase: 'idle',
    sessionId: null,
    elapsed: 0,
    purpose: '',
    take: null, // { of, from, title } while a take is being started
    practice: { on: false, goal: '' }, // Practice mode for the next recording, and its goal
    coach: null, // live tips during a practice take (see practice.js)
    sources: {
      screen: '',
      mic: true,
      microphone: '',
      systemAudio: false,
      camera: false,
      window: '', // the id of a single window to record instead of the display
    },
    channels: { displays: [], mics: [], systemAudio: [] },
    muted: { mic: false, systemAudio: false }, // a sound source silenced during this recording
    reselect: '', // source warning kept until a new choice
    windowHidden: false, // a recorded window is blanked with a plain card for now
    windows: { supported: false, list: [] }, // open windows: [{ id, app, title, width, height }]
    permissions: { screen: false, mic: false, camera: false },
    recordings: [],
    collections: [], // [{ id, name, bloom }] from VideoDB
    credits: null, // VideoDB credit balance, once known
    browsing: null, // another collection being looked at: { id, name, status, recordings }
    search: { query: '', status: 'idle', results: [] },
    recent: [],
    pending: [],
    marks: [],
    moments: [],
    live: [],
    trim: 0,
    upload: null,
    result: null,
    problem: null,
    notice: '',
    busy: false,
  };
}

function newRecord({ id, sessionId, title, duration = 0, marks = [] }) {
  return {
    id,
    sessionId,
    title: title || 'Untitled recording',
    duration,
    marks,
    createdAt: Date.now(),
    status: 'processing',
    jobStage: 'finalizing',
    transcript: '',
    transcriptStatus: 'not-requested',
    trim: 0,
    silence: 0,
    filler: 0,
    chips: [],
  };
}

// A recording Record.md made that VideoDB does not have yet.
const unfinished = (r) => !r.videoId && r.status !== 'ready';

// A discarded recording is kept, hidden, for this long, so it can be restored; then it is
// deleted from VideoDB at the next launch.
const KEEP_DISCARDED_MS = 7 * 24 * 60 * 60 * 1000;
const discarded = (r) => Number.isFinite(r?.discardedAt);

// The recorder's phases, named once for the engine and main.
// Nothing being recorded: a recording may start, and signing out or an update may go ahead.
const IDLE_PHASES = ['idle', 'finished', 'processing-error'];
// A recording running, paused or not.
const LIVE_PHASES = ['recording', 'paused'];
// Capture may be running: from Start until its Stop is confirmed. `stopped` is a Stop or
// Resume the recorder did not confirm.
const CAPTURING_PHASES = ['starting', 'recording', 'paused', 'stopping', 'stopped'];

// True when a new recording may start: nothing is being captured, and the last recording's
// file, if there is one, is safely on this Mac (it has a recorder id). What happens to that
// file afterwards is background work and never stands in the way.
function canStart(state) {
  if (IDLE_PHASES.includes(state.phase))
    return true;
  if (state.phase !== 'saving') return false;
  return !!state.recordings.find((r) => r.sessionId === state.sessionId)
    ?.recordingId;
}

// True when signing out may happen: nothing is being recorded or finished, and no recording
// is being processed at this moment. A recording that needs recovery will not finish by
// itself, so it never stands in the way.
function canSignOut(state) {
  return (
    IDLE_PHASES.includes(state?.phase) &&
    !(state.pending || []).some((p) => p.status === 'processing')
  );
}

// The name a recording gets until someone renames it: when it was made.
function datedTitle(date) {
  const day = date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });
  const time = date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `Recording · ${day}, ${time}`;
}

function pending(records) {
  return records
    .filter((r) => r.recordingId && !r.videoId && r.jobStage !== 'recording')
    .map((r) => ({
      id: r.id,
      title: r.title,
      duration: r.duration,
      stage: r.jobStage,
      videoId: r.videoId || null,
      status:
        r.status === 'error'
          ? 'failed'
          : r.jobStage === 'waiting-connection'
            ? 'connection'
            : r.paused
              ? 'waiting'
              : 'processing',
      progress: r.progress ?? null,
      // Still processed, but not shown: the person threw it away.
      discarded: discarded(r),
    }));
}

module.exports = {
  initialState,
  newRecord,
  datedTitle,
  pending,
  unfinished,
  discarded,
  KEEP_DISCARDED_MS,
  canStart,
  canSignOut,
  IDLE_PHASES,
  LIVE_PHASES,
  CAPTURING_PHASES,
};
