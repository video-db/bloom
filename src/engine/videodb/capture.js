const { UNAVAILABLE } = require('./source-discovery');
const { GONE } = require('./window-source');
const { randomUUID } = require('node:crypto');
const { newRecord, datedTitle, canStart } = require('./model');
const { ServiceError, safeError } = require('./errors');

function createCapture(
  ctx,
  {
    service,
    recorder,
    jobs,
    practice = null,
    now = () => performance.now(),
    quality = () => '720p', // the height to record at, read at each start
    // Whether AI Assist's tip card would be in a recording of these sources, so tips are held
    // back for the feedback afterwards. Main says (main/window-system.js): only where windows
    // cannot be kept out of recordings (Linux).
    tipsHidden = () => false,
  },
) {
  let clock = null;
  let startedAt = 0;
  let accumulated = 0;
  let transitioning = false;
  let muting = false; // one sound source is being muted or unmuted
  // When this capture began and where it was paused, in seconds from its start as the file
  // counts them. The file keeps running through a pause; these are what a later edit cuts.
  let began = 0;
  let pausedFrom = null;
  let pauses = [];
  const sinceBegan = () => Math.round((now() - began) / 100) / 10;
  function closePause() {
    if (pausedFrom === null) return;
    pauses = [...pauses, { from: pausedFrom, to: sinceBegan() }];
    pausedFrom = null;
    const record = ctx
      .get()
      .recordings.find((r) => r.sessionId === ctx.get().sessionId);
    if (record) ctx.update(record.id, { pauses });
  }
  const tracks = () => [
    'screen',
    ...(ctx.get().sources.mic ? ['mic'] : []),
    ...(ctx.get().sources.systemAudio ? ['system_audio'] : []),
  ];
  // The recorder's name for a sound source that can be muted on its own.
  const TRACK = { mic: 'mic', systemAudio: 'system_audio' };
  // What resumes after a pause: everything being recorded that is not muted.
  const audible = () =>
    tracks().filter(
      (track) =>
        !Object.entries(TRACK).some(
          ([key, name]) => name === track && ctx.get().muted[key],
        ),
    );
  function freeze() {
    if (clock) accumulated += Math.max(0, now() - startedAt);
    clearInterval(clock);
    clock = null;
    ctx.set({ elapsed: Math.floor(accumulated / 1000) });
  }
  function tick() {
    startedAt = now();
    clearInterval(clock);
    clock = setInterval(
      () =>
        ctx.set({
          elapsed: Math.floor((accumulated + now() - startedAt) / 1000),
        }),
      1000,
    );
  }
  const commands = {
    async start({ current, take }) {
      const state = ctx.get();
      if (transitioning || !canStart(state)) return;
      if (state.account.status !== 'signed-in')
        throw new ServiceError(
          'signed-out',
          'Connect your VideoDB account first.',
        );
      const permissions = recorder.permissions();
      if (!permissions.screen || (state.sources.mic && !permissions.mic))
        throw new ServiceError(
          'permission',
          'Allow the selected recording sources in System Settings first.',
        );
      const display = state.channels.displays.find(
        (c) => c.id === state.sources.screen,
      );
      const mic = state.channels.mics.find(
        (c) => c.id === state.sources.microphone,
      );
      const video = state.sources.window || display?.id;
      if (
        !video ||
        (state.sources.mic && !mic) ||
        (state.sources.systemAudio && !state.channels.systemAudio.length)
      )
        throw new ServiceError(
          'source',
          UNAVAILABLE,
        );
      transitioning = true;
      const operationId = randomUUID();
      ctx.set({
        phase: 'starting',
        take: take || null,
        upload: null,
        muted: { mic: false, systemAudio: false },
        operationId,
        sessionId: `starting-${operationId}`,
        elapsed: 0,
        marks: [],
        result: null,
        problem: null,
      });
      let sessionId = null;
      let record = null;
      function removePlaceholder() {
        ctx.records(ctx.get().recordings.filter((r) => r.id !== record.id), {
          removingPlaceholder: true,
        });
      }
      function cancelled() {
        if (live) practice.abandon(live);
        removePlaceholder();
        ctx.set({ phase: 'idle', sessionId: null });
      }
      let live = null; // a practice take's live session
      let attempted = false,
        started = false;
      try {
        // Record.md's own id for this recording; the recorder gives it one of its own at start.
        sessionId = `rec-${operationId}`;
        const practising = !!practice?.active();
        // A take continues another recording from a moment, under that recording's name.
        const title = take
          ? `${take.title} · take`
          : state.purpose || (practising && practice.title()) || datedTitle(new Date());
        record = newRecord({ id: `local-${operationId}`, sessionId, title });
        if (take)
          record.takeOf = {
            id: take.of,
            from: take.from,
            ...(take.base ? { base: take.base } : {}),
          };
        record.requestedTitle = title; // VideoDB gets the same name
        // On disk before the recorder starts: a crash from here on still finds the recording.
        ctx.records([record, ...ctx.get().recordings], { durable: true });
        ctx.set({ sessionId });
        const channels = [
          {
            channelId: video,
            type: 'video',
            isPrimary: true,
            store: false,
          },
          ...(state.sources.mic
            ? [{ channelId: mic.id, type: 'audio', store: false }]
            : []),
          ...(state.sources.systemAudio
            ? [
                {
                  channelId: state.channels.systemAudio[0].id,
                  type: 'audio',
                  store: false,
                },
              ]
            : []),
        ];
        // A practice take is a live session: VideoDB's refusal here means nothing started.
        if (!current()) return cancelled();
        if (practising)
          live = await practice.prepare({ title, current }).catch((error) => {
            throw Object.assign(error, { refused: true });
          });
        if (!current() || (practising && !live)) return cancelled();
        attempted = true;
        const result = await recorder.start({
          sessionId,
          channels,
          title,
          resolution: quality(),
          ...(live ? { live } : {}),
        }, current);
        if (result.cancelled) return cancelled();
        const { recordingId } = result;
        started = true;
        accumulated = 0;
        began = now();
        pausedFrom = null;
        pauses = [];
        ctx.set({ phase: 'recording' });
        tick();
        // The recorder's id is kept from the start, so a recording cut short by a crash is
        // still recognised when the recorder lists it after a restart.
        ctx.update(record.id, { jobStage: 'recording', recordingId }, { durable: true });
        // Tips are held back where their card would be in the video.
        if (live) practice.begin({ recordId: record.id, live, hidden: !!tipsHidden(state) });
      } catch (error) {
        if (live && !started) practice.abandon(live);
        const safe = safeError(error);
        // The recorder said no: nothing is being recorded, so there is nothing to stop and
        // nothing to keep. Start is simply available again.
        if (!started && (!attempted || error?.refused)) {
          if (record && ctx.find(record.id)) removePlaceholder();
          const reselect = state.sources.window ? GONE : UNAVAILABLE;
          ctx.set({
            phase: 'idle',
            sessionId: null,
            ...(error.targetMissing
              ? { reselect, problem: { kind: 'source', message: reselect } }
              : {
                  problem: {
                    kind: safe.code,
                    message: safe.message,
                    // Why VideoDB said no (the plan's limit, no credit), for usage data only.
                    ...(safe.reason ? { reason: safe.reason } : {}),
                  },
                }),
          });
          if (error.targetMissing) return;
          throw error;
        }
        ctx.set({
          phase: started ? 'recording' : attempted ? 'stopped' : 'idle',
          problem: {
            kind: attempted && !started ? 'capture-unknown' : safe.code,
            message:
              attempted && !started
                ? 'Recording startup was not confirmed. Capture status must be checked before another start.'
                : safe.message,
          },
        });
        if (record && !started) {
          try {
            ctx.update(record.id, {
              status: 'error',
              jobStage: 'start-unknown',
            });
          } catch {
            /* The native journal remains independent of this cache failure. */
          }
        }
        throw error;
      } finally {
        if (take) ctx.set({ take: null });
        transitioning = false;
      }
    },
    async stop() {
      if (
        transitioning ||
        !['recording', 'paused', 'stopped'].includes(ctx.get().phase)
      )
        return;
      transitioning = true;
      let confirmed = false;
      ctx.set({ phase: 'stopping', problem: null });
      try {
        const stopped = await recorder.stop();
        // Asked to stop when nothing was being recorded (a Start that never took): there
        // is no file to wait for. The recording that never began is dropped.
        if (stopped?.nothing) {
          freeze();
          const session = ctx.get().sessionId;
          ctx.records(
            ctx
              .get()
              .recordings.filter(
                (r) => r.sessionId !== session || r.recordingId || r.videoId,
              ),
          );
          ctx.set({
            phase: 'idle',
            sessionId: null,
            upload: null,
            problem: {
              kind: 'nothing-recorded',
              message: 'Nothing was recorded. Start again when you are ready.',
            },
          });
          return;
        }
        confirmed = true;
        closePause(); // stopped while paused: the pause runs to the end
        freeze();
        // Feedback is worked out in the background; the recording does not wait for it.
        practice?.finish({ durationSeconds: sinceBegan() }).catch((error) =>
          console.warn(`[practice] feedback did not finish: ${safeError(error).code}`),
        );
        const record = ctx
          .get()
          .recordings.find((r) => r.sessionId === ctx.get().sessionId);
        if (record?.status === 'ready' && record.videoId) {
          ctx.set({
            phase: 'finished',
            upload: null,
            result: {
              id: record.id,
              title: record.title,
              duration: record.duration,
              stage: 0,
            },
          });
          return;
        }
        if (record)
          ctx.update(record.id, {
            duration: ctx.get().elapsed,
            marks: ctx.get().marks,
            jobStage: 'finalizing',
            status: 'processing',
          });
        ctx.set({
          phase: 'saving',
          upload: { stage: 'finalizing', progress: null },
        });
        jobs.wait({ sessionId: ctx.get().sessionId });
      } catch (error) {
        freeze();
        if (confirmed) {
          const safe = safeError(error);
          ctx.set({
            phase: 'saving',
            upload: { stage: 'finalizing', progress: null },
            problem: { kind: safe.code, message: safe.message },
          });
          jobs.wait({ sessionId: ctx.get().sessionId });
          return;
        }
        ctx.set({
          phase: 'stopped',
          problem: {
            kind: 'capture-unknown',
            message:
              'Stop was not confirmed. Capture may still be running. Try Stop again.',
          },
        });
      } finally {
        transitioning = false;
      }
    },
    async pause() {
      if (transitioning || muting || ctx.get().phase !== 'recording') return;
      transitioning = true;
      try {
        // A muted source is paused already; asking for it again could fail the whole pause.
        await recorder.pause(audible());
        pausedFrom = sinceBegan();
        freeze();
        ctx.set({ phase: 'paused' });
      } catch {
        ctx.set({
          problem: {
            kind: 'pause-failed',
            message:
              'Pause was not confirmed for every source. Recording may still be active; use Stop.',
          },
        });
      } finally {
        transitioning = false;
      }
    },
    async resume() {
      if (transitioning || muting || ctx.get().phase !== 'paused') return;
      transitioning = true;
      try {
        await recorder.resume(audible());
        closePause();
        ctx.set({ phase: 'recording', problem: null });
        tick();
      } catch {
        ctx.set({
          phase: 'stopped',
          problem: {
            kind: 'capture-unknown',
            message:
              'Resume was not confirmed. Some sources may be active; use Stop.',
          },
        });
      } finally {
        transitioning = false;
      }
    },
    // Silence one sound source while the recording carries on, or bring it back.
    async setMuted({ key, value }) {
      const state = ctx.get();
      // Not while a pause or resume is on its way, nor the other way round: they decide
      // which sources run from the mute state. Stop is never held up by a mute.
      if (
        transitioning ||
        muting ||
        !['recording', 'paused'].includes(state.phase)
      )
        return;
      if (!state.sources[key] || !!state.muted[key] === value) return;
      muting = true;
      try {
        // While everything is paused the source is already silent; resume will respect this.
        if (state.phase === 'recording')
          await (value
            ? recorder.pause([TRACK[key]])
            : recorder.resume([TRACK[key]]));
        // The recording may have been stopped meanwhile; a new one starts unmuted.
        if (['recording', 'paused'].includes(ctx.get().phase))
          ctx.set({ muted: { ...ctx.get().muted, [key]: value } });
      } catch {
        ctx.set({
          notice: value
            ? 'That source could not be muted. It is still being recorded.'
            : 'That source could not be unmuted.',
        });
      } finally {
        muting = false;
      }
    },
    // A note on a moment of the recording. at: the moment it is about, when the note was
    // written a little after it (the recorder bar asks for the words after keeping the time).
    mark({ text = '', at }) {
      if (!['recording', 'paused'].includes(ctx.get().phase)) return;
      const { elapsed } = ctx.get();
      const when = Number.isFinite(at) ? Math.max(0, Math.min(at, elapsed)) : elapsed;
      const marks = [...ctx.get().marks, { at: when, text: text.trim() || 'Note' }].sort(
        (a, b) => a.at - b.at,
      );
      const record = ctx
        .get()
        .recordings.find((r) => r.sessionId === ctx.get().sessionId);
      if (record) ctx.update(record.id, { marks });
      ctx.set({ marks });
    },
    newRecording() {
      if (['finished', 'processing-error'].includes(ctx.get().phase))
        ctx.set({
          phase: 'idle',
          result: null,
          elapsed: 0,
          marks: [],
          purpose: '',
          sessionId: null,
          problem: null,
        });
    },
  };
  return {
    commands,
    observedStop(sessionId) {
      if (
        sessionId !== ctx.get().sessionId ||
        !['recording', 'paused', 'stopped'].includes(ctx.get().phase)
      )
        return;
      freeze();
      practice?.finish({ durationSeconds: sinceBegan() }).catch(() => {});
      const record = ctx
        .get()
        .recordings.find((r) => r.sessionId === sessionId);
      if (record)
        ctx.update(record.id, {
          duration: ctx.get().elapsed,
          marks: ctx.get().marks,
          jobStage: 'finalizing',
        });
      ctx.set({
        phase: 'saving',
        upload: { stage: 'finalizing', progress: null },
        problem: null,
      });
      jobs.wait({ sessionId });
    },
    dispose() {
      clearInterval(clock);
      clock = null;
    },
  };
}

module.exports = { createCapture };
