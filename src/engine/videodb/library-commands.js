const { newRecord, discarded, KEEP_DISCARDED_MS } = require('./model');
const { safeError } = require('./errors');
const { paragraphs } = require('./paragraphs');
const { quiet } = require('./make');

// A recording that one list leaves out is asked about by itself, a few at a time.
const CHECKS_PER_REFRESH = 20;
const CHECK_AGAIN_MS = 15 * 60 * 1000;

// Whether two lists hold the same records in the same order. What the refresh kept from this
// computer is the same object, so only VideoDB's own fields are compared by value.
const sameValue = (a, b) =>
  a === b || (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null &&
    JSON.stringify(a) === JSON.stringify(b));
function sameRecords(next, current) {
  if (next.length !== current.length) return false;
  return next.every((r, i) => {
    const was = current[i];
    if (r === was) return true;
    const keys = Object.keys(r);
    return keys.length === Object.keys(was).length && keys.every((key) => key in was && sameValue(r[key], was[key]));
  });
}

function createLibraryCommands(
  ctx,
  service,
  { beforeRename = async () => {}, now = Date.now } = {},
) {
  const askedAt = new Map(); // video id -> when VideoDB was last asked about it, this run
  let leftOut = new Set(); // video ids the last list did not include
  let asking = null;

  // VideoDB's list is never taken as proof that a recording is gone: one short, cut-off or empty
  // answer would otherwise take its versions, marks and notes, which exist only on this computer.
  // A record goes only when VideoDB says it has no such video.
  async function confirmMissing(scope) {
    const due = [...leftOut]
      .filter((videoId) => now() - (askedAt.get(videoId) ?? -Infinity) >= CHECK_AGAIN_MS)
      .sort((a, b) => (askedAt.get(a) ?? -Infinity) - (askedAt.get(b) ?? -Infinity))
      .slice(0, CHECKS_PER_REFRESH);
    for (const videoId of due) {
      if (scope !== ctx.scope()) return;
      askedAt.set(videoId, now());
      let answer;
      try {
        answer = await service.reconcileRecording(videoId);
      } catch (error) {
        // Offline, or VideoDB did not answer: everything stays as it is, asked again later.
        console.warn(`[library] a recording missing from the list was not checked: ${safeError(error).code}`);
        return;
      }
      if (scope !== ctx.scope()) return;
      const record = ctx.get().recordings.find((r) => r.videoId === videoId);
      if (!record || !leftOut.has(videoId)) continue;
      if (answer?.exists === false && !answer.reconciliationNeeded)
        ctx.records(ctx.get().recordings.filter((r) => r.videoId !== videoId));
      else if (answer?.exists && answer.recording) {
        const { id, ...found } = answer.recording;
        leftOut.delete(videoId);
        ctx.records(
          ctx.get().recordings.map((r) =>
            r.id === record.id
              ? {
                  ...r,
                  ...found,
                  ...(answer.reconciliationNeeded ? {} : { pendingOperation: null }),
                  status: found.streamUrl ? 'ready' : 'processing',
                  jobStage: found.streamUrl ? 'complete' : 'playback',
                }
              : r,
          ),
        );
      }
    }
  }
  function askAboutMissing(scope) {
    if (asking) return asking;
    asking = confirmMissing(scope).finally(() => {
      asking = null;
    });
    return asking;
  }

  async function refresh() {
    const scope = ctx.scope();
    const remote = await service.listRecordings();
    if (scope !== ctx.scope()) return;
    const records = ctx.get().recordings;
    const operations = new Map();
    for (const op of service.pendingOperations())
      if (!operations.has(op.key)) operations.set(op.key, op);
    const accepted = new Set(remote.map((r) => r.id));
    // A joined take is kept in the collection, but it belongs to its recording, not the list.
    const joined = new Set(records.map((r) => r.take?.videoId).filter(Boolean));
    // Each video's own record: the first one with that video id or that id, as a search of the
    // list in order would find it.
    const byId = new Map();
    for (const r of records)
      for (const key of [r.videoId, r.id])
        if (key && !byId.has(key)) byId.set(key, r);
    const merged = remote.filter((item) => !joined.has(item.id)).map((item) => {
      const local = byId.get(item.id);
      const operation = operations.get(`video:${item.id}`);
      return {
        ...newRecord({ id: item.id, title: item.title }),
        ...local,
        ...item,
        id: local?.id || item.id,
        videoId: item.id,
        pendingOperation: operation?.kind || null,
        status: item.streamUrl ? 'ready' : 'processing',
        jobStage: item.streamUrl ? 'complete' : 'playback',
      };
    });
    // Left out of this answer: kept with everything held here, and asked about by itself.
    const missing = records.filter((r) => r.videoId && !accepted.has(r.videoId));
    leftOut = new Set(missing.map((r) => r.videoId));
    const next = [...records.filter((r) => !r.videoId), ...merged, ...missing];
    // Nothing new from VideoDB: nothing is written or sent.
    if (!sameRecords(next, records)) ctx.records(next);
    if (!ctx.get().online) ctx.set({ online: true });
    // In the background: signing in and opening the library do not wait for it.
    if (missing.length)
      askAboutMissing(scope).catch((error) =>
        console.warn(`[library] checking missing recordings stopped: ${safeError(error).code}`),
      );
  }
  async function open(id) {
    const scope = ctx.scope();
    const record = ctx.find(id);
    if (!record?.videoId) return;
    // Playback failure must not hide a readable transcript, or vice versa.
    const [playback, transcript] = await Promise.allSettled([
      service.getPlayback(record.videoId, record.collectionId),
      service.transcript(record.videoId, record.collectionId),
    ]);
    if (scope !== ctx.scope()) return;
    if (playback.status === 'fulfilled')
      ctx.update(id, {
        streamUrl: playback.value.streamUrl,
        playerUrl: playback.value.playerUrl,
        thumbnailUrl: playback.value.thumbnailUrl,
        status: playback.value.streamUrl ? 'ready' : 'processing',
      });
    if (transcript.status === 'fulfilled' && transcript.value.text.trim())
      ctx.update(id, {
        transcript: transcript.value.text,
        transcriptStatus: transcript.value.status,
        paragraphs: paragraphs(transcript.value.words),
        // Where nothing is said: what a tighter version would cut.
        quiet: quiet(transcript.value.words, ctx.find(id)?.duration),
      });
    else
      ctx.update(id, {
        transcriptStatus: record.transcript
          ? 'ready'
          : transcript.status === 'fulfilled'
            ? transcript.value.status
            : 'error',
      });
    if (playback.status === 'rejected') throw playback.reason;
  }

  // Discarded recordings 7 days old or more go from VideoDB, then from the list. Run once a
  // launch or sign-in, in the background; one whose delete fails stays hidden and is tried
  // again next time. One that never reached VideoDB waits until it has.
  async function clearDiscarded() {
    const scope = ctx.scope();
    const due = ctx
      .get()
      .recordings.filter(
        (r) => discarded(r) && r.videoId && Date.now() - r.discardedAt >= KEEP_DISCARDED_MS,
      );
    for (const record of due) {
      if (scope !== ctx.scope()) return;
      // Restored while earlier ones were being deleted: kept. Once its delete is asked for,
      // the video is gone and the record goes with it.
      if (!discarded(ctx.find(record.id))) continue;
      try {
        await service.deleteRecording(record.videoId);
      } catch (error) {
        // An earlier delete that was not confirmed: gone already, or tried again next time.
        const gone =
          error?.code === 'reconciliation-needed' &&
          (await service.reconcileRecording(record.videoId).catch(() => null))?.exists === false;
        if (!gone) {
          console.warn(`[discarded] not deleted yet, tried again next launch: ${safeError(error).code}`);
          continue;
        }
      }
      if (scope !== ctx.scope()) return;
      ctx.records(ctx.get().recordings.filter((r) => r.id !== record.id));
    }
  }

  const commands = {
    refresh,
    // A discarded recording back where it was.
    restoreDiscarded({ id }) {
      const record = ctx.get().recordings.find((r) => r.id === id);
      if (!discarded(record)) return;
      ctx.records(
        ctx.get().recordings.map((r) => {
          if (r.id !== id) return r;
          const { discardedAt, ...kept } = r;
          return kept;
        }),
      );
    },
    openRecording: ({ id }) => open(id),
    async renameRecording({ id, text }) {
      const record = ctx.find(id);
      if (!record || record.readOnly) return;
      const scope = ctx.scope();
      ctx.update(id, { titleOrigin: 'user', requestedTitle: text });
      await beforeRename(id);
      if (scope !== ctx.scope()) return;
      if (!record.videoId) {
        ctx.update(id, { title: text, requestedTitle: text });
        return;
      }
      ctx.update(id, { pendingOperation: 'rename' });
      const result = await service.rename(record.videoId, text);
      ctx.update(id, {
        title: result.title,
        titleOrigin: 'user',
        requestedTitle: text,
        pendingOperation: null,
      });
      if (ctx.get().result?.id === id)
        ctx.set({ result: { ...ctx.get().result, title: result.title } });
    },
    async deleteRecording({ id }) {
      const record = ctx.find(id);
      if (!record?.videoId || record.readOnly) return;
      ctx.update(id, { pendingOperation: 'delete' });
      await service.deleteRecording(record.videoId);
      ctx.records(ctx.get().recordings.filter((r) => r.id !== id));
    },
    async reconcileRecording({ id }) {
      const record = ctx.find(id);
      if (!record?.videoId) return;
      const result = await service.reconcileRecording(record.videoId);
      if (result.reconciliationNeeded) return;
      if (!result.exists)
        ctx.records(ctx.get().recordings.filter((r) => r.id !== id));
      else
        ctx.update(id, {
          title: result.recording.title,
          pendingOperation: null,
        });
    },
    async requestTranscript({ id }) {
      const record = ctx.find(id);
      if (!record?.videoId || record.readOnly) return;
      if (record.transcriptStatus === 'processing') return;
      const scope = ctx.scope();
      ctx.update(id, { transcriptStatus: 'processing' });
      try {
        await service.requestTranscript(record.videoId);
      } catch (error) {
        if (scope === ctx.scope())
          ctx.update(id, {
            transcriptStatus: record.transcript
              ? 'ready'
              : error.uncertain
                ? 'error'
                : 'not-requested',
          });
        throw error;
      }
      if (scope === ctx.scope()) {
        ctx.update(id, { transcriptRequested: true });
        await open(id);
      }
    },
  };
  return { commands, refresh, open, clearDiscarded, checked: () => asking || Promise.resolve() };
}

module.exports = { createLibraryCommands };
