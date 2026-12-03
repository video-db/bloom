// Practice mode: a recording with a goal, live tips while it records and feedback afterwards.
// The take records as a live session so VideoDB transcribes the microphone while it records
// (see live.js); the coach (practice-coach.js) turns that transcript into tips and feedback.
// Transcript words stay in memory and in the recording's feedback; the log gets kinds, never words.
const coach = require('./practice-coach');
const { safeError } = require('./errors');
const { canStart, discarded } = require('./model');

const LIVE_WAIT_MS = 3 * 60 * 1000; // VideoDB opens the live streams a little after capture starts
const LIVE_POLL_MS = 2000;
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

const outOfCredit = (error) => {
  const status = error?.response?.status ?? error?.status;
  return status === 402 || /insufficient|credit|balance/i.test(String(error?.message || ''));
};

function createPractice(ctx, { service, recorder, clock = () => Date.now(), timers = globalThis }) {
  let take = null; // the practice take recording now, and what is known about it
  let savedGoal = ''; // the goal from preferences, used when none was written this session

  const coachState = (patch) => {
    if (!take) return;
    ctx.set({ coach: { ...ctx.get().coach, ...patch } });
  };
  const elapsed = () => (take ? Math.max(0, (clock() - take.startedAt) / 1000) : 0);

  function close(t) {
    timers.clearInterval(t.tick);
    timers.clearTimeout(t.tipTimer);
    t.closed = true;
    for (const socket of [t.socket, t.transcript]) service.closeSocket?.(socket);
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
    t.segments.push({ text, start, end, final: true });
    t.lastLineAt = clock();
  }

  async function listen(t) {
    try {
      for await (const msg of t.transcript.receive()) {
        if (t.closed) break;
        try {
          onMessage(t, msg);
        } catch {
          // one unreadable message is skipped
        }
      }
    } catch (error) {
      if (!t.closed) console.warn(`[practice] the live transcript ended: ${safeError(error).code}`);
    }
  }

  // Waits for the microphone's live stream, then transcribes it.
  async function goLive(t) {
    const until = clock() + LIVE_WAIT_MS;
    let stream = null;
    while (!t.closed && !stream && clock() < until) {
      try {
        stream = await service.liveMic({ captureSessionId: t.captureSessionId, collectionId: t.collectionId });
      } catch {
        // not open yet, or VideoDB was slow: asked again
      }
      if (!stream) await new Promise((resolve) => timers.setTimeout(resolve, LIVE_POLL_MS));
    }
    if (t.closed) return;
    if (!stream) {
      console.warn('[practice] no live microphone stream; feedback comes from the recording');
      coachState({ status: 'unavailable', message: 'Live tips are not available for this recording. Feedback comes afterwards.' });
      return;
    }
    try {
      t.stream = stream;
      t.transcript = await service.transcribe(stream, t.collectionId);
      if (t.closed) return service.closeSocket(t.transcript);
      listen(t);
      console.log('[practice] live transcript started');
      if (ctx.get().coach?.status !== 'hidden') coachState({ status: 'live', message: '' });
    } catch (error) {
      const safe = safeError(error);
      console.warn(`[practice] the live transcript did not start: ${safe.code}`);
      coachState({
        status: 'unavailable',
        message: outOfCredit(error)
          ? 'Live tips need VideoDB credit. Feedback comes afterwards.'
          : 'Live tips are not available for this recording. Feedback comes afterwards.',
      });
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

  async function aiTip(t, now) {
    if (t.ai.busy || t.ai.off || clock() < t.ai.next) return;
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
      if (take !== t || t.closed) return;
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
      if (outOfCredit(error)) t.ai.off = true;
      else t.ai.next = clock() + AI_BACKOFF_MS;
      console.warn(`[practice] no coach tip this time: ${outOfCredit(error) ? 'credit' : safeError(error).code}`);
    } finally {
      t.ai.busy = false;
    }
  }

  function tick(t) {
    if (take !== t || t.closed) return;
    const now = elapsed();
    const status = ctx.get().coach?.status;
    coachState({
      readings: { ...coach.readings(t.segments, { elapsed: now, target: t.rules.target }), range: t.rules.range },
    });
    // Paused: nothing is said, so no tips (a pause would read as silence).
    if (status !== 'live' || ctx.get().phase !== 'recording') return;
    const muted = !!ctx.get().coach?.muted;
    const tip = t.rules.evaluate(t.segments, { elapsed: now, muted });
    if (tip) show(t, tip);
    else if (!muted) aiTip(t, now);
  }

  return {
    // Whether the next recording is a practice take, and the title it gets.
    active: () => !!ctx.get().practice?.on,
    title: () => titleFrom(ctx.get().practice?.goal),
    // A live session for the take. Throws when VideoDB refuses it: nothing has started yet.
    async prepare({ title }) {
      const endUserId = recorder.ownerName?.();
      const live = await service.practiceSession({ endUserId, title });
      return live;
    },
    // Capture has started: tips follow when the live transcript does.
    begin({ recordId, live, hidden }) {
      if (take) close(take);
      const goal = String(ctx.get().practice?.goal || '').trim();
      const t = {
        recordId,
        goal,
        captureSessionId: live.captureSessionId,
        collectionId: live.collectionId,
        socket: live.socket,
        startedAt: clock(),
        segments: [],
        tips: [],
        rules: coach.createRuleCoach({ goal }),
        ai: { busy: false, off: false, next: clock() + 60 * 1000 },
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
      timers.clearInterval(t.tick);
      const seconds = Number.isFinite(durationSeconds) ? durationSeconds : elapsed();
      await service.stopTranscript?.(t.stream);
      await new Promise((resolve) => timers.setTimeout(resolve, t.transcript ? FINAL_LINES_MS : 0));
      close(t);
      // A newer take may have begun in these seconds (one can start while this one saves):
      // the coach is that take's now, and stays.
      if (take === t) {
        take = null;
        ctx.set({ coach: null });
      }
      ctx.update(t.recordId, { feedback: { status: 'pending', goal: t.goal } });
      const heard = t.segments.reduce((n, s) => n + coach.wordCount(s.text), 0);
      let review = null;
      // A discarded take gets the rules' feedback only: the paid review is not asked for one
      // the person threw away.
      if (heard >= 20 && !discarded(ctx.find(t.recordId))) {
        try {
          const { model, format, maxTokens } = coach.REVIEW_MODEL;
          const prompt = coach.reviewPrompt({ goal: t.goal, segments: t.segments, length: seconds });
          const ask = (name) =>
            service.generateText(prompt, { model: name, json: format === 'json', maxTokens, timeoutMs: 120000 });
          // The larger model is not offered on every account (seen 1 Dec): the standard one then.
          const raw = await ask(model).catch((error) => {
            if (outOfCredit(error) || model === 'basic') throw error;
            console.warn(`[practice] the review asked the standard model: ${safeError(error).code}`);
            return ask('basic');
          });
          review = coach.parseReview(raw);
        } catch (error) {
          console.warn(`[practice] the review did not finish: ${outOfCredit(error) ? 'credit' : safeError(error).code}`);
        }
      }
      const feedback = heard
        ? coach.feedbackFrom({ goal: t.goal, segments: t.segments, durationSeconds: seconds, tips: t.tips, review })
        : { status: 'failed', goal: t.goal };
      ctx.update(t.recordId, { feedback });
    },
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
    },
  };
}

module.exports = { createPractice, titleFrom };
