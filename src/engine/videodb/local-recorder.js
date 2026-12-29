// The recorder, in the SDK's managed mode: VideoDB authorises a recording before
// capture begins, and once it is stopped the recorder itself sends it to VideoDB and clears
// what it kept. Record.md only ever deals in recording ids; it never sees a file or a path.
// All SDK recorder calls and native event names are confined to this file, so an SDK change touches one place.
const { EventEmitter } = require('node:events');
const { ServiceError, request, safeError, refusalReason } = require('./errors');

// What managed capture accepts for sound: the system's default devices only.
const MIC = { id: 'mic:default', name: 'Microphone' };
const SYSTEM_AUDIO = { id: 'system_audio:default', name: 'System audio' };
const NATIVE_EVENTS = [
  'shutdown',
  'error',
  'window-closed',
  'window-switched',
  'recording-live', // a practice take's live streams are open (Practice mode)
];
// A long recording can take a long time to reach VideoDB, and the recorder retries a
// delivery for up to 24 hours; this wait only ends one the recorder has stopped reporting on.
const PROCESSING_WAIT_MS = 25 * 60 * 60 * 1000;
// The recorder may take a quarter of the recording's length plus 30 s to finish a long one,
// and at least 155 s; Stop waits for that and a margin.
const stopBudget = (seconds) =>
  Math.max(160000, Math.ceil((seconds / 4 + 30) * 1000) + 10000);
// The recorder's stages, as the engine knows them.
const STAGES = {
  ready: 'processing',
  uploaded: 'processing',
  processing: 'processing',
  complete: 'complete',
};
// Stages from recorders before the discard command was withdrawn: nothing to deliver.
const FORGOTTEN = ['discarding', 'discarded'];

function createLocalRecorder({
  CaptureClient,
  service,
  permissionStatus,
  permissionDecided = () => true,
  askMicrophone = null, // Record.md's own process asks for the microphone, when it can
}) {
  const events = new EventEmitter();
  // All forward and reverse lookups belong to one full account scope.
  const scope = () =>
    service.activeScope ? service.activeScope() : service.cachedIdentity?.()?.scopeId || null;
  let lookupScope = null;
  let generation = 0;
  // A delivery can outlast the recorder that began it.
  function deliveryCurrent() {
    if (!lookupScope) selectScope();
    const started = generation;
    return () => started === generation && currentLookups();
  }
  function selectScope(id = scope()) {
    if (id !== lookupScope) clearLookups();
    lookupScope = id;
  }
  const currentLookups = () => !!lookupScope && lookupScope === scope();
  const sessions = new Map(); // recordingId -> Record.md's session id, for this run
  const sessionRecordings = new Map(); // Record.md's session id -> recordingId
  // Practice takes record as live sessions (no owner): VideoDB's session id -> Record.md's.
  const practice = new Map();
  const sessionLive = new Map(); // Record.md's session id -> VideoDB's live session id
  // An event is this account's: a managed recording by its owner, a practice take by its session.
  const myPractice = (id) => practice.has(id) && currentLookups();
  const mine = (payload) =>
    payload?.owner
      ? currentLookups() && payload.owner === owner(lookupScope)
      : myPractice(payload?.sessionId);
  const delivering = new Set(); // recordings the recorder is sending in this run
  const retrying = new Set(); // deliveries the recorder is waiting to try again
  const waiters = new Map(); // active wait counts keyed by 'r:<recordingId>' or 'l:<liveSession>'
  const terminal = new Set(); // job keys whose last terminal outcome has arrived
  const recKey = (recordingId) => (recordingId ? `r:${recordingId}` : null);
  const liveKey = (liveSession) => (liveSession ? `l:${liveSession}` : null);
  function rememberRecording(recordingId, sessionId) {
    if (!recordingId || !sessionId) return;
    sessions.set(recordingId, sessionId);
    sessionRecordings.set(sessionId, recordingId);
  }
  function rememberLive(liveSession, sessionId) {
    if (!liveSession || !sessionId) return;
    practice.set(liveSession, sessionId);
    sessionLive.set(sessionId, liveSession);
  }
  function resolveIds(recordingId, liveSession) {
    const sessionId =
      (recordingId && sessions.get(recordingId)) ||
      (liveSession && practice.get(liveSession)) ||
      null;
    const recId = recordingId || (sessionId && sessionRecordings.get(sessionId)) || null;
    const capId = liveSession || (sessionId && sessionLive.get(sessionId)) || null;
    return { recId, capId, sessionId };
  }
  function isWaiting(recId, capId) {
    return (
      (recId && (waiters.get(recKey(recId)) || 0) > 0) ||
      (capId && (waiters.get(liveKey(capId)) || 0) > 0)
    );
  }
  function isActiveCapture(recId, capId) {
    return !!(
      active &&
      ((recId && active.recordingId === recId) || (capId && active.live === capId))
    );
  }
  // Retire lookup mappings only once a terminal outcome is known and no waiter or active
  // capture still needs them, while keeping retryable jobs intact for later recovery.
  function tryRetire(recId, capId, sessionId) {
    const isTerminal =
      (recId && terminal.has(recKey(recId))) ||
      (capId && terminal.has(liveKey(capId)));
    if (!isTerminal || isWaiting(recId, capId) || isActiveCapture(recId, capId))
      return;
    if (recId) {
      sessions.delete(recId);
      delivering.delete(recId);
      retrying.delete(recId);
      terminal.delete(recKey(recId));
    }
    if (capId) {
      practice.delete(capId);
      terminal.delete(liveKey(capId));
    }
    if (sessionId) {
      if (sessionRecordings.get(sessionId) === recId)
        sessionRecordings.delete(sessionId);
      if (sessionLive.get(sessionId) === capId)
        sessionLive.delete(sessionId);
    }
  }
  function markTerminal(recordingId, liveSession) {
    const { recId, capId, sessionId } = resolveIds(recordingId, liveSession);
    if (recId) terminal.add(recKey(recId));
    if (capId) terminal.add(liveKey(capId));
    tryRetire(recId, capId, sessionId);
  }
  async function withWaiter(key, work, cleanup) {
    const started = generation;
    waiters.set(key, (waiters.get(key) || 0) + 1);
    try {
      return await work();
    } finally {
      if (started === generation) {
        const left = (waiters.get(key) || 1) - 1;
        if (left > 0) waiters.set(key, left);
        else waiters.delete(key);
        cleanup();
      }
    }
  }
  function clearLookups() {
    generation++;
    lookupScope = null;
    sessions.clear();
    sessionRecordings.clear();
    practice.clear();
    sessionLive.clear();
    delivering.clear();
    retrying.clear();
    waiters.clear();
    terminal.clear();
  }
  let startedAt = 0; // when the current capture began, for Stop's budget
  let client = null;
  let stopping = null;
  let abandoned = false;
  let active = null; // { recordingId, sessionId } while capturing
  let nativePermissions;
  async function refreshNativePermissions() {
    if (process.platform !== 'linux') return;
    const capture = ensure();
    if (!capture.getPermissionStatus) return;
    const [screen, mic] = await Promise.all(
      ['screen-capture', 'microphone'].map(kind => request(() => capture.getPermissionStatus(kind))),
    );
    nativePermissions = {
      screen: screen === 'granted',
      mic: mic === 'granted',
      micDecided: mic === 'granted' || mic === 'denied',
      camera: false,
    };
  }
  let micAllowed = false; // the person said yes to Record.md's own microphone question

  // The recorder keeps each account's recordings apart by this key; it is not a credential.
  const owner = (scopeId = scope()) => {
    // Named `bloom-` since before the rename to Record.md. The recorder keeps this owner on each
    // recording, and VideoDB sees it as the recorder's user ID, so it is not renamed lightly.
    return scopeId ? `bloom-${scopeId.slice(0, 24)}` : null;
  };
  const tell = (name, recordingId, extra = {}, liveSession = null) =>
    events.emit('event', name, {
      recordingId,
      sessionId: sessions.get(recordingId) || practice.get(liveSession) || undefined,
      ...extra,
    });
  const authorise = (collectionId, current = () => true, scopeId) =>
    request(
      () => current()
        ? service.recorderAuthorization({ owner: owner(scopeId), collectionId, current })
        : null,
      { timeoutMs: 30000 },
    );

  function ensure() {
    if (abandoned) throw new ServiceError('cancelled');
    if (client) return client;
    const instance = new CaptureClient({
      apiUrl: service.apiUrl,
      // Recorder 0.3.7 sends this with each request, so VideoDB can tell Record.md's apart.
      clientName: 'record-md',
      // A fresh token every time it is asked for: the recorder asks when the last one failed.
      getRecorderToken: async (job) => {
        const id = lookupScope;
        const current = () => client === instance && id === lookupScope && mine(job);
        if (!current()) return null;
        try {
          const token = job.owner
            ? (await authorise(job.collectionId, current, id))?.token
            : await service.clientToken(owner(id), current);
          return current() ? token : null;
        } catch (error) {
          if (!current()) return null;
          throw error;
        }
      },
    });
    for (const name of NATIVE_EVENTS)
      instance.on(name, (payload) => {
        if (client !== instance) return;
        if (name === 'recording-live' && !myPractice(payload?.sessionId)) return;
        events.emit('event', name, payload);
      });
    // How far delivery has got: sending and VideoDB's work as one share, below 1 until done.
    instance.on('processing-progress', (payload) => {
      if (client !== instance || !mine(payload)) return;
      if (!Number.isFinite(payload.percent)) return;
      // While the recorder waits to try again it reports no estimate; the recording keeps
      // waiting for a better connection until a measured one says delivery is moving.
      if (retrying.has(payload.recordingId)) {
        if (payload.etaSeconds === null) return;
        retrying.delete(payload.recordingId);
      }
      tell('recording-progress', payload.recordingId, {
        progress: Math.min(0.99, Math.max(0, payload.percent / 100)),
      }, payload.sessionId);
    });
    instance.on('local-recording-ready', (payload) => {
      if (client !== instance || !myPractice(payload?.sessionId) || !payload.recordingId) return;
      rememberRecording(payload.recordingId, practice.get(payload.sessionId));
      if (active?.live === payload.sessionId) active.recordingId = payload.recordingId;
    });
    instance.on('processing-complete', (payload) => {
      if (client !== instance || !mine(payload)) return;
      delivering.delete(payload.recordingId);
      retrying.delete(payload.recordingId);
      tell('processing-complete', payload.recordingId, {
        result: { videoId: payload.result?.videoId },
      }, payload.sessionId);
      markTerminal(payload.recordingId, payload.sessionId);
    });
    for (const name of [
      'recording-failed',
      'processing-failed',
      'recording-token-error',
    ])
      instance.on(name, (payload) => {
        const id = payload?.recordingId;
        if (client !== instance || !currentLookups()) return;
        if (payload?.owner && payload.owner !== owner(lookupScope)) return;
        // Some failures identify only the recording. A supplied live session
        // must match even if the recording id is already known.
        if (payload?.sessionId && !payload.owner) {
          if (!practice.has(payload.sessionId)) return;
        } else if (!sessions.has(id) && !delivering.has(id)) return;
        // Still retrying: the recorder carries on by itself, and its wait stays open.
        if (payload?.retrying === true) {
          if (id) retrying.add(id);
          tell('recording-relay-failed', id, { permanent: false, retrying: true }, payload?.sessionId);
          return;
        }
        delivering.delete(id);
        retrying.delete(id);
        // The recorder keeps the recording and can send it again unless it says it cannot.
        const permanent = payload?.retryable === false;
        tell('recording-relay-failed', payload?.recordingId, {
          permanent,
        }, payload?.sessionId);
        if (permanent) markTerminal(id, payload?.sessionId);
      });
    client = instance;
    return client;
  }
  // What the installed recorder can do; refuses one too old to record at all.
  async function managed() {
    const capabilities = await request(() => ensure().getCapabilities());
    if (!capabilities.managedDeferredRecording)
      throw new ServiceError(
        'recorder-outdated',
        'Recording needs a newer recorder. Update Record.md and try again.',
      );
    return capabilities;
  }
  // The height to record at, as the recorder's start option. 720p is the recorder's own and
  // is not sent. 1080p is sent only to a recorder that says it offers it: an older one
  // refuses a start that names a size, and the recording is then made at 720p instead.
  const sized = (resolution, capabilities) =>
    resolution === '1080p' && capabilities?.resolutions?.includes('1080p') ? { resolution } : {};
  async function list(current = deliveryCurrent()) {
    if (!current()) return [];
    await managed();
    return request(() => current() ? ensure().listRecordings({ owner: owner() }) : []);
  }
  // Ask the recorder to send a recording it already has. Resolves with the video when it
  // was already in VideoDB, or with nothing once the recorder has taken it on.
  async function deliver(recordingId, current) {
    const authorization = await authorise(undefined, current);
    if (!current()) return null;
    delivering.add(recordingId);
    try {
      const answer = await request(
        () =>
          current() ? ensure().relayRecording({
            recordingId,
            owner: owner(),
            uploadToken: authorization.token,
          }) : null,
        { mutation: true },
      );
      if (current() && answer?.status === 'complete' && answer.result?.videoId) {
        delivering.delete(recordingId);
        return { recordingId, result: { videoId: answer.result.videoId } };
      }
      return null;
    } catch (error) {
      if (current()) delivering.delete(recordingId);
      throw error;
    }
  }

  // A practice take: the recorder runs a live session so VideoDB can transcribe while it
  // records, and keeps the file and sends it after Stop, as with any recording.
  async function startLive({ sessionId, channels, live, resolution }, current) {
    const refused = (message) =>
      Object.assign(new ServiceError('recorder-refused', message), { refused: true });
    const capture = ensure();
    // The SDK reads a live session's token from its constructor; the one client this run has
    // (only one recorder may run) is given it here. A managed recording never reads it.
    const size = sized(resolution, await request(() => capture.getCapabilities()).catch(() => null));
    if (!current()) return { cancelled: true };
    let refusal = null;
    let started;
    try {
      started = await request(
        async () => {
          try {
            if (!current()) return { cancelled: true };
            capture.sessionToken = live.token;
            rememberLive(live.captureSessionId, sessionId);
            return await capture.startSession({
              ...size,
              sessionId: live.captureSessionId,
              channels: channels.map(({ channelId, type }) => ({
                channelId,
                type,
                store: true,
                ...(type === 'video' ? { isPrimary: true } : {}),
              })),
            });
          } catch (error) {
            if (error?.name === 'CaptureCommandError' || /already active/i.test(String(error?.message)))
              refusal = error;
            throw error;
          }
        },
        { timeoutMs: 315000, mutation: true },
      );
    } catch (error) {
      if (!refusal) throw error;
      practice.delete(live.captureSessionId);
      if (sessionLive.get(sessionId) === live.captureSessionId)
        sessionLive.delete(sessionId);
      console.warn(
        `[record] the recorder refused a practice take: ${refusal.code || 'no code'} ${String(refusal.message || '').slice(0, 300)}`,
      );
      const failure = refused('Recording could not start. Try again.');
      failure.targetMissing = refusal.code === 'TARGET_NOT_FOUND';
      const reason = refusalReason(refusal);
      if (reason) failure.reason = reason;
      throw failure;
    }
    if (started?.cancelled) {
      practice.delete(live.captureSessionId);
      if (sessionLive.get(sessionId) === live.captureSessionId)
        sessionLive.delete(sessionId);
      return started;
    }
    const recordingId = started?.recordingId || null;
    if (recordingId) rememberRecording(recordingId, sessionId);
    active = {
      recordingId,
      sessionId,
      live: live.captureSessionId,
      trackIds: {
        screen: channels.find((channel) => channel.type === 'video')?.channelId,
        mic: MIC.id,
        system_audio: SYSTEM_AUDIO.id,
      },
    };
    startedAt = Date.now();
    return { recordingId, captureSessionId: live.captureSessionId };
  }
  async function stopLive() {
    const { recordingId, live } = active;
    await request(() => ensure().stopSession(), {
      timeoutMs: stopBudget((Date.now() - startedAt) / 1000),
      mutation: true,
    });
    active = null;
    if (recordingId) delivering.add(recordingId);
    tell('local-recording-ready', recordingId, { stage: 'processing' }, live);
  }

  return {
    ownerName: () => owner(),
    // Restore unfinished practice session mappings for the active account before the
    // recorder client initializes so retained live uploads can still refresh tokens
    // and settle after sign-out or restart.
    restore(records = [], scopeId) {
      selectScope(scopeId);
      for (const r of records) {
        if (!r?.captureSessionId || !r.sessionId || r.videoId || r.status === 'ready')
          continue;
        rememberLive(r.captureSessionId, r.sessionId);
        if (r.recordingId) rememberRecording(r.recordingId, r.sessionId);
      }
    },
    onEvent(listener) {
      events.on('event', listener);
      return () => events.off('event', listener);
    },
    refreshNativePermissions,
    permissions() {
      if (nativePermissions) return nativePermissions;
      return {
        screen: permissionStatus('screen'),
        mic: micAllowed || permissionStatus('microphone'),
        // macOS has an answer for the microphone: allowed or refused, not still asking.
        micDecided: micAllowed || permissionDecided('microphone'),
        camera: false,
      };
    },
    async requestPermission(key) {
      if (key !== 'screen' && askMicrophone) {
        // The answer to the question is the status; macOS's own reading can lag behind it.
        micAllowed = (await askMicrophone()) === true;
        return this.permissions();
      }
      await request(() =>
        ensure().requestPermission(
          key === 'screen' ? 'screen-capture' : 'microphone',
        ),
      );
      return this.permissions();
    },
    async channels() {
      const groups = await request(() => ensure().listChannels());
      await refreshNativePermissions();
      return {
        displays: Array.from(groups.displays || []).map((c) => ({
          id: c.id,
          name: c.name,
        })),
        mics: Array.from(groups.mics || []).length ? [MIC] : [],
        systemAudio: Array.from(groups.systemAudio || []).length
          ? [SYSTEM_AUDIO]
          : [],
      };
    },
    // The windows that can be recorded right now. Record.md's own are left out, and so are
    // windows that are not on screen, which cannot be captured.
    async windows() {
      const found = await request(() => ensure().getWindows());
      return {
        supported: !!(found?.supported && found.supportsDeferredWindow),
        windows: Array.from(found?.windows || [])
          .filter(
            (w) =>
              w.isOnScreen &&
              w.bundleId !== 'com.videodb.record-md' &&
              w.appName !== 'Record.md',
          )
          .map((w) => ({
            id: w.channelId,
            app: w.appName || 'App',
            title: w.title || 'Untitled window',
            width: w.width,
            height: w.height,
          })),
      };
    },
    // While recording a window: move to another one, or blank it with a plain card.
    switchWindow: (id) =>
      request(() => ensure().switchWindow({ channelId: id }), {
        mutation: true,
      }),
    setWindowEnabled: (enabled) =>
      request(() => ensure().setWindowEnabled({ enabled }), { mutation: true }),
    // Recordings of this account that VideoDB does not have yet, or that it has just been
    // given: found again after a restart. Listing never sends anything.
    async recover() {
      const jobs = await list();
      return jobs
        .filter(
          (job) =>
            !FORGOTTEN.includes(job.stage) &&
            job.recordingId !== active?.recordingId,
        )
        .map((job) => ({
          recordingId: job.recordingId,
          sessionId: sessions.get(job.recordingId),
          stage: STAGES[job.stage] || 'failed',
          ...(job.stage === 'complete' && job.result?.videoId
            ? { result: { videoId: job.result.videoId } }
            : {}),
          metadata: { duration_seconds: job.durationSeconds },
          // Not while the recorder waits to try again: that recording waits for a connection.
          ...(job.stage !== 'complete' &&
          !retrying.has(job.recordingId) &&
          Number.isFinite(job.progress?.percent)
            ? { progress: Math.min(0.99, job.progress.percent / 100) }
            : {}),
        }));
    },
    // Starts capture once VideoDB has authorised it. Throws `refused` when nothing is being
    // recorded, so Start can simply be pressed again.
    // live: { captureSessionId, token } for a practice take, recorded as a live session.
    // resolution: '720p' or '1080p', the height to record at.
    async start({ sessionId, channels, title, live = null, resolution }, current = () => true) {
      selectScope();
      if (live) return startLive({ sessionId, channels, live, resolution }, current);
      if (!owner())
        throw new ServiceError(
          'signed-out',
          'Connect your VideoDB account first.',
        );
      // reason: VideoDB's plan limit or no credit, kept for counting (errors.js refusalReason).
      const refused = (message, code = 'recorder-refused', reason = null) =>
        Object.assign(new ServiceError(code, message), {
          refused: true,
          ...(reason ? { reason } : {}),
        });
      let authorization;
      let size;
      try {
        size = sized(resolution, await managed());
        if (!current()) return { cancelled: true };
        authorization = await authorise(undefined, current);
        if (!current()) return { cancelled: true };
      } catch (error) {
        const safe = safeError(error);
        // Another app holds the recorder: kept as such, so its warning goes once it is free.
        throw refused(safe.message, safe.code === 'recorder-busy' ? safe.code : undefined, refusalReason(safe));
      }
      let refusal = null; // the recorder answered, and the answer was no
      let started;
      try {
        started = await request(
          async () => {
            try {
              if (!current()) return { cancelled: true };
              return await ensure().startRecording({
                live: false,
                owner: owner(),
                collectionId: authorization.collectionId,
                uploadToken: authorization.token,
                ...size,
                ...(title ? { name: title } : {}),
                channels: channels.map(({ channelId, type }) => ({
                  channelId,
                  type,
                })),
              });
            } catch (error) {
              if (error?.name === 'CaptureCommandError') refusal = error;
              throw error;
            }
          },
          { timeoutMs: 315000, mutation: true },
        );
      } catch (error) {
        if (!refusal) throw error; // no answer: capture may or may not have begun
        // The recorder's own reason, for the log; the person sees the plain sentence below.
        console.warn(
          `[record] the recorder refused to start: ${refusal.code || 'no code'} ${String(refusal.message || '').slice(0, 300)}`,
        );
        const failure = refused(
          refusal.code === 'TARGET_NOT_FOUND'
            ? 'That window or display is no longer available. Choose what to record again.'
            : // Linux on Wayland: the desktop asks what to share, and nobody answered in time.
              process.platform === 'linux' && refusal.code === 'NATIVE_START_FAILED'
              ? 'Recording could not start. When your desktop asks what to share, choose the screen, then try again.'
              : process.platform === 'darwin'
              ? 'Recording could not start. Check that Record.md may record the screen in System Settings, then try again.'
              : 'Recording could not start. Try again.',
          undefined,
          refusalReason(refusal),
        );
        failure.targetMissing = refusal.code === 'TARGET_NOT_FOUND';
        throw failure;
      }
      if (started.cancelled) return started;
      rememberRecording(started.recordingId, sessionId);
      active = {
        recordingId: started.recordingId,
        sessionId,
        trackIds: {
          screen: channels.find(channel => channel.type === 'video')?.channelId,
          mic: MIC.id,
          system_audio: SYSTEM_AUDIO.id,
        },
      };
      startedAt = Date.now();
      return { recordingId: started.recordingId };
    },
    // Ends capture. Once the recorder says the recording is ready it sends it by itself.
    // Resolves once capture has ended; throws only while capture may still be running, so
    // Stop can be tried again.
    async stop() {
      if (active?.live) return stopLive();
      const recordingId = active?.recordingId;
      let result;
      let ended = false; // read from the SDK's own error, before it is made safe to show
      try {
        result = await request(
          async () => {
            try {
              return await ensure().stopRecording();
            } catch (error) {
              ended =
                error?.code === 'FINALIZE_FAILED' ||
                /no managed recording is active/i.test(String(error?.message));
              throw error;
            }
          },
          { timeoutMs: stopBudget((Date.now() - startedAt) / 1000), mutation: true },
        );
      } catch (error) {
        // The recorder says nothing is being recorded, and Record.md knew of nothing either.
        if (ended && !recordingId) return { nothing: true };
        if (!ended) throw error;
        // It could not be finished: the engine learns so when it waits for it.
        active = null;
        return;
      }
      const id = recordingId || result.recordingId;
      active = null;
      delivering.add(id);
      tell('local-recording-ready', id, {
        stage: 'processing',
        metadata: { duration_seconds: result.durationSeconds },
      });
    },
    pause: (tracks) =>
      request(() => ensure().pauseTracks(tracks.map(track => active?.trackIds[track] || track)), { mutation: true }),
    resume: (tracks) =>
      request(() => ensure().resumeTracks(tracks.map(track => active?.trackIds[track] || track)), { mutation: true }),
    // Recover: ask the recorder to send a recording again. Resolves once it has taken it on.
    async relay(recordingId, sessionId) {
      const current = deliveryCurrent();
      const live = sessionLive.get(sessionId);
      if (live) {
        // Live recordings have no managed owner. Use the same authorisation as
        // the recorder's own token refresh, only for this account's retained take.
        const id = lookupScope;
        const retained = () => current() && myPractice(live) &&
          practice.get(live) === sessionId && sessions.get(recordingId) === sessionId;
        if (!retained()) return;
        const token = await service.clientToken(owner(id), retained);
        if (!retained()) return;
        const answer = await request(() => retained()
          ? ensure().relayRecording({ recordingId, uploadToken: token })
          : null, { mutation: true });
        if (retained() && answer?.status === 'complete' && answer.result?.videoId) {
          tell('processing-complete', recordingId, { result: answer.result }, live);
          markTerminal(recordingId, live);
        }
        return;
      }
      const job = (await list(current)).find((j) => j.recordingId === recordingId);
      if (!current()) return;
      if (!job || FORGOTTEN.includes(job.stage))
        throw new ServiceError(
          'not-found',
          'This recording is from an earlier version of the app and cannot be finished here.',
        );
      if (job.stage === 'complete' && job.result?.videoId) {
        tell('processing-complete', recordingId, {
          result: { videoId: job.result.videoId },
        });
        markTerminal(recordingId);
        return;
      }
      const done = await deliver(recordingId, current);
      if (current() && done) {
        tell('processing-complete', recordingId, done);
        markTerminal(recordingId);
      }
    },
    // Resolves when the recording is in VideoDB. One found after a restart is handed back
    // to the recorder first: listing it does not send it.
    async wait(target) {
      const current = deliveryCurrent();
      if (!current()) return;
      const recordingId =
        target.recordingId ||
        (target.sessionId && sessionRecordings.get(target.sessionId)) ||
        undefined;
      const liveSession = target.sessionId
        ? sessionLive.get(target.sessionId)
        : undefined;
      if (!recordingId && liveSession) {
        let done;
        return withWaiter(
          liveKey(liveSession),
          async () => {
            try {
              done = await ensure().waitForProcessing({
                sessionId: liveSession,
                timeoutMs: PROCESSING_WAIT_MS,
              });
            } catch {
              throw new ServiceError('unavailable', 'Processing did not finish.');
            }
            return {
              recordingId: done.recordingId,
              sessionId: target.sessionId,
              result: { videoId: done.result?.videoId },
            };
          },
          () => {
            const { recId, capId, sessionId } = resolveIds(
              done?.recordingId,
              liveSession,
            );
            tryRetire(recId, capId, sessionId);
          },
        );
      }
      if (!recordingId)
        throw new ServiceError(
          'not-found',
          'This recording is not known here.',
        );
      const sessionId = sessions.get(recordingId) || target.sessionId;
      if (sessionId) rememberRecording(recordingId, sessionId);
      const answer = (done) => ({
        recordingId,
        sessionId,
        result: { videoId: done.result?.videoId },
      });
      const key = recKey(recordingId);
      return withWaiter(
        key,
        async () => {
          if (!delivering.has(recordingId) && active?.recordingId !== recordingId) {
            const job = (await list(current)).find((j) => j.recordingId === recordingId);
            if (!current()) return;
            if (!job || !STAGES[job.stage])
              throw new ServiceError('unavailable', 'Processing did not finish.');
            if (job.stage === 'complete') {
              terminal.add(key);
              return answer(job);
            }
            const done = await deliver(recordingId, current);
            if (!current()) return;
            if (done) {
              terminal.add(key);
              return answer(done);
            }
          }
          try {
            return answer(
              await ensure().waitForProcessing({
                recordingId,
                timeoutMs: PROCESSING_WAIT_MS,
              }),
            );
          } catch (error) {
            if (current()) delivering.delete(recordingId);
            console.warn(`[record] waiting for a recording ended: ${String(error?.message || error).slice(0, 200)}`);
            throw new ServiceError('unavailable', 'Processing did not finish.');
          }
        },
        () => {
          const { recId, capId, sessionId: resolvedSession } = resolveIds(recordingId);
          tryRetire(recId, capId, resolvedSession);
        },
      );
    },
    // Quitting or signing out never waits for a recording to reach VideoDB: the recorder
    // picks it up again on the next launch.
    shutdown() {
      // The SDK refuses a second shutdown. Keep the client reachable until
      // the first one ends, in case quitting has to end its process.
      if (stopping) return stopping;
      stopping = Promise.resolve().then(async () => {
        try {
          if (active) await this.stop().catch(() => {});
          if (client) await client.shutdown({ waitForProcessing: false });
        } finally {
          client = null;
          active = null;
          clearLookups();
          stopping = null;
        }
      });
      return stopping;
    },
    // Quitting with a recorder that has not answered its shutdown: end its process so it
    // cannot keep running without Record.md. The SDK has no public call for this, so this is the
    // one place that reaches past it. What the recorder keeps is untouched.
    abandon() {
      abandoned = true;
      try {
        client?.binaryManager?.kill?.();
      } catch {
        // nothing more can be done from here
      }
      client = null;
      active = null;
      clearLookups();
    },
  };
}

module.exports = { createLocalRecorder, stopBudget };
