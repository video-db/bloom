const { randomUUID } = require('node:crypto');
const { newRecord, discarded, CAPTURING_PHASES: CAPTURING } = require('./model');
const { ServiceError } = require('./errors');

// A recording that could not be processed on the connection is tried again by itself:
// after one, five and fifteen minutes, then every half hour, and at every launch.
const RETRY_MINUTES = [1, 5, 15, 30];
// The recorder is asked about recordings it is still sending every 3 s. While every one of them
// waits for a better connection, or listing fails, the wait doubles up to a minute.
const POLL_MS = 3000;
const MAX_POLL_MS = 60 * 1000;
// Give a restored live session one full recorder retry window to report back.
const LIVE_WAIT_MS = 24 * 60 * 60 * 1000;
const LIVE_GRACE_MS = 10 * 60 * 1000;
const LIVE_LATE_MS = 60 * 1000;
// Stages this run knows more precisely than the recorder's list does.
const KNOWN_STAGES = ['sending', 'registering', 'waiting-connection', 'playback'];

function createJobs(
  ctx,
  {
    service,
    recorder,
    onReady = () => {},
    onCaptureLost = () => {}, // the recording being made has ended without Stop
    retryDelay = (attempt) =>
      RETRY_MINUTES[Math.min(attempt, RETRY_MINUTES.length - 1)] * 60 * 1000,
  },
) {
  // Signing in again can start new waits before earlier ones answer.
  const newRun = () => ({ waiting: new Set(), completing: new Set() });
  let run = newRun();
  function forThisRun() {
    const started = run;
    const scope = ctx.scope();
    return () => started === run && !disposed && !leaving && scope === ctx.scope();
  }
  const later = new Map(); // record id -> { timer, attempt } for the next try
  const liveTimers = new Map();
  // Reconnecting replaces the timers, but must not give the same take another grace.
  const graceUntil = new Map();
  const graceKey = (id) => `${ctx.scope()}:${id}`;
  let poll = null;
  let pollAt = 0; // when the next ask is due
  let pollEvery = POLL_MS;
  let pollFailed = false;
  let disposed = false;
  let leaving = false; // Record.md is quitting or signing out: waits end, nothing has failed

  function tryLater(id) {
    // A failure is often heard twice (the event and the wait); one next try is enough.
    if (disposed || leaving || !ctx.find(id) || later.get(id)?.pending) return;
    const current = forThisRun();
    const attempt = later.has(id) ? later.get(id).attempt + 1 : 0;
    const timer = setTimeout(() => {
      later.get(id).pending = false;
      ctx.run(async () => {
        try {
          await retry(id);
        } catch {
          if (current()) tryLater(id);
        }
      });
    }, retryDelay(attempt));
    timer.unref?.();
    later.set(id, { timer, attempt, pending: true });
  }
  function clearRetries() {
    for (const { timer } of later.values()) clearTimeout(timer);
    later.clear();
  }
  function clearLive(id) {
    clearTimeout(liveTimers.get(id));
    liveTimers.delete(id);
  }
  function clearLiveTimers() {
    for (const timer of liveTimers.values()) clearTimeout(timer);
    liveTimers.clear();
  }
  const expiredLive = (record) =>
    record.captureSessionId && record.status === 'error' && record.liveWaitUntil <= Date.now();
  const waitingLive = (record) =>
    record?.captureSessionId && !record.videoId && !record.paused && record.status === 'processing';
  function watchLive(record, { restart = false, wake = false } = {}) {
    const { id } = record;
    const stillHere = forThisRun();
    const now = Date.now();
    const until = !restart && Number.isFinite(record.liveWaitUntil)
      ? Math.min(record.liveWaitUntil, now + LIVE_WAIT_MS)
      : now + LIVE_WAIT_MS;
    const inGrace = until <= now;
    clearLive(id);
    const expire = () => {
      if (!stillHere()) return;
      liveTimers.delete(id);
      const current = ctx.find(id);
      if (!waitingLive(current)) return;
      // A timer that counted sleep can run before resume. Only the original
      // deadline gets grace, even when the grace timer itself runs late.
      if (!inGrace && Date.now() - until >= LIVE_LATE_MS)
        return watchLive(current, { wake: true });
      settled(id);
      ctx.update(id, { status: 'error', jobStage: 'failed' });
    };
    // Retry still needs the original library deadline.
    let due = until;
    if (inGrace) {
      const key = graceKey(id);
      due = graceUntil.get(key) ?? now + LIVE_GRACE_MS;
      if (due <= now) return expire();
      graceUntil.set(key, due);
    } else {
      graceUntil.delete(graceKey(id));
    }
    if (!wake)
      ctx.update(id, {
        status: 'processing', jobStage: 'waiting-connection', progress: null, liveWaitUntil: until,
      });
    const timer = setTimeout(expire, due - now);
    timer.unref?.();
    liveTimers.set(id, timer);
  }
  // Live sessions never appear in the managed list. Start their deadlines even
  // if listing fails, before the recorder can deliver any fresh events.
  function restoreLive() {
    clearLiveTimers();
    for (const record of ctx.get().recordings)
      if (waitingLive(record)) watchLive(record);
  }
  function recheckLiveWaits() {
    if (disposed || leaving) return;
    // Only restored waits have timers. A wake must not start one for a new capture.
    for (const id of [...liveTimers.keys()]) {
      const record = ctx.find(id);
      if (waitingLive(record)) watchLive(record, { wake: true });
      else clearLive(id);
    }
  }
  function settled(id) {
    clearLive(id);
    graceUntil.delete(graceKey(id));
    clearTimeout(later.get(id)?.timer);
    later.delete(id);
  }
  // The connection let a recording down: it waits for a better one, and nothing blocks.
  // `recorderRetrying`: the recorder is trying again by itself, so Record.md only shows it.
  function waitForConnection(identity, { recorderRetrying = false } = {}) {
    const record = forJob(identity);
    if (!record || record.paused || expiredLive(record)) return;
    const { sessionId } = record;
    ctx.update(record.id, {
      status: 'processing',
      jobStage: 'waiting-connection',
      progress: null,
    });
    if (
      ctx.get().sessionId === sessionId &&
      ['saving', 'processing-error'].includes(ctx.get().phase)
    )
      ctx.set({ phase: 'idle', problem: null, upload: null });
    if (!recorderRetrying && !liveTimers.has(record.id)) tryLater(record.id);
  }

  function forSession(sessionId) {
    return ctx.get().recordings.find((r) => r.sessionId === sessionId);
  }
  // The recorder names a recording by its id; Record.md's own session id is known only to the
  // run that started it.
  const forJob = ({ recordingId, sessionId } = {}) =>
    (recordingId &&
      ctx.get().recordings.find((r) => r.recordingId === recordingId)) ||
    (sessionId && forSession(sessionId));
  async function complete(payload) {
    const record = payload?.result?.videoId && forJob(payload);
    const { completing } = run;
    if (leaving || disposed || !record || completing.has(record.sessionId)) return;
    if (record.videoId === payload.result.videoId && record.status === 'ready')
      return;
    const sessionId = record.sessionId;
    completing.add(sessionId);
    const current = forThisRun();
    try {
      ctx.update(record.id, {
        videoId: payload.result.videoId,
        recordingId: payload.recordingId,
        jobStage: 'playback',
        status: 'processing',
      });
      const video = await service.getPlayback(payload.result.videoId);
      if (!current()) return;
      if (!video.streamUrl) throw new Error('playback pending');
      ctx.update(record.id, {
        status: 'ready',
        jobStage: 'complete',
        progress: null,
        streamUrl: video.streamUrl,
        playerUrl: video.playerUrl,
        title: record.requestedTitle || video.title,
        duration: video.duration || record.duration,
      });
      // Discarded: nothing to show, and the bar is ready for the next one (while it is still
      // being stopped, the discard does that once the stop is confirmed).
      if (ctx.get().sessionId === sessionId && discarded(ctx.find(record.id))) {
        if (!CAPTURING.includes(ctx.get().phase))
          ctx.set({ phase: 'idle', sessionId: null, upload: null, problem: null, result: null });
      } else if (ctx.get().sessionId === sessionId) {
        const ready = ctx.find(record.id);
        ctx.set({
          phase: 'finished',
          upload: null,
          problem: null,
          elapsed: ready.duration,
          result: {
            id: ready.id,
            title: ready.title,
            duration: ready.duration,
            stage: 0,
          },
        });
      }
      if (record.requestedTitle && video.title !== record.requestedTitle) {
        try {
          await service.rename(video.id, record.requestedTitle);
          if (!current()) return;
          ctx.update(record.id, { title: record.requestedTitle });
          if (ctx.get().result?.id === record.id)
            ctx.set({
              result: { ...ctx.get().result, title: record.requestedTitle },
            });
        } catch {
          if (!current()) return;
          ctx.update(record.id, { pendingOperation: 'rename' });
          ctx.set({
            notice:
              'Your video is ready to play. The requested name change needs to be checked.',
          });
        }
      }
      settled(record.id);
      onReady(record.id);
    } catch {
      if (!current()) return;
      // In VideoDB, but playback is not confirmed yet: checked again by itself.
      ctx.update(record.id, { status: 'processing', jobStage: 'playback' });
      tryLater(record.id);
    } finally {
      completing.delete(sessionId);
    }
  }
  function failed(sessionId, kind = 'processing') {
    const record = forSession(sessionId);
    // A set-aside recording's old wait ends when the recorder restarts; that is not a failure.
    if (!record || record.paused) return;
    if (
      ctx.get().sessionId === sessionId &&
      ['starting', 'recording', 'paused', 'stopping'].includes(ctx.get().phase)
    ) {
      ctx.set({
        phase: 'stopped',
        problem: {
          kind: 'capture-unknown',
          message:
            'The local recording failed. Capture stop has not been confirmed; use Stop before starting again.',
        },
      });
      onCaptureLost();
    } else if (ctx.get().sessionId === sessionId)
      ctx.set({
        phase: 'processing-error',
        problem: {
          kind,
          message: 'This recording can’t be processed.',
        },
      });
    ctx.update(record.id, {
      status: 'error',
      jobStage: record.videoId ? 'playback' : 'failed',
    });
  }
  // Both recorder events and polls report fractions. Only a new stage or whole percent
  // changes what the windows show, and sending it copies the entire library.
  function progressPatch(record, progress) {
    const jobStage = progress >= 1 ? 'registering' : 'sending';
    if (
      record.status === 'processing' &&
      record.jobStage === jobStage &&
      Number.isFinite(record.progress) &&
      Math.floor(record.progress * 100) === Math.floor(progress * 100)
    )
      return null;
    return { jobStage, progress };
  }
  async function event(name, payload) {
    const record = forJob(payload);
    if (!record) return;
    if (name === 'processing-complete') return complete(payload);
    if (expiredLive(record)) return;
    if (name === 'recording-progress') {
      const waited = record.jobStage === 'waiting-connection';
      const patch = progressPatch(record, payload.progress);
      if (!patch) return;
      ctx.update(record.id, { status: 'processing', ...patch });
      // Sending again after a wait for a better connection: the poll, slowed down while
      // offline, asks every 3 s again from now.
      if (waited) schedule();
      return;
    }
    if (name === 'local-recording-ready') {
      ctx.update(record.id, {
        recordingId: payload.recordingId,
        jobStage: 'awaiting_token',
      });
      schedule();
    }
    if (
      ['recording-relay-failed', 'recording-token-error'].includes(name) &&
      !payload.permanent
    )
      return waitForConnection(payload, { recorderRetrying: !!payload.retrying });
    if (
      [
        'local-recording-failed',
        'recording-relay-failed',
        'recording-token-error',
      ].includes(name)
    )
      failed(record.sessionId);
  }
  const beingSent = (r) =>
    !r.videoId && r.recordingId && r.status !== 'error' && !r.paused;
  // Asked from outside (a recording is ready to send, or waited for): soon, whatever the wait
  // was. `after`: the next ask of the poll itself.
  function schedule(after = POLL_MS) {
    if (disposed || leaving) return;
    if (after === POLL_MS) pollEvery = POLL_MS;
    if (poll) {
      if (pollAt <= Date.now() + after) return;
      clearTimeout(poll);
    }
    const current = forThisRun();
    pollAt = Date.now() + after;
    poll = setTimeout(() => {
      poll = null;
      if (!current()) return;
      ctx.run(async () => {
        try {
          await recover(false);
        } catch (error) {
          if (!current()) return;
          scheduleNext(true);
          if (pollFailed) return;
          pollFailed = true;
          throw error;
        }
        if (!current()) return;
        pollFailed = false;
        scheduleNext(false);
      });
    }, after);
  }
  function scheduleNext(listFailed) {
    const sending = ctx.get().recordings.filter(beingSent);
    if (!sending.length) return;
    const offline = sending.every((r) => r.jobStage === 'waiting-connection');
    pollEvery = listFailed || offline ? Math.min(pollEvery * 2, MAX_POLL_MS) : POLL_MS;
    schedule(pollEvery);
  }
  function wait(identity) {
    const key = identity.sessionId || identity.recordingId;
    const { waiting } = run;
    if (waiting.has(key) || disposed || leaving) return;
    const current = forThisRun();
    waiting.add(key);
    ctx.run(async () => {
      try {
        const result = await recorder.wait(identity);
        if (current()) await complete(result);
      } catch (error) {
        // Quitting ends the wait; the recorder carries on and is asked again next launch.
        if (!current()) return;
        if (error?.permanent || error?.code === 'not-found')
          failed(forJob(identity)?.sessionId);
        else waitForConnection(identity);
      } finally {
        waiting.delete(key);
      }
    });
    schedule();
  }
  async function recover(startWaits = true) {
    if (leaving || disposed) return;
    const current = forThisRun();
    let jobs;
    try {
      jobs = await recorder.recover();
    } catch (error) {
      if (current()) throw error;
      return;
    }
    for (const job of jobs) {
      if (!current()) return;
      let record = forJob(job);
      // A start the recorder refused, or one that never captured (the desktop's share question
      // went unanswered), leaves a failed job with nothing in it: not a recording to show.
      const capturedNothing =
        job.stage === 'failed' &&
        !(
          Number(job.metadata?.duration_seconds ?? job.metadata?.durationSeconds) > 0
        );
      if (
        capturedNothing &&
        record &&
        !record.videoId &&
        String(record.sessionId).startsWith('recovered-')
      ) {
        // One an earlier Record.md recovered before this rule: it goes.
        ctx.records(ctx.get().recordings.filter((r) => r.id !== record.id));
        continue;
      }
      if (!record) {
        // Already in VideoDB, where the library finds it; Record.md may have deleted it since.
        if (job.stage === 'complete') continue;
        if (capturedNothing) continue;
        // The recorder lists only this account's recordings; one with no record is recovered.
        record = newRecord({
          id: `local-${randomUUID()}`,
          sessionId: job.sessionId || `recovered-${job.recordingId}`,
          title: 'Untitled recording',
        });
        record.recordingId = job.recordingId;
        ctx.records([record, ...ctx.get().recordings]);
      }
      if (job.stage === 'complete' && job.result?.videoId) {
        await complete(job);
        continue;
      }
      if (record.videoId) continue;
      if (record.paused) {
        ctx.update(record.id, { recordingId: job.recordingId });
        continue;
      }
      const measuredDuration = Number(
        job.metadata?.duration_seconds ?? job.metadata?.durationSeconds,
      );
      // The recorder lists a recording being sent, or waiting to be, as plain processing.
      // What this run already knows (how far the send has got, or that it waits for a
      // better connection) is kept, or the poll every few seconds would wipe it.
      const known =
        job.stage === 'processing' && KNOWN_STAGES.includes(record.jobStage);
      ctx.update(record.id, {
        recordingId: job.recordingId,
        // A measured send wins over any stage saved before.
        ...(Number.isFinite(job.progress)
          ? progressPatch(record, job.progress)
          : known ? {} : { jobStage: job.stage }),
        ...(Number.isFinite(measuredDuration) && measuredDuration > 0
          ? { duration: measuredDuration }
          : {}),
        status: job.stage === 'failed' ? 'error' : 'processing',
      });
      if (
        ctx.get().sessionId === record.sessionId &&
        ctx.get().phase === 'saving' &&
        (ctx.get().upload?.stage !== job.stage || ctx.get().upload?.progress !== null)
      )
        ctx.set({ upload: { stage: job.stage, progress: null } });
      if (startWaits && job.stage !== 'failed' && job.stage !== 'recording')
        wait({ recordingId: job.recordingId });
    }
    // Unfinished here but unknown to the recorder: made before the recorder sent recordings
    // itself. It will not finish by itself, so it is shown as needing recovery.
    if (!current()) return;
    const listed = new Set(jobs.map((job) => job.recordingId));
    for (const record of ctx.get().recordings)
      if (
        record.recordingId &&
        !record.videoId &&
        record.status !== 'error' &&
        !record.paused &&
        !listed.has(record.recordingId) &&
        record.sessionId !== ctx.get().sessionId &&
        !record.captureSessionId
      )
        ctx.update(record.id, { status: 'error', jobStage: 'failed' });
  }
  async function retry(id) {
    if (leaving || disposed) return;
    const stillHere = forThisRun();
    if (
      ['starting', 'recording', 'paused', 'stopping'].includes(ctx.get().phase)
    )
      throw new ServiceError(
        'busy',
        'Finish the current recording before recovering an older one.',
      );
    const record = ctx.find(id);
    if (!record) return;
    if (record.videoId) {
      const result = await service.reconcileRecording(record.videoId);
      if (!stillHere() || result.reconciliationNeeded) return;
      await complete({
        sessionId: record.sessionId,
        recordingId: record.recordingId,
        result: { videoId: record.videoId },
      });
      return;
    }
    if (expiredLive(record)) {
      if (record.recordingId) await recorder.relay(record.recordingId, record.sessionId);
      const current = ctx.find(id);
      if (!stillHere() || !current || current.videoId) return;
      watchLive(current, { restart: true });
      if (!record.recordingId) wait({ sessionId: record.sessionId });
      return;
    }
    if (!record.recordingId) return recover();
    ctx.update(id, {
      paused: false,
      status: 'processing',
      jobStage: 'awaiting_token',
    });
    // Recovering the recording just made: it is being processed again, not failed.
    if (
      record.sessionId === ctx.get().sessionId &&
      ctx.get().phase === 'processing-error'
    )
      ctx.set({ phase: 'saving', problem: null });
    await recorder.relay(record.recordingId, record.sessionId);
    if (stillHere()) wait({ recordingId: record.recordingId });
  }
  return {
    event,
    restoreLive,
    recheckLiveWaits,
    wait,
    recover,
    retry,
    get leaving() { return leaving; },
    // Record.md is about to stop the recorder: the waits that end are not failures.
    leave() {
      leaving = true;
      run = newRun();
      clearLiveTimers();
      clearTimeout(poll);
      poll = null;
      clearRetries();
    },
    stay({ resume = false } = {}) {
      leaving = false;
      if (resume) {
        restoreLive();
        if (ctx.get().recordings.some(beingSent)) schedule();
        for (const record of ctx.get().recordings)
          if (record.videoId && record.status === 'processing') tryLater(record.id);
      } else pollFailed = false;
    },
    dispose() {
      disposed = true;
      clearLiveTimers();
      graceUntil.clear();
      clearTimeout(poll);
      poll = null;
      clearRetries();
    },
  };
}

module.exports = { createJobs };
