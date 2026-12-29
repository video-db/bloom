const { EventEmitter } = require('node:events');
const { initialState, pending, canStart, discarded } = require('./model');
const { safeError, ServiceError } = require('./errors');
const { SAVE_FAILED, persisted, settled } = require('./cache');
const { createCapture } = require('./capture');
const { createJobs } = require('./jobs');
const { createAccess } = require('./access');
const { createLibraryCommands } = require('./library-commands');
const { createExploreCommands } = require('./explore-commands');
const { createUnderstandCommands } = require('./understand-commands');
const { createMakeCommands, REFUSED } = require('./make-commands');
const { createTakes } = require('./takes');
const { createAgent } = require('./agent');
const { createTurnInto } = require('./turn-into');
const { mediaUrl } = require('./library');
const { sourceWarning } = require('./source-discovery');
const { createWindowSource } = require('./window-source');
const { createPractice } = require('./practice');
const { validCommand } = require('./validate');

// How long library changes gather before library.json is written: a burst of updates (an
// upload's progress, a refresh, the recorder's events) is one write. Quitting, signing out and
// the steps a crash must not lose write at once.
const SAVE_DELAY_MS = 250;
// When the account changes and the account being left could not be written, it is tried again
// this long after, then this long after that, and so on. Past the last, it waits for the next
// write: any change, signing in or out, or quitting.
const SWITCH_RETRY_MS = [250, 1000, 4000];

// One owner for app state. SDK, disk and UI code never share mutable state objects.
function createVideoDBEngine({
  service,
  recorder,
  cache,
  browserSignIn = null, // Sign in with VideoDB, when this build can open a browser
  autoRestore = true,
  now,
  retryDelay, // how long before a recording the connection let down is tried again
  practiceOptions = {}, // saved goals, and the clock and timers for tests
  busyRetryMs, // how soon a recorder held by another app is tried again
  tipsHidden, // (state) => whether AI Assist's tips would be in the recording (capture.js)
  saveDelayMs = SAVE_DELAY_MS,
  // Resolves when the saved library may be read at launch: the app lets its first window be
  // made first. Tests read it at once.
  beforeLibrary = null,
}) {
  const bus = new EventEmitter();
  const commandsInFlight = new Set();
  let state = initialState();
  // Whether the Connect step can offer Sign in with VideoDB.
  state.browserSignIn = !!browserSignIn?.available?.();
  state.environment = 'VideoDB production';
  let scopeId = null;
  let disposed = false;
  let pendingStart = null;
  let defaults = { mic: true, systemAudio: false };
  let autoTranscribe = true; // transcribe a new recording once it has been processed
  let quality = '720p'; // the height the next recording is made at, from Settings
  const sourceOverrides = new Set();
  let lastDisplay = null; // { id, name } of the display chosen last time, from preferences
  // What the listeners were last given. A change of the recording's clock alone, once a second,
  // gives them a shallow copy of it instead of a copy of the whole state, library included.
  let emitted = null;
  // The libraries waiting to be written, by account: the newest list for each. Usually only the
  // signed-in account's. One left by an account change whose write failed stays here, apart, until
  // it is written: an account's list is only ever written to that account.
  const unsaved = new Map();
  let saveTimer = null;
  let retryTimer = null;
  // Writes every account's waiting library, or only other accounts'. Returns how many could not
  // be written; they are kept.
  function writeLibrary({ othersOnly = false } = {}) {
    if (!othersOnly) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    let failed = 0;
    for (const [scope, records] of [...unsaved]) {
      if (othersOnly && scope === scopeId) continue;
      try {
        cache.save(scope, records);
        if (unsaved.get(scope) === records) unsaved.delete(scope);
      } catch {
        failed++;
      }
    }
    return failed;
  }
  // Another account's library is still waiting to be written.
  const stranded = () => [...unsaved.keys()].some((scope) => scope !== scopeId);
  function saveLater() {
    saveTimer = null;
    if (writeLibrary()) {
      // Kept, and written with the next change or at quit. Recording goes on.
      console.warn('[library] the library could not be written; it is tried again with the next change');
      ctx.set({ notice: SAVE_FAILED });
    }
  }
  // After an account change whose write failed: the accounts left are tried again a few times,
  // then left for the next write, with the usual notice. Nothing waiting is dropped. The signed-in
  // account's own changes keep their usual write and notice.
  function retryLeft(attempt = 0) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (disposed || !stranded() || !writeLibrary({ othersOnly: true })) return;
      if (attempt + 1 < SWITCH_RETRY_MS.length) return retryLeft(attempt + 1);
      console.warn('[library] the library of the account left could not be written; it is tried again with the next change');
      ctx.set({ notice: SAVE_FAILED });
    }, SWITCH_RETRY_MS[attempt]);
    retryTimer.unref?.();
  }
  // Quitting and signing out: whatever is waiting is written now. Never throws.
  function flushLibrary({ notify = false } = {}) {
    if (!writeLibrary()) return true;
    console.warn('[library] the library could not be written');
    if (notify && state.notice !== SAVE_FAILED) ctx.set({ notice: SAVE_FAILED });
    return false;
  }
  const ctx = {
    get: () => state,
    // A display chosen by hand this session outranks the remembered one.
    lastDisplay: () => (sourceOverrides.has('screen') ? null : lastDisplay),
    scope: () => scopeId,
    set(patch) {
      if (disposed) return;
      // Reselecting even the same id cannot revive an older Start.
      if (pendingStart && (patch.reselect || (patch.sources && (
        patch.sources.screen !== state.sources.screen ||
        patch.sources.window !== state.sources.window
      )))) pendingStart.cancelled = true;
      state = { ...state, ...patch };
      const keys = Object.keys(patch);
      emitted =
        emitted && keys.length === 1 && keys[0] === 'elapsed'
          ? { ...emitted, elapsed: state.elapsed }
          : structuredClone(state);
      bus.emit('state', emitted);
    },
    switchScope(id) {
      // The account being left keeps what was waiting to be written. A write that fails is kept,
      // apart from the next account's, and tried again.
      if (!flushLibrary()) retryLeft();
      const reset = !id || id !== scopeId;
      if (reset && pendingStart) pendingStart.cancelled = true;
      scopeId = id;
      const assist = reset ? practice.reset(id) : {};
      // An account whose last changes are still waiting gets them back, not the older file, and
      // they are written as its own changes are. Feedback still being made comes back settled,
      // as the file would give it: a review that goes on writes over it as it ends.
      const waiting = id && unsaved.has(id);
      const records = waiting
        ? structuredClone(unsaved.get(id)).map((record) =>
            settled(record, (kind) => turns.working(id, record.id, kind)),
          )
        : id ? cache.load(id) : [];
      if (waiting && !saveTimer) {
        saveTimer = setTimeout(saveLater, saveDelayMs);
        saveTimer.unref?.();
      }
      ctx.set({
        ...assist,
        recordings: records,
        recent: records.slice(0, 3),
        pending: pending(records),
        marks: [],
        result: null,
        notice: cache.warning || '',
        ...explore.cleared(),
        // Another account must not see the last one's chosen window or window titles.
        sources: { ...state.sources, window: '' },
        windows: { supported: false, list: [] },
        windowHidden: false,
      });
    },
    // durable: written before this returns, and a failure throws, for the steps a crash must
    // not lose (a recording's placeholder before the recorder starts, its recorder id).
    // persist: false when nothing library.json keeps has changed.
    records(records, { removingPlaceholder = false, durable = removingPlaceholder, persist = true } = {}) {
      if (disposed || !scopeId) return;
      let notice;
      if (durable || persist) {
        const before = unsaved.get(scopeId);
        unsaved.set(scopeId, records);
        if (durable || !saveDelayMs) {
          try {
            cache.save(scopeId, records);
            if (unsaved.get(scopeId) === records) unsaved.delete(scopeId);
          } catch (error) {
            // A failed cache update cannot make a known non-start into a recording.
            if (!removingPlaceholder) {
              if (before) unsaved.set(scopeId, before);
              else unsaved.delete(scopeId);
              throw error;
            }
            notice = SAVE_FAILED;
          }
          // Another account's library still waiting is tried again too; it keeps its own notice.
          if (stranded()) writeLibrary({ othersOnly: true });
        } else if (!saveTimer) {
          saveTimer = setTimeout(saveLater, saveDelayMs);
          saveTimer.unref?.();
        }
      }
      ctx.set({
        ...(notice ? { notice } : {}),
        recordings: records,
        recent: records.slice(0, 3),
        pending: pending(records),
      });
    },
    // A record is one of Record.md's own, or one in the collection being browsed.
    find: (id) =>
      state.recordings.find((r) => r.id === id) ||
      state.browsing?.recordings.find((r) => r.id === id),
    update(id, patch, { durable = false } = {}) {
      const apply = (r) => (r.id === id ? { ...r, ...patch } : r);
      const keys = Object.keys(patch);
      // A patch that changes nothing is neither written nor sent (the recorder's poll repeats
      // what is already known).
      const same = (r) => keys.every((key) => r[key] === patch[key]);
      const own = state.recordings.find((r) => r.id === id);
      if (own) {
        if (same(own) && !durable) return;
        ctx.records(state.recordings.map(apply), {
          durable,
          persist: keys.some((key) => persisted(key) && own[key] !== patch[key]),
        });
      } else if (state.browsing) {
        const other = state.browsing.recordings.find((r) => r.id === id);
        if (other && same(other)) return;
        ctx.set({
          browsing: {
            ...state.browsing,
            recordings: state.browsing.recordings.map(apply),
          },
        });
      }
    },
    // Final lines can arrive after sign-out. Keep the feedback with the saved take.
    saveFeedback(scope, id, feedback) {
      if (disposed || !scope || scope === scopeId || feedback.status !== 'ready') return;
      const records = unsaved.get(scope) || cache.load(scope);
      if (!records.some((r) => r.id === id && r.practice)) return;
      unsaved.set(scope, records.map((r) => r.id === id ? { ...r, feedback } : r));
      if (writeLibrary({ othersOnly: true })) retryLeft();
    },
    run(work) {
      try {
        return Promise.resolve(work()).catch((error) => {
          const safe = safeError(error);
          if (state.problem?.kind === 'capture-unknown') return false;
          ctx.set({
            problem: {
              kind: safe.code,
              message: safe.message,
              uncertain: safe.uncertain,
              ...(safe.reason ? { reason: safe.reason } : {}),
            },
          });
          return false;
        });
      } catch (error) {
        const safe = safeError(error);
        ctx.set({
          problem: {
            kind: safe.code,
            message: safe.message,
            uncertain: safe.uncertain,
            ...(safe.reason ? { reason: safe.reason } : {}),
          },
        });
        return Promise.resolve(false);
      }
    },
  };
  // A practice take whose recording ended without Stop is finished with what was heard, so its
  // tips and live transcript end and a later Stop does not finish it again.
  const practiceLost = () =>
    practice
      .finish()
      .catch((error) => console.warn(`[practice] feedback did not finish: ${safeError(error).code}`));
  const jobs = createJobs(ctx, {
    service,
    recorder,
    onCaptureLost: practiceLost,
    ...(retryDelay ? { retryDelay } : {}),
    // A new recording is ready to play: transcribe and summarise it if the person wants that.
    onReady: (id) => {
      // A discarded recording waits: a take is joined, and a transcript asked for, only if it
      // is restored.
      if (discarded(ctx.find(id))) return;
      // A take joins the recording it continues.
      takes.onReady(id);
      // Background work: a request that is slow or refused goes to the log, never to the person as
      // a problem with a recording that is fine. The transcript shows when VideoDB has it.
      if (autoTranscribe)
        ctx.run(() =>
          commands
            .requestTranscript({ id })
            .catch((error) => {
              const safe = safeError(error);
              console.warn(`[transcript] the automatic request did not finish: ${safe.code}`);
            })
            // A practice take whose live transcript missed lines fills them in from this one.
            .then(() => practice.transcriptReady(id))
            .catch((error) => console.warn(`[practice] the missed lines were not filled: ${safeError(error).code}`)),
        );
    },
  });
  const explore = createExploreCommands(ctx, service);
  const understand = createUnderstandCommands(ctx, service);
  const windowSource = createWindowSource(ctx, recorder);
  const ownLibrary = createLibraryCommands(ctx, service, {
    beforeRename: understand.whenNamed,
  });
  // Refreshing the library also refreshes what the sidebar shows about the account.
  const library = {
    ...ownLibrary,
    async refresh() {
      await ownLibrary.refresh();
      await explore.overview();
    },
  };
  const access = createAccess(ctx, {
    service,
    recorder,
    library,
    recover: jobs.recover,
    restoreLive: jobs.restoreLive,
    leave: jobs.leave,
    stay: jobs.stay,
    browserSignIn,
    beforeLibrary,
    ...(busyRetryMs ? { busyRetryMs } : {}),
  });
  const practice = createPractice(ctx, {
    service,
    recorder,
    willTranscribe: () => autoTranscribe,
    ...practiceOptions,
  });
  const capture = createCapture(ctx, {
    service,
    recorder,
    jobs,
    practice,
    now,
    quality: () => quality,
    ...(tipsHidden ? { tipsHidden } : {}),
  });
  // Sources and the purpose are for the next recording: they can change whenever one may
  // start, which the last recording still being processed never prevents.
  const between = () => canStart(state);
  // Reserve before discovery or take setup. A cancelled lookup can finish after a
  // newer Start, so only the owner may release the reservation.
  let closing = 0;
  async function start({ take, goal } = {}) {
    if (closing || disposed || pendingStart || !between()) return;
    const token = {};
    pendingStart = token;
    const current = () =>
      pendingStart === token && !token.cancelled && !disposed && !state.reselect;
    try {
      if ((take || goal !== undefined) && state.phase === 'finished')
        commands.newRecording();
      if (goal !== undefined) ctx.set({ practice: { on: true, goal } });
      if (state.reselect) {
        ctx.set({ problem: { kind: 'source', message: sourceWarning(state) } });
        return;
      }
      const ready = state.sources.window
        ? await windowSource.ready(current)
        : await access.checkDisplay(current);
      if (!ready || !current()) return;
      ctx.set({ windowHidden: false });
      if (!current()) return;
      token.capture = capture.commands.start({ current, take });
      await token.capture;
    } catch (error) {
      if (token.capture || current()) throw error;
    } finally {
      if (pendingStart === token) pendingStart = null;
    }
  }

  // Discovery can be left to finish. Once capture owns a placeholder, wait for
  // cleanup or a native answer before stopping or tearing down the recorder.
  function cancelStart() {
    const token = pendingStart;
    pendingStart = null;
    return token?.capture?.catch(() => {});
  }

  const takes = createTakes(ctx, service, { start });
  const turns = createTurnInto(ctx, service, {
    linkFor: (r) => (r.status === 'ready' ? mediaUrl(r.playerUrl) : null),
  });
  const commands = {
    ...takes.commands,
    ...createAgent(ctx, service).commands,
    ...turns.commands,
    ...access.commands,
    ...library.commands,
    refresh: library.refresh,
    ...explore.commands,
    ...understand.commands,
    ...createMakeCommands(ctx, service).commands,
    ...windowSource.commands,
    ...practice.commands,
    // A new take of a practice recording, with the same goal.
    recordAnotherTake({ id }) {
      const goal = practice.goalOf(id);
      if (goal !== null) return start({ goal });
    },
    // Opening a recording, or getting its transcript, also makes its summary when it can.
    async openRecording({ id }) {
      takes.onOpen(id);
      await ownLibrary.open(id);
      await understand.ensure(id);
    },
    async requestTranscript({ id }) {
      await ownLibrary.commands.requestTranscript({ id });
      await understand.ensure(id);
    },
    ...capture.commands,
    start: () => start(),
    async stop() {
      const cleanup = cancelStart();
      if (cleanup) await cleanup;
      return capture.commands.stop();
    },
    async signOut() {
      closing++;
      try {
        const cleanup = cancelStart();
        if (cleanup) await cleanup;
        await access.commands.signOut();
      } finally {
        closing--;
      }
    },
    setPurpose({ text }) {
      if (between()) ctx.set({ purpose: text });
    },
    setSource({ key, value }) {
      if (!between()) return;
      if (
        key === 'screen' &&
        !state.channels.displays.some((c) => c.id === value)
      )
        return;
      if (
        key === 'microphone' &&
        !state.channels.mics.some((c) => c.id === value)
      )
        return;
      sourceOverrides.add(key);
      ctx.set({
        ...(key === 'screen' ? { reselect: '' } : {}),
        ...(key === 'screen' && state.problem?.kind === 'source' ? { problem: null } : {}),
        sources: {
          ...state.sources,
          [key]: value,
          // Choosing a display means recording the display, not a window.
          ...(key === 'screen' ? { window: '' } : {}),
        },
      });
    },
    configure({ sources, autoTranscribe: auto, quality: height, lastDisplay: last }) {
      if (auto !== undefined) autoTranscribe = auto;
      if (height) quality = height; // read when a recording starts, never during one
      // Used when displays are next found; a choice made this session is left alone.
      if (last) lastDisplay = { id: last.id, name: last.name };
      defaults = { ...defaults, ...sources };
      if (between())
        ctx.set({
          sources: {
            ...state.sources,
            ...Object.fromEntries(
              ['mic', 'systemAudio']
                .filter((key) => !sourceOverrides.has(key))
                .map((key) => [key, defaults[key]]),
            ),
          },
        });
    },
    newRecording() {
      if (state.phase === 'processing-error') {
        // The recorder is left running: it may be sending other recordings.
        const record = state.recordings.find(
          (r) => r.sessionId === state.sessionId,
        );
        if (record && !record.videoId)
          ctx.update(record.id, {
            paused: true,
            status: 'error',
            jobStage: 'paused-upload',
          });
      }
      capture.commands.newRecording();
      if (state.phase === 'idle') {
        sourceOverrides.clear();
        ctx.set({
          sources: {
            ...state.sources,
            mic: defaults.mic,
            systemAudio: defaults.systemAudio,
          },
        });
      }
    },
    // The camera is Record.md's own picture on screen, not a recorder source, so it can be
    // turned on or off at any time, recording or not.
    setCamera({ value }) {
      ctx.set({ sources: { ...state.sources, camera: value } });
    },
    // Discard, or Start over, on the recorder bar: the recording is stopped as usual and goes
    // on to VideoDB in the background (the recorder is told nothing new); Record.md marks it
    // discarded, hides it, and deletes it from VideoDB 7 days on (clearDiscarded). The next
    // recording can start at once, with the same sources.
    async discardRecording() {
      if (!['recording', 'paused'].includes(state.phase)) return;
      const session = state.sessionId;
      const record = state.recordings.find((r) => r.sessionId === session);
      // On disk at once: the mark exists only here, and without it the recording would come
      // back after a crash and never be cleaned up.
      if (record) ctx.update(record.id, { discardedAt: Date.now() }, { durable: true });
      await capture.commands.stop();
      if (
        state.sessionId === session &&
        ['saving', 'finished'].includes(state.phase) &&
        canStart(state)
      )
        ctx.set({
          phase: 'idle',
          sessionId: null,
          result: null,
          upload: null,
          elapsed: 0,
          marks: [],
          problem: null,
        });
    },
    // Back from the Discarded filter: it shows again, and gets the transcript it waited for.
    restoreDiscarded({ id }) {
      if (!discarded(ctx.find(id))) return;
      ownLibrary.commands.restoreDiscarded({ id });
      const record = ctx.find(id);
      // A take that was discarded before it joined joins now, unless its recording has
      // another take since.
      const original = record?.takeOf && ctx.find(record.takeOf.id);
      if (record?.status === 'ready' && (!original?.take || original.take.status === 'error'))
        takes.onReady(id);
      if (
        autoTranscribe &&
        record?.status === 'ready' &&
        record.transcriptStatus === 'not-requested' &&
        !record.transcriptRequested
      )
        return commands.requestTranscript({ id });
    },
    retryRecording: ({ id }) => jobs.retry(id),
  };
  const unsubscribe = recorder.onEvent((name, payload) => {
    ctx.run(async () => {
      if (name === 'recording-complete')
        capture.observedStop(payload?.sessionId);
      if (
        ['error', 'shutdown'].includes(name) &&
        ['recording', 'paused', 'starting', 'stopping'].includes(state.phase)
      ) {
        capture.dispose();
        ctx.set({
          phase: 'stopped',
          problem: {
            kind: 'recorder-exited',
            message:
              'The recorder stopped unexpectedly. Checking what it kept before the next recording.',
          },
        });
        practiceLost();
      }
      await jobs.event(name, payload);
    });
  });
  const ready = autoRestore ? ctx.run(access.bootstrap) : Promise.resolve();
  // A command the window should never have sent is refused, never silently: it is logged by
  // name only, and Make video says on its page that no video was made.
  function refused(name, args) {
    const known = typeof name === 'string' && /^[A-Za-z]{1,40}$/.test(name);
    console.warn(`[engine] refused ${known ? name : 'an unknown command'}`);
    if (name !== 'makeVersion' || typeof args?.id !== 'string') return;
    const record = ctx.find(args.id);
    if (record && record.making?.status !== 'working')
      ctx.update(args.id, { making: { status: 'error', message: REFUSED } });
  }
  return {
    ready,
    getState: () => structuredClone(state),
    // The signed-in VideoDB user, for main's usage data; never part of state (service.js).
    userId: () => (state.account.status === 'signed-in' ? service.userId?.() || null : null),
    // Work a quit would lose that state does not show: an AI Assist take's paid review still to
    // come (practice.js). The silent update waits for it.
    working: () => !disposed && practice.owed(),
    notice(message) {
      ctx.set({ notice: message });
    },
    onState(listener) {
      bus.on('state', listener);
      return () => bus.off('state', listener);
    },
    command(name, args = {}) {
      if (disposed) return false;
      if (!validCommand(name, args)) {
        refused(name, args);
        return false;
      }
      const task = ctx.run(() => commands[name](args));
      commandsInFlight.add(task);
      task.finally(() => commandsInFlight.delete(task));
      return true;
    },
    // A device list already on its way may still include the removed display.
    // Cancel preflight synchronously and ask again after that list settles.
    async displaysChanged(removed) {
      if (removed) access.displayRemoved();
      if (removed && !state.sources.window && pendingStart)
        await commands.stop();
      return access.checkDisplay(() => !disposed && !closing);
    },
    async whenIdle() {
      await Promise.all([...commandsInFlight]);
    },
    async prepareDownload(id) {
      const record = ctx.find(id);
      if (!record?.videoId)
        throw new ServiceError(
          'not-found',
          'This recording has not been processed yet.',
        );
      return service.prepareDownload(record.videoId);
    },
    async shutdown({ suspend = false } = {}) {
      closing++;
      try {
        const cleanup = cancelStart();
        if (cleanup) await cleanup;
        if (['starting', 'stopping'].includes(state.phase))
          throw new ServiceError(
            'busy',
            'Wait for the recording command to finish before quitting.',
          );
        if (['recording', 'paused', 'stopped'].includes(state.phase))
          await capture.commands.stop();
        if (state.phase === 'stopped')
          throw new ServiceError(
            'capture-unknown',
            'Capture stop could not be confirmed. Keep Record.md open and try Stop again.',
          );
        jobs.leave();
        flushLibrary();
        let stopped = false;
        try {
          await recorder.shutdown({ suspend });
          stopped = true;
        } finally {
          // Signing out or a recorder restart keeps Record.md running.
          if (suspend) {
            jobs.stay({ resume: !stopped });
            if (scopeId) recorder.restore?.(ctx.get().recordings, scopeId);
          }
        }
      } catch (error) {
        closing--;
        throw error;
      }
      if (suspend) closing--;
    },
    // Last resort when quitting: the recorder did not stop in time and must not outlive Record.md.
    abandon() {
      closing++;
      cancelStart();
      recorder.abandon?.();
    },
    // Writes the library now if a change is waiting. False when it could not be written.
    flush: flushLibrary,
    dispose() {
      flushLibrary();
      clearTimeout(retryTimer);
      disposed = true;
      access.dispose?.();
      unsubscribe();
      capture.dispose();
      practice.dispose();
      jobs.dispose();
      bus.removeAllListeners();
    },
  };
}

module.exports = { createVideoDBEngine };
