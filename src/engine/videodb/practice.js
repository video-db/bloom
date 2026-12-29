// Practice mode: a recording with a goal, live tips while it records and feedback afterwards.
// The take records as a live session so VideoDB transcribes the microphone while it records
// (see live.js); the coach (practice-coach.js) turns that transcript into tips and feedback.
// Transcript words stay in memory and in the recording's feedback; the log gets kinds, never words.
const coach = require('./practice-coach');
const { safeError } = require('./errors');
const { writeText } = require('./ai-text');
const { addLines, linesFromWords } = require('./practice-fill');
const { canStart, discarded } = require('./model');

const LIVE_WAIT_MS = 3 * 60 * 1000; // VideoDB opens the live streams a little after capture starts
const LIVE_POLL_MS = 2000;
// No streams in that time: they are asked for again after these waits, then every last one, until Stop.
const LIVE_AGAIN_MS = [30, 60, 120, 240].map((s) => s * 1000);
const LIVE_AGAIN_LOOK_MS = 20 * 1000; // each later look polls this long
// A dropped live transcript is started again after these waits, then every last one, until Stop.
// The waits go on growing across drops: they start again from the first only once a restarted
// transcript has sent a line or stayed up for STEADY_MS, so one that VideoDB accepts and drops
// at once is not started again every second.
const RECONNECT_MS = [1, 2, 4, 8, 15, 30].map((s) => s * 1000);
const STEADY_MS = 60 * 1000;
const STOP_WAIT_MS = 10 * 1000; // a stop of the old transcript is not waited for longer
const STORED_WAIT_MS = 8000; // after Stop, the stored lines of a gap are waited for this long
// A take with lines still missing after Stop waits this long for the recording's transcript,
// which has them, before its review is asked for with what was heard.
const FILL_WAIT_MS = 10 * 60 * 1000;
const TICK_MS = 2000; // readings and rule tips
const TIP_SHOWN_MS = 7000; // a tip stays about 6 s; the card fades it
const AI_EVERY_MS = 150 * 1000;
const AI_MIN_WORDS = 60;
const AI_BACKOFF_MS = 5 * 60 * 1000;
const AI_TIMEOUT_MS = 30 * 1000;
const FINAL_LINES_MS = 4000; // after Stop, the last lines VideoDB is still sending

const blank = () => ({ on: false, goal: '' });

// A goal's first sentence, short enough to be a title.
function titleFrom(goal) {
  const first = String(goal || '').split(/(?<=[.!?])\s/)[0].trim();
  return first.length > 80 ? `${first.slice(0, 77).trimEnd()}…` : first;
}

const toSeconds = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n > 1e12 ? n / 1000 : n > 1e9 ? n : null; // epoch ms or s; anything else is not a time
};

// Refusals that a second request will not change: no credit, or the plan's limit.
const refused = (error) => ['insufficient-credit', 'plan-limit'].includes(safeError(error).code);
const outOfCredit = (error) => safeError(error).code === 'insufficient-credit';

function createPractice(ctx, {
  service,
  recorder,
  clock = () => Date.now(),
  timers = globalThis,
  willTranscribe = () => true, // whether a finished recording gets its transcript by itself
}) {
  let take = null; // the practice take recording now, and what is known about it
  let savedGoal = ''; // the goal from preferences, used when none was written this session
  const waiting = new Map(); // recordId -> a finished take waiting for its recording's transcript
  let closingTranscripts = 0;
  let finishing = 0; // takes gathering their last lines before review or handoff
  let reviewing = 0; // paid reviews being asked for now

  const coachState = (patch) => {
    if (!take) return;
    ctx.set({ coach: { ...ctx.get().coach, ...patch } });
  };
  const elapsed = () => (take ? Math.max(0, (clock() - take.startedAt) / 1000) : 0);

  const sleep = (ms) => new Promise((resolve) => timers.setTimeout(resolve, ms));
  const ended = (t) => t.closed || t.finishing;
  const openGap = (t) => t.gaps.find((g) => g.to === null);
  // Seconds into the take of a clock time.
  const into = (t, at) => Math.max(0, (at - t.startedAt) / 1000);

  function close(t) {
    timers.clearInterval(t.tick);
    timers.clearTimeout(t.tipTimer);
    t.closed = true;
    t.watch?.stop();
    for (const socket of [t.socket, t.transcript]) service.closeSocket?.(socket);
  }

  // The live transcript misses lines from this time on, until its next line.
  function missFrom(t, from) {
    if (openGap(t)) return;
    t.gaps.push({ from, to: null, stored: false });
  }

  // One final transcript line from VideoDB's message, as seconds into the take.
  function onMessage(t, msg) {
    if (!msg || typeof msg !== 'object') return;
    const channel = msg.channel || msg.type || msg.event_type;
    const data = msg.data && typeof msg.data === 'object' ? msg.data : {};
    if (channel !== 'transcript' && typeof data.text !== 'string') return;
    if ((data.is_final ?? msg.is_final) !== true) return;
    const text = String(data.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    const now = elapsed();
    const begins = toSeconds(data.start);
    const ends = toSeconds(data.end);
    const base = t.startedAt / 1000;
    const end = ends !== null ? Math.min(now, Math.max(0, ends - base)) : now;
    const start = begins !== null ? Math.min(end, Math.max(0, begins - base)) : Math.max(0, end - text.split(' ').length / 2.5);
    t.lastSign = clock();
    t.reconnects = 0; // lines come: the next drop starts from the shortest wait
    const gap = openGap(t);
    // The first line after a gap ends it. A late line from before the gap does not.
    if (gap && end > gap.from) {
      gap.to = Math.max(gap.from, start);
      console.log(`[practice] the live transcript is back after ${Math.round(gap.to - gap.from)} s`);
      fillStored(t, gap);
    }
    t.segments.push({ text, start, end, final: true });
    t.lastLineAt = clock();
  }

  // Reads a live connection until it ends. One that ends while the take records was dropped.
  async function listen(t, socket) {
    t.watch?.stop();
    t.watch =
      service.watchSocket?.(socket, {
        timers,
        clock,
        onDead: (lastSeen) => dropped(t, socket, lastSeen),
      }) || null;
    try {
      for await (const msg of socket.receive()) {
        if (t.closed || t.transcript !== socket) break;
        t.lastSign = clock();
        try {
          onMessage(t, msg);
        } catch {
          // one unreadable message is skipped
        }
      }
    } catch (error) {
      if (!t.closed) console.warn(`[practice] the live transcript ended: ${safeError(error).code}`);
    }
    dropped(t, socket);
  }

  // The live connection is gone while the take records: what it misses counts from its last sign
  // of life, and the transcript is started again.
  function dropped(t, socket, lastSeen) {
    if (ended(t) || t.transcript !== socket) return;
    if (clock() - (t.liveSince ?? clock()) >= STEADY_MS) t.reconnects = 0;
    t.transcript = null;
    t.watch?.stop();
    t.watch = null;
    service.closeSocket?.(socket);
    missFrom(t, into(t, Math.min(clock(), lastSeen ?? t.lastSign ?? clock())));
    console.warn('[practice] the live transcript dropped; starting it again');
    reconnect(t);
  }

  // Starts the live transcript on the newest microphone stream. Resolves whether it runs.
  async function startLive(t, stream) {
    t.stream = stream;
    const socket = await service.transcribe(stream, t.collectionId);
    if (ended(t)) {
      service.closeSocket?.(socket);
      return false;
    }
    t.transcript = socket;
    t.lastSign = clock();
    t.liveSince = clock();
    listen(t, socket);
    return true;
  }

  // Asks for the live transcript again until it runs or the take stops.
  async function reconnect(t) {
    // A connection that drops while it is being started is started again once this run ends.
    if (t.reconnecting) {
      t.reconnectAgain = true;
      return;
    }
    t.reconnecting = true;
    t.reconnectAgain = false;
    try {
      while (!ended(t)) {
        const attempt = t.reconnects;
        t.reconnects += 1;
        await sleep(RECONNECT_MS[Math.min(attempt, RECONNECT_MS.length - 1)]);
        if (ended(t)) return;
        try {
          // A capture that restarted has a newer stream; VideoDB may also still take the old
          // transcript for running and leave a new connection out, so it is stopped first.
          const stream = (await service.liveMic({ captureSessionId: t.captureSessionId, collectionId: t.collectionId })) || t.stream;
          if (ended(t)) return;
          await Promise.race([service.stopTranscript?.(t.stream), sleep(STOP_WAIT_MS)]);
          if (ended(t)) return;
          if (!(await startLive(t, stream))) return;
          console.log('[practice] live transcript started again');
          // It had not started before: the tips start now.
          if (take === t && !t.hidden && ctx.get().coach?.status === 'unavailable') coachState({ status: 'live', message: '' });
          return;
        } catch (error) {
          if (refused(error)) {
            console.warn(`[practice] the live transcript did not start again: ${safeError(error).code}`);
            return;
          }
          if (attempt < 3 || attempt % 10 === 0)
            console.warn(`[practice] the live transcript is not back yet: ${safeError(error).code}`);
        }
      }
    } finally {
      t.reconnecting = false;
      if (t.reconnectAgain && !ended(t) && !t.transcript) reconnect(t);
    }
  }

  // Reads the lines VideoDB stored for a gap. When the sound reached it while the connection was
  // down they are there; when the internet was off they are not, and the recording has them.
  async function fillStored(t, gap) {
    if (!service.storedLines || !t.stream || gap.stored) return;
    const base = t.startedAt / 1000;
    try {
      const lines = await service.storedLines(t.stream, { from: base + gap.from, to: base + gap.to });
      if (t.closed && !t.finishing) return;
      const inside = lines.map((l) => ({ text: l.text, start: l.start - base, end: l.end - base }));
      const added = addLines(t.segments, inside, [gap]);
      gap.stored = inside.some((l) => l.end >= gap.from && l.start <= gap.to);
      if (added) console.log(`[practice] ${added} missed lines filled from VideoDB's stored lines`);
    } catch (error) {
      console.warn(`[practice] the stored lines were not read: ${safeError(error).code}`);
    }
  }

  // Polls for the microphone's live stream for ms, or until the take stops.
  async function findMic(t, ms) {
    const until = clock() + ms;
    while (!ended(t) && clock() < until) {
      try {
        const stream = await service.liveMic({ captureSessionId: t.captureSessionId, collectionId: t.collectionId });
        if (stream) return stream;
      } catch {
        // not open yet, or VideoDB was slow: asked again
      }
      await sleep(LIVE_POLL_MS);
    }
    return null;
  }

  // Waits for the microphone's live stream, then transcribes it. When none came in time the
  // streams are asked for again, with growing waits, until they are there or the take stops.
  async function goLive(t) {
    let stream = await findMic(t, LIVE_WAIT_MS);
    if (ended(t)) return;
    if (!stream) {
      console.warn('[practice] no live microphone stream; asked for again until Stop');
      // Tips hidden (they would be in the recording): they stay hidden, whatever comes.
      if (!t.hidden) coachState({ status: 'unavailable', message: 'Live tips are not available for this recording. Feedback comes afterwards.' });
      missFrom(t, 0);
      for (let attempt = 0; !stream && !ended(t); attempt += 1) {
        await sleep(LIVE_AGAIN_MS[Math.min(attempt, LIVE_AGAIN_MS.length - 1)]);
        if (!ended(t)) stream = await findMic(t, LIVE_AGAIN_LOOK_MS);
      }
      if (!stream || ended(t)) return;
      console.log('[practice] the live microphone stream came late');
    }
    try {
      if (!(await startLive(t, stream))) return;
      console.log('[practice] live transcript started');
      if (!t.hidden && take === t) coachState({ status: 'live', message: '' });
    } catch (error) {
      const safe = safeError(error);
      console.warn(`[practice] the live transcript did not start: ${safe.code}`);
      if (ended(t)) return;
      if (!t.hidden) coachState({
        status: 'unavailable',
        message: outOfCredit(error)
          ? 'Live tips need VideoDB credit. Feedback comes afterwards.'
          : 'Live tips are not available for this recording. Feedback comes afterwards.',
      });
      // Not a refusal of the account: asked for again until Stop.
      if (refused(error)) return;
      missFrom(t, 0);
      reconnect(t);
    }
  }

  const feedbackOf = (done, review) =>
    coach.feedbackFrom({ goal: done.goal, segments: done.segments, durationSeconds: done.seconds, tips: done.tips, review });

  const inLibrary = (id, scope) =>
    ctx.scope() === scope && ctx.get().recordings.some((record) => record.id === id);

  // The paid review of a finished take, then its feedback. A discarded take gets the rules'
  // feedback only: the review is not asked for one the person threw away. However the review
  // ends, the take's feedback ends too, as the review's, the rules' or failed: feedback left
  // 'pending' would show as still coming and hold back silent updates until a restart.
  async function reviewed(recordId, done) {
    const heard = done.segments.reduce((n, s) => n + coach.wordCount(s.text), 0);
    const here = () => inLibrary(recordId, done.scope);
    let review = null;
    reviewing += 1;
    try {
      const wanted = () => here() && !discarded(ctx.find(recordId));
      if (heard >= 20 && wanted()) {
        try {
          const { model, format } = coach.REVIEW_MODEL;
          const prompt = coach.reviewPrompt({ goal: done.goal, segments: done.segments, length: done.seconds, gaps: done.gaps });
          // A free plan may not use the larger model: the basic one then (ai-text.js).
          const written = await writeText(
            (name) => service.generateText(prompt, { model: name, json: format === 'json', timeoutMs: 120000 }),
            { model, what: 'practice review', wait: sleep, goOn: wanted },
          );
          // Null: signed out, another account, or thrown away meanwhile. The rules' feedback.
          if (written) review = coach.parseReview(written.output);
        } catch (error) {
          console.warn(`[practice] the review did not finish: ${safeError(error).code}`);
        }
      }
    } finally {
      let feedback = { status: 'failed', goal: done.goal };
      try {
        if (heard) feedback = feedbackOf(done, review);
      } catch (error) {
        console.warn(`[practice] the feedback was not made: ${safeError(error).code}`);
      }
      // Another account's take is left to that account's library, which never keeps 'pending'
      // (cache.js, and settled() as an account comes back).
      try {
        if (here()) ctx.update(recordId, { feedback });
      } finally {
        reviewing -= 1; // also when the write throws: a count left up would hold back updates
      }
    }
  }

  // A take that waited for its recording's transcript gets its review now, with what it has.
  async function finishWaiting(id, w = waiting.get(id)) {
    if (!w) return;
    waiting.delete(id);
    timers.clearTimeout(w.timer);
    // Signed out, or in as someone else: this take's words are not sent to that account.
    if (!inLibrary(id, w.scope)) return;
    await reviewed(id, w);
  }

  // The recording's transcript is there (or will not come): the lines a take's live transcript
  // missed are filled in from it, then the review is asked for with the whole take.
  async function transcriptReady(id) {
    const w = waiting.get(id);
    if (!w) return;
    const record = ctx.find(id);
    if (!record?.transcript || !record.videoId) {
      // None coming (no speech, or refused): the review goes with what was heard. Still being
      // made: the time limit ends the wait.
      if (record && record.transcriptStatus && record.transcriptStatus !== 'processing') await finishWaiting(id, w);
      return;
    }
    waiting.delete(id);
    timers.clearTimeout(w.timer);
    // Out of the wait, not yet in the review: reading the transcript (up to the service's
    // timeout) counts as the review, so owed() holds a silent update back meanwhile.
    reviewing += 1;
    try {
      try {
        const found = await service.transcript(record.videoId, record.collectionId);
        const added = addLines(w.segments, linesFromWords(w.segments, found?.words, w.holes, { paused: w.paused }), w.holes);
        console.log(`[practice] ${added} missed lines filled from the recording's transcript`);
      } catch (error) {
        console.warn(`[practice] the recording's transcript was not read: ${safeError(error).code}`);
      }
      await finishWaiting(id, w);
    } finally {
      reviewing -= 1;
    }
  }

  function show(t, tip) {
    const shown = { id: tip.id, kind: tip.kind, text: tip.text, reason: tip.reason, at: Math.round(tip.at ?? elapsed()) };
    t.tips.push(shown);
    console.log(`[practice] tip: ${shown.kind}`);
    coachState({ tip: shown, tips: [...t.tips], fresh: true });
    timers.clearTimeout(t.tipTimer);
    t.tipTimer = timers.setTimeout(() => {
      if (take === t && ctx.get().coach?.tip?.id === shown.id) coachState({ tip: null });
    }, TIP_SHOWN_MS);
  }

  // Lines missing from the last stretch the live tip reads: a tip from it would be about lines
  // that did not come.
  const missing = (t, from) => t.gaps.some((g) => !g.stored && (g.to === null || g.to >= from));

  async function aiTip(t, now) {
    if (t.ai.busy || t.ai.off || clock() < t.ai.next) return;
    if (missing(t, now - 300)) return;
    const recent = t.segments.filter((s) => s.end >= now - 300);
    if (recent.reduce((n, s) => n + coach.wordCount(s.text), 0) < AI_MIN_WORDS) return;
    t.ai.busy = true;
    t.ai.next = clock() + AI_EVERY_MS;
    const before = ctx.get().coach;
    try {
      const prompt = coach.liveTipPrompt({
        goal: t.goal,
        segments: t.segments,
        elapsed: now,
        shown: t.rules.shown(),
        readings: before?.readings,
        checks: before?.checks || [],
      });
      const { model, format, maxTokens, temperature } = coach.LIVE_TIP_MODEL;
      const raw = await Promise.race([
        service.generateText(prompt, { model, json: format === 'json', maxTokens, temperature }),
        new Promise((_, reject) => timers.setTimeout(() => reject(new Error('timeout')), AI_TIMEOUT_MS)),
      ]);
      if (take !== t || t.closed || missing(t, now - 300)) return;
      const { tip, checks } = coach.parseLiveTip(raw, t.rules.shown(), ctx.get().coach?.checks || []);
      if (checks.length) coachState({ checks });
      const muted = ctx.get().coach?.muted;
      if (tip && !muted && ctx.get().coach?.status === 'live') {
        const at = Math.round(elapsed());
        const shown = { id: `ai-${t.tips.length + 1}`, kind: 'goal', text: tip.text, reason: tip.reason, at };
        t.rules.note(shown);
        show(t, shown);
      }
    } catch (error) {
      if (refused(error)) t.ai.off = true;
      else t.ai.next = clock() + AI_BACKOFF_MS;
      console.warn(`[practice] no coach tip this time: ${safeError(error).code}`);
    } finally {
      t.ai.busy = false;
    }
  }

  function tick(t) {
    if (take !== t || t.closed) return;
    const now = elapsed();
    const status = ctx.get().coach?.status;
    if (ctx.get().phase === 'paused') t.paused = true; // the recording's clock and the take's part
    coachState({
      readings: { ...coach.readings(t.segments, { elapsed: now, target: t.rules.target, gaps: t.gaps }), range: t.rules.range },
    });
    // Paused: nothing is said, so no tips (a pause would read as silence).
    if (status !== 'live' || ctx.get().phase !== 'recording') return;
    const muted = !!ctx.get().coach?.muted;
    // While lines are missing only the clock is known: the length tips still come, nothing else.
    const gap = !!openGap(t);
    const tip = t.rules.evaluate(t.segments, { elapsed: now, muted, lengthOnly: gap });
    if (tip) show(t, tip);
    else if (!muted && !gap) aiTip(t, now);
  }

  return {
    // Whether the next recording is a practice take, and the title it gets.
    active: () => !!ctx.get().practice?.on,
    title: () => titleFrom(ctx.get().practice?.goal),
    // A live session for the take. Throws when VideoDB refuses it: nothing has started yet.
    async prepare({ title, current }) {
      const endUserId = recorder.ownerName?.();
      return service.practiceSession({ endUserId, title, current });
    },
    // Capture has started: tips follow when the live transcript does.
    begin({ recordId, live, hidden }) {
      if (take) close(take);
      const goal = String(ctx.get().practice?.goal || '').trim();
      const t = {
        recordId,
        scope: ctx.scope(),
        goal,
        captureSessionId: live.captureSessionId,
        collectionId: live.collectionId,
        socket: live.socket,
        startedAt: clock(),
        segments: [],
        tips: [],
        rules: coach.createRuleCoach({ goal }),
        ai: { busy: false, off: false, next: clock() + 60 * 1000 },
        gaps: [], // [{ from, to, stored }]: seconds the live transcript missed (to: null while it does)
        hidden: !!hidden, // tips would be in the recording: the coach stays 'hidden' for the take
        reconnects: 0, // restarts since the live transcript last sent a line or stayed up (RECONNECT_MS)
        closed: false,
      };
      take = t;
      ctx.update(recordId, { practice: { goal }, captureSessionId: live.captureSessionId });
      ctx.set({
        coach: {
          status: hidden ? 'hidden' : 'connecting',
          message: hidden
            ? 'Tips would show in the recording on this display. Feedback comes afterwards.'
            : 'Starting live tips…',
          goal,
          muted: false,
          tip: null,
          tips: [],
          fresh: false,
          readings: { ...coach.readings([], { elapsed: 0, target: t.rules.target }), range: t.rules.range },
          checks: [],
        },
      });
      t.tick = timers.setInterval(() => tick(t), TICK_MS);
      goLive(t);
    },
    // Start failed after the session was made: close what was opened.
    abandon(live) {
      service.closeSocket?.(live?.socket);
      if (take) close(take);
      take = null;
      ctx.set({ coach: null });
    },
    // Stop: the last lines, then feedback on the recording.
    async finish({ durationSeconds } = {}) {
      const t = take;
      // Finished once: a lost recording finishes it, and Stop afterwards must not again.
      if (!t || t.finishing) return;
      t.finishing = true;
      finishing += 1;
      try {
        timers.clearInterval(t.tick);
        const seconds = Number.isFinite(durationSeconds) ? durationSeconds : elapsed();
        // Feedback has a deadline. Restart must still wait for each SDK shutdown
        // even when its review has finished or a newer take has started.
        const shutdown = Promise.resolve(service.stopTranscript?.(t.stream));
        closingTranscripts += 1;
        await Promise.race([
          shutdown.finally(() => { closingTranscripts -= 1; }),
          sleep(STOP_WAIT_MS),
        ]);
        await sleep(t.transcript ? FINAL_LINES_MS : 0);
        const gap = openGap(t);
        if (gap) gap.to = Math.max(gap.from, Math.min(seconds, elapsed()));
        // What VideoDB stored for the gaps, for a few seconds at most.
        const stored = inLibrary(t.recordId, t.scope)
          ? t.gaps.filter((g) => !g.stored).map((g) => fillStored(t, g))
          : [];
        if (stored.length) await Promise.race([Promise.all(stored), sleep(STORED_WAIT_MS)]);
        close(t);
        // A newer take may have begun in these seconds (one can start while this one saves):
        // the coach is that take's now, and stays.
        if (take === t) {
          take = null;
          ctx.set({ coach: null });
        }
        if (!inLibrary(t.recordId, t.scope)) return;
        const holes = t.gaps.filter((g) => !g.stored && g.to > g.from);
        const done = { scope: t.scope, goal: t.goal, segments: t.segments, seconds, tips: t.tips, gaps: t.gaps };
        // Lines still missing: the recording's transcript has them. Until it comes the feedback is
        // the rules' on what was heard, and the paid review waits for the whole take.
        if (holes.length && willTranscribe() && !discarded(ctx.find(t.recordId))) {
          const heard = t.segments.reduce((n, s) => n + coach.wordCount(s.text), 0);
          ctx.update(t.recordId, {
            feedback: heard ? feedbackOf(done, null) : { status: 'pending', goal: t.goal },
          });
          const timer = timers.setTimeout(() => finishWaiting(t.recordId), FILL_WAIT_MS);
          waiting.set(t.recordId, { ...done, holes, paused: !!t.paused, timer });
          // Already there (a short take, processed fast): filled at once.
          if (ctx.find(t.recordId)?.transcript) await transcriptReady(t.recordId);
          return;
        }
        ctx.update(t.recordId, { feedback: { status: 'pending', goal: t.goal } });
        await reviewed(t.recordId, done);
      } finally {
        finishing -= 1;
      }
    },
    transcriptReady,
    // Delivery can finish before the last live lines arrive. Hold the update from Stop
    // through any transcript wait and the review, even while rules feedback reads 'ready'.
    owed: () => closingTranscripts > 0 || finishing > 0 || waiting.size > 0 || reviewing > 0,
    commands: {
      setPractice({ on }) {
        if (!canStart(ctx.get())) return; // whenever a recording may start
        const current = ctx.get().practice || blank();
        ctx.set({ practice: { ...current, on, goal: current.goal || savedGoal } });
      },
      setPracticeGoal({ text }) {
        if (!canStart(ctx.get())) return; // whenever a recording may start
        ctx.set({ practice: { ...(ctx.get().practice || blank()), goal: text } });
      },
      muteCoach({ value }) {
        if (!take) return;
        coachState({ muted: value, ...(value ? { tip: null } : {}) });
      },
      showLastTip() {
        const t = take;
        const last = t?.tips[t.tips.length - 1];
        if (!last) return;
        coachState({ tip: { ...last }, fresh: false });
        timers.clearTimeout(t.tipTimer);
        t.tipTimer = timers.setTimeout(() => {
          if (take === t) coachState({ tip: null });
        }, TIP_SHOWN_MS);
      },
      // The panel showed what was new: the dot on the Coach button goes.
      seenCoach() {
        if (take && ctx.get().coach?.fresh) coachState({ fresh: false });
      },
    },
    configure({ practiceGoal }) {
      if (typeof practiceGoal !== 'string') return;
      savedGoal = practiceGoal;
      const current = ctx.get().practice || blank();
      if (!current.goal) ctx.set({ practice: { ...current, goal: savedGoal } });
    },
    // The goal a finished take had, for Record another take.
    goalOf(id) {
      return ctx.find(id)?.practice?.goal ?? null;
    },
    dispose() {
      if (take) close(take);
      take = null;
      for (const w of waiting.values()) timers.clearTimeout(w.timer);
      waiting.clear();
    },
  };
}

module.exports = { createPractice, titleFrom };
