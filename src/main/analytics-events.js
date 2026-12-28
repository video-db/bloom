// Which usage events happen, worked out from the commands main passes to the engine and the
// state the engine sends back. It reads only the facts the catalogue names (where a start came
// from, which sources, a band of length, a result, a reason from a fixed list), never a title,
// transcript, note or name. track(name, props) is the sender's (analytics.js).
const { durationBand, MAKE_KINDS } = require('./analytics-catalogue');

const LIVE = ['recording', 'paused'];
// A start that has not reached the recorder by then was refused before it began, or never ran.
const START_WAIT_MS = 30_000;

// Where a start came from: the window that sent it, or none for the shortcut (and its command
// line). The main window sends Record only from the recorder bar docked in it.
const SOURCES = { bar: 'bar', main: 'bar', panel: 'panel', onboarding: 'setup' };
const sourceOf = (origin) => (origin ? SOURCES[origin] || 'other' : 'shortcut');

// A problem as one comparable value: states are copies, so the same problem is a new object.
const problemKey = (p) => (p ? `${p.kind || ''}\0${p.message || ''}` : '');

function startFailure(state) {
  const { kind, reason } = state.problem || {};
  if (reason === 'plan-limit') return 'plan_limit';
  if (reason === 'insufficient-credit') return 'insufficient_credit';
  if (kind === 'permission') return 'permission';
  if (kind === 'recorder-busy') return 'recorder_busy';
  if (kind === 'source' && state.sources?.mic && !state.channels?.mics?.length) return 'no_mic';
  if (['unavailable', 'timeout', 'offline'].includes(kind)) return 'network';
  return 'other';
}

// A sign-in that did not finish, by the engine's code (browser-sign-in.js, errors.js).
const SIGN_IN_REASONS = {
  cancelled: 'cancelled',
  network: 'network',
  offline: 'network',
  timeout: 'timeout',
  rejected: 'refused',
  unsafe: 'refused',
  unfinished: 'refused',
  'invalid-client': 'refused',
  authentication: 'refused',
  unavailable: 'unavailable',
  'sign-in-unavailable': 'unavailable',
};
const signInReason = (kind) => SIGN_IN_REASONS[kind] || 'other';

// Why a recording could not be made into a video: the stage it was at.
function failReason(before = {}, after = {}) {
  if (after.jobStage === 'start-unknown') return 'capture';
  if (after.jobStage === 'playback') return 'processing';
  if (['sending', 'registering', 'waiting-connection'].includes(before.jobStage)) return 'upload';
  if (['recording', 'finalizing'].includes(before.jobStage)) return 'capture';
  if (before.jobStage === 'processing' || before.jobStage === 'complete') return 'processing';
  if (after.jobStage === 'failed') return 'lost';
  return 'other';
}

// What a version made in Make changes, from the command's switches and edits (validate.js).
function makeKinds(args = {}) {
  const has = {
    silences: args.silences === true,
    captions: args.subtitles === true,
    title: args.title === true,
    chapters: args.chapters === true,
    end_card: args.end === true,
    crop: !!args.crop,
    frame: args.frame === true,
    zoom: Array.isArray(args.zooms) && args.zooms.length > 0,
    hide: Array.isArray(args.hides) && args.hides.length > 0,
    trim: !!args.trim,
    cut: Array.isArray(args.manual) && args.manual.length > 0,
  };
  return MAKE_KINDS.filter((kind) => has[kind]);
}

const settled = (status) => status === 'ready' || status === 'error';
const result = (status) => (status === 'ready' ? 'ready' : 'failed');

// track: the sender's. remember: what is kept between launches (firsts). closing(): Record.md
// is quitting or the system is ending it. onPlan(plan): VideoDB has said which plan this is.
function createUsageEvents({
  track = () => {},
  remember = () => ({}),
  closing = () => false,
  onPlan = () => {},
  now = Date.now,
} = {}) {
  let last = null;
  let start = null; // { source, at, began, problem } from Record to its outcome
  let stopCause = null; // what the next Stop is: 'user', 'discard', 'sleep'
  let signIn = null; // { failed } from Sign in to its outcome
  const kinds = new Map(); // recording id -> what the version being made changes

  // A command, as it goes to the engine. origin: the window role it came from, or null.
  function command(name, args = {}, origin = null) {
    const state = last || {};
    // Only when a recording may start: a Record pressed during one changes nothing.
    const between = ['idle', 'finished', 'processing-error', 'saving'].includes(state.phase);
    if (between && (name === 'start' || name === 'recordAnotherTake' || name === 'recordTake')) {
      const source =
        name === 'recordTake'
          ? 'take'
          : name === 'recordAnotherTake' || state.practice?.on
            ? 'practice'
            : sourceOf(origin);
      start = { source, at: now(), began: false, problem: problemKey(state.problem) };
    }
    if (name === 'stop' && !stopCause) stopCause = 'user';
    if (name === 'discardRecording' && LIVE.includes(state.phase)) {
      stopCause = 'discard';
      track('recording_discarded');
    }
    if (name === 'deleteRecording') track('recording_deleted');
    if (name === 'makeVersion' && typeof args.id === 'string') kinds.set(args.id, makeKinds(args));
    if (name === 'signInWithBrowser' || name === 'signIn') signIn = { failed: false };
  }

  // A long sleep is about to stop the recording (lifecycle.js watchSleep).
  function sleptLong() {
    stopCause = 'sleep';
  }

  function started(state) {
    track('recording_started', {
      source: start.source,
      mode: state.sources?.window ? 'window' : 'display',
      mic: !!state.sources?.mic,
      system_audio: !!state.sources?.systemAudio,
      camera: !!state.sources?.camera,
      ai_assist: start.source === 'practice' || !!state.practice?.on,
    });
    start = null;
  }

  function watchStart(prev, state) {
    if (!start) return;
    if (state.phase === 'starting') start.began = true;
    if (LIVE.includes(state.phase) && !LIVE.includes(prev.phase)) return started(state);
    const problem = problemKey(state.problem);
    // A refusal still showing from before is not counted again until it changes.
    if (problem && problem !== start.problem && ['idle', 'stopped', 'finished', 'processing-error'].includes(state.phase)) {
      const reason = startFailure(state);
      track('recording_start_failed', { reason });
      if (reason === 'plan_limit') onPlan('free');
      start = null;
      return;
    }
    if (start.began && state.phase === 'idle' && !problem) start = null; // cancelled
    else if (!start.began && now() - start.at > START_WAIT_MS) start = null;
  }

  function watchStop(prev, state) {
    if (!LIVE.includes(prev.phase) || LIVE.includes(state.phase)) return;
    const kind = state.problem?.kind;
    const reason =
      state.phase === 'stopped' && ['recorder-exited', 'capture-unknown'].includes(kind)
        ? 'failed'
        : closing()
          ? 'quit'
          : stopCause || 'recorder';
    track('recording_stopped', { duration_band: durationBand(prev.elapsed), reason });
    stopCause = null;
  }

  function watchSignIn(prev, state) {
    if (!signIn) return;
    if (state.account?.status === 'signed-in' && prev.account?.status !== 'signed-in') {
      track('sign_in', { result: 'success' });
      signIn = null;
      return;
    }
    if (prev.account?.status === 'checking' && state.account?.status !== 'checking') signIn.failed = true;
    // The reason follows the account's state in the next change (engine.js ctx.run).
    if (signIn.failed && state.problem && problemKey(state.problem) !== problemKey(prev.problem)) {
      const reason = signInReason(state.problem.kind);
      track('sign_in', { result: reason === 'cancelled' ? 'cancelled' : 'failure', reason });
      signIn = null;
    }
  }

  function watchRecords(prev, state) {
    const before = new Map();
    for (const r of [...(prev.recordings || []), ...(prev.browsing?.recordings || [])]) before.set(r.id, r);
    for (const r of state.recordings || []) {
      const p = before.get(r.id);
      if (!p) continue;
      const hidden = Number.isFinite(r.discardedAt);
      if (p.status !== 'ready' && r.status === 'ready' && r.videoId && !hidden) {
        track('recording_ready', { duration_band: durationBand(r.duration) });
        if (!remember().first_ready) {
          remember({ first_ready: true });
          track('first_recording');
        }
      }
      if (p.status !== 'error' && r.status === 'error' && !r.paused && !hidden)
        track('recording_failed', { reason: failReason(p, r) });
    }
    for (const r of [...(state.recordings || []), ...(state.browsing?.recordings || [])]) {
      const p = before.get(r.id);
      if (!p) continue;
      if (p.making?.status === 'working' && settled(r.making?.status)) {
        track('make_version', { kinds: kinds.get(r.id) || [], result: result(r.making.status) });
        kinds.delete(r.id);
      }
      if (p.agent?.status === 'working' && settled(r.agent?.status))
        track('agent_plan', { result: result(r.agent.status) });
      for (const [kind, turn] of Object.entries(r.turns || {}))
        if (p.turns?.[kind]?.status === 'working' && settled(turn?.status))
          track('turn_into', { kind, result: result(turn.status) });
    }
  }

  // Every state the engine sends.
  function observe(state) {
    const prev = last;
    last = state;
    if (!prev || !state) return;
    watchSignIn(prev, state);
    watchStart(prev, state);
    watchStop(prev, state);
    watchRecords(prev, state);
    if (state.problem?.kind === 'recorder-exited' && prev.problem?.kind !== 'recorder-exited')
      track('error', { area: 'recorder', code: 'exited' });
  }

  return { command, observe, sleptLong };
}

// Electron's reason for a renderer or helper process that went away, as an error event, or null
// for one that ended cleanly.
function processGone(area, reason) {
  if (!reason || reason === 'clean-exit') return null;
  return { area, code: String(reason).replace(/-/g, '_') };
}

const CHILD_AREAS = { GPU: 'gpu', Utility: 'utility' };
const childArea = (type) => CHILD_AREAS[type] || 'other';

module.exports = { createUsageEvents, makeKinds, startFailure, processGone, childArea };
