// Re-recording from a point. A take is a recording like any other, made with the same sources;
// it knows which recording it continues and from when (takeOf). Once it is ready, VideoDB
// joins the recording up to that point with the whole take into a new video, which Make then
// works on as it would on the recording itself. The recording is never changed; "Use the
// original" lets the joined take go.
const { quiet } = require('./make');
const { paragraphs } = require('./paragraphs');
const { safeError } = require('./errors');

const TRANSCRIPT_TRIES = 36; // about three minutes for VideoDB to transcribe the joined take
const TRANSCRIPT_WAIT = 5000;

// start: the engine's own start, which asks the recorder and makes the take's record.
function createTakes(
  ctx,
  service,
  { start, wait = TRANSCRIPT_WAIT },
) {
  const joining = new Set();
  const transcribing = new Set(); // joined takes whose transcript is being waited for

  // The joined take's transcript, when VideoDB has it: what Make needs to cut and caption.
  // While it is awaited the take says so (transcriptStatus), and if it never comes, that too.
  // again: VideoDB did not take the first request for it, so it is asked once more.
  async function transcribe(id, videoId, { again = false } = {}) {
    if (transcribing.has(videoId)) return;
    transcribing.add(videoId);
    try {
      if (again) await requestAgain(id, videoId);
      await waitForTranscript(id, videoId);
    } finally {
      transcribing.delete(videoId);
    }
  }
  // Changes the joined take, if it is still the one with this video.
  const updateTake = (id, videoId, change) => {
    const take = ctx.find(id)?.take;
    if (take?.videoId !== videoId) return null;
    ctx.update(id, { take: { ...take, ...change } });
    return take;
  };
  async function requestAgain(id, videoId) {
    try {
      await service.requestTranscript(videoId);
      updateTake(id, videoId, { indexed: true });
    } catch (error) {
      console.warn(`[take] the joined take's transcript was not requested: ${safeError(error).code}`);
    }
  }
  async function waitForTranscript(id, videoId) {
    if (!updateTake(id, videoId, { transcriptStatus: 'processing' })) return;
    let last = null;
    for (let i = 0; i < TRANSCRIPT_TRIES; i++) {
      const found = await service.transcript(videoId).catch((error) => {
        last = error;
        return null;
      });
      if (found?.text?.trim()) {
        const take = ctx.find(id)?.take;
        if (take?.videoId !== videoId) return; // let go in the meantime
        ctx.update(id, {
          take: {
            ...take,
            transcript: found.text,
            transcriptStatus: 'ready',
            paragraphs: paragraphs(found.words),
            quiet: quiet(found.words, take.duration),
          },
        });
        return;
      }
      await new Promise((done) => setTimeout(done, wait));
    }
    console.warn(
      `[take] no transcript for the joined take after ${TRANSCRIPT_TRIES} tries${last ? `: ${safeError(last).code}` : ''}`,
    );
    updateTake(id, videoId, { transcriptStatus: 'error' });
  }

  async function join(takeRecord) {
    const { id: originalId, from, base } = takeRecord.takeOf;
    const original = ctx.find(originalId);
    if (!original?.videoId || joining.has(takeRecord.id)) return;
    // A take can follow an earlier take: it joins onto the video Make was showing.
    const onto = base && original.take?.videoId === base ? original.take : null;
    const baseLength = onto ? onto.duration : original.duration;
    // Already joined, or let go: nothing to do.
    if (
      original.take?.takeId === takeRecord.id &&
      original.take.status !== 'error'
    )
      return;
    joining.add(takeRecord.id);
    const scope = ctx.scope();
    const kept = {
      from,
      takeId: takeRecord.id,
      takeLength: takeRecord.duration,
      baseLength,
    };
    ctx.update(originalId, { take: { status: 'joining', ...kept } });
    try {
      const made = await service.joinTake({
        videoId: onto ? onto.videoId : original.videoId,
        from,
        takeVideoId: takeRecord.videoId,
        takeDuration: takeRecord.duration,
        title: `${original.title} · take`,
      });
      if (scope !== ctx.scope()) return;
      if (ctx.find(originalId)?.take?.takeId !== takeRecord.id) return;
      ctx.update(originalId, {
        take: { status: 'ready', ...kept, ...made },
      });
      await transcribe(originalId, made.videoId);
    } catch (error) {
      console.warn(`[take] the take was not joined: ${safeError(error).code}`);
      if (
        scope === ctx.scope() &&
        ctx.find(originalId)?.take?.takeId === takeRecord.id
      )
        ctx.update(originalId, { take: { status: 'error', ...kept } });
    } finally {
      joining.delete(takeRecord.id);
    }
  }

  return {
    // A take is ready: join it to the recording it continues.
    onReady(id) {
      const record = ctx.find(id);
      if (record?.takeOf && record.videoId) ctx.run(() => join(record));
    },
    // A recording is opened: a joined take whose transcript was still awaited when Record.md
    // closed, or never came, is waited for again.
    onOpen(id) {
      const take = ctx.find(id)?.take;
      if (take?.status === 'ready' && take.videoId && !take.transcript)
        ctx.run(() =>
          transcribe(id, take.videoId, {
            again: take.indexed === false && take.transcriptStatus === 'error',
          }),
        );
    },
    commands: {
      // Record again from a moment of a recording, with the sources chosen now.
      // onTake: from a moment of the joined take Make is showing, not of the recording.
      async recordTake({ id, from, onTake = false }) {
        const record = ctx.find(id);
        if (!record?.videoId || record.readOnly || record.status !== 'ready')
          return;
        const base =
          onTake && record.take?.status === 'ready' ? record.take : null;
        if (!(from >= 0 && from < ((base || record).duration || 0))) return;
        return start({
          take: {
            of: id,
            from,
            title: record.title,
            ...(base ? { base: base.videoId } : {}),
          },
        });
      },
      // The recording as it was: the joined take is let go (its video stays in VideoDB).
      useOriginal({ id }) {
        if (ctx.find(id)?.take) ctx.update(id, { take: null });
      },
      // A take that could not be joined is tried again.
      retryTake({ id }) {
        const take = ctx.find(id)?.take;
        const takeRecord = take && ctx.find(take.takeId);
        if (take?.status === 'error' && takeRecord?.videoId)
          return join(takeRecord);
      },
    },
  };
}

module.exports = { createTakes };
