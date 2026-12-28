const { randomUUID } = require('node:crypto');
const { newRecord, unfinished, discarded, CAPTURING_PHASES: CAPTURING } = require('./model');
const { ServiceError } = require('./errors');

// A recording that could not be processed on the connection is tried again by itself:
// after one, five and fifteen minutes, then every half hour, and at every launch.
const RETRY_MINUTES = [1, 5, 15, 30];
// The recorder is asked about recordings it is still sending every 3 s. While every one of them
// waits for a better connection (offline), the wait between asks doubles, up to a minute.
const POLL_MS = 3000;
const MAX_POLL_MS = 60 * 1000;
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
  const waiting = new Set();
  const completing = new Set();
  const later = new Map(); // record id -> { timer, attempt } for the next try
  let poll = null;
  let pollAt = 0; // when the next ask is due
  let pollEvery = POLL_MS;
  let disposed = false;
  let leaving = false; // Record.md is quitting or signing out: waits end, nothing has failed

  function tryLater(id) {
    // A failure is often heard twice (the event and the wait); one next try is enough.
    if (disposed || !ctx.find(id) || later.get(id)?.pending) return;
    const attempt = later.has(id) ? later.get(id).attempt + 1 : 0;
    const timer = setTimeout(() => {
      later.get(id).pending = false;
      ctx.run(async () => {
        try {
          await retry(id);
        } catch {
          tryLater(id); // still capturing, or the connection again: the next try
        }
      });
    }, retryDelay(attempt));
    timer.unref?.();
    later.set(id, { timer, attempt, pending: true });
  }
  function settled(id) {
    clearTimeout(later.get(id)?.timer);
    later.delete(id);
  }
  // The connection let a recording down: it waits for a better one, and nothing blocks.
  // `recorderRetrying`: the recorder is trying again by itself, so Record.md only shows it.
  function waitForConnection(identity, { recorderRetrying = false } = {}) {
    const record = forJob(identity);
    if (!record || record.paused) return;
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
    if (!recorderRetrying) tryLater(record.id);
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
    if (!record || completing.has(record.sessionId)) return;
    if (record.videoId === payload.result.videoId && record.status === 'ready')
      return;
    const sessionId = record.sessionId;
    completing.add(sessionId);
    const scope = ctx.scope();
    try {
      ctx.update(record.id, {
        videoId: payload.result.videoId,
        recordingId: payload.recordingId,
        jobStage: 'playback',
        status: 'processing',
      });
      const video = await service.getPlayback(payload.result.videoId);
      if (scope !== ctx.scope()) return;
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
          if (scope !== ctx.scope()) return;
          ctx.update(record.id, { title: record.requestedTitle });
          if (ctx.get().result?.id === record.id)
            ctx.set({
              result: { ...ctx.get().result, title: record.requestedTitle },
            });
        } catch {
          if (scope === ctx.scope()) {
            ctx.update(record.id, { pendingOperation: 'rename' });
            ctx.set({
              notice:
                'Your video is ready to play. The requested name change needs to be checked.',
            });
          }
        }
      }
      settled(record.id);
      onReady(record.id);
      continueSetAside();
    } catch {
      if (scope !== ctx.scope()) return;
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
    continueSetAside();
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
    const scope = ctx.scope();
    const current = () => !disposed && !leaving && scope === ctx.scope();
    pollAt = Date.now() + after;
    poll = setTimeout(() => {
      poll = null;
      if (!current()) return;
      ctx.run(async () => {
        let recovered = false;
        try {
          await recover(false);
          recovered = true;
        } catch (error) {
          if (current()) throw error;
        } finally {
          if (current()) {
            const sending = ctx.get().recordings.filter(beingSent);
            if (sending.length) {
              const offline = sending.every((r) => r.jobStage === 'waiting-connection');
              pollEvery = !recovered || offline ? Math.min(pollEvery * 2, MAX_POLL_MS) : POLL_MS;
              schedule(pollEvery);
            }
          }
        }
      });
    }, after);
  }
  function wait(identity) {
    const key = identity.sessionId || identity.recordingId;
    if (waiting.has(key) || disposed) return;
    waiting.add(key);
    ctx.run(async () => {
      try {
        await complete(await recorder.wait(identity));
      } catch (error) {
        // Quitting ends the wait; the recorder carries on and is asked again next launch.
        if (leaving || disposed) return;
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
    const scope = ctx.scope();
    const jobs = await recorder.recover();
    for (const job of jobs) {
      if (scope !== ctx.scope() || disposed) return;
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
      const measured = Number.isFinite(job.progress);
      const known =
        job.stage === 'processing' && KNOWN_STAGES.includes(record.jobStage);
      ctx.update(record.id, {
        recordingId: job.recordingId,
        // A measured send wins over any stage saved before.
        ...(measured ? progressPatch(record, job.progress) : known ? {} : { jobStage: job.stage }),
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
    if (scope !== ctx.scope() || disposed) return;
    const listed = new Set(jobs.map((job) => job.recordingId));
    // A practice take is a live session, which the recorder does not list by owner: while this
    // run waits for it, it is being sent, not lost.
    const sending = (record) => record.captureSessionId && waiting.has(record.sessionId);
    for (const record of ctx.get().recordings)
      if (
        record.recordingId &&
        !record.videoId &&
        record.status !== 'error' &&
        !record.paused &&
        !listed.has(record.recordingId) &&
        record.sessionId !== ctx.get().sessionId &&
        !sending(record)
      )
        ctx.update(record.id, { status: 'error', jobStage: 'failed' });
    if (startWaits) continueSetAside();
  }
  async function retry(id) {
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
      if (result.reconciliationNeeded) return;
      await complete({
        sessionId: record.sessionId,
        recordingId: record.recordingId,
        result: { videoId: record.videoId },
      });
      return;
    }
    if (!record.recordingId) return recover();
    ctx.update(id, {
      paused: false,
      continueLater: false,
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
    wait({ recordingId: record.recordingId });
  }
  // An earlier build set unfinished recordings aside while a new one was made. Nothing
  // does that now, as processing never blocks the next recording, but one set aside then is
  // still picked up here.
  function continueSetAside() {
    if (disposed || CAPTURING.includes(ctx.get().phase)) return;
    for (const record of ctx
      .get()
      .recordings.filter((r) => r.paused && r.continueLater && unfinished(r))) {
      ctx.update(record.id, { continueLater: false });
      ctx.run(() => retry(record.id));
    }
  }
  return {
    event,
    wait,
    recover,
    retry,
    continueSetAside,
    // Record.md is about to stop the recorder: the waits that end are not failures.
    leave() {
      leaving = true;
      clearTimeout(poll);
      poll = null;
      for (const id of [...later.keys()]) settled(id);
    },
    stay() {
      leaving = false;
    },
    dispose() {
      disposed = true;
      clearTimeout(poll);
      poll = null;
      for (const id of [...later.keys()]) settled(id);
    },
  };
}

module.exports = { createJobs };
