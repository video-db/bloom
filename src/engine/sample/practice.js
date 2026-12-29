// Practice mode in the sample engine: the goal before a recording, a coach that pretends to
// listen while it runs, and feedback on the take afterwards. Nothing is heard; readings follow
// the clock, a tip comes from a fixed list every 20 s, and the feedback is made up from the
// take's length and the goal's words. The real coach is engine/videodb/practice-coach.js.
//
// The module keeps its own state and is told what the session does, so the sample engine and
// a walkthrough's stand-in can both drive it:
//   began()                    a practice session started recording
//   tick(elapsed)              a second of recording passed
//   finish(duration, ready)    the session stopped: returns the fields a practice recording
//                              carries, and later calls ready(feedback)
const TIP_EVERY = 20; // seconds of recording between tips
const TIP_SHOWN = 7000; // how long a tip stays, as the real engine keeps it
const FEEDBACK_AFTER = 3500;
const GOAL_MAX = 500;

// When filler words are "heard", repeating every minute.
const FILLERS = [
  [12, 'um'],
  [25, 'like'],
  [31, 'um'],
  [47, 'um'],
  [58, 'like'],
];

const clock = (seconds) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// "60-second", "1 minute", "90 s", "2 min" → seconds.
function targetSeconds(goal) {
  const m = /(\d+(?:\.\d+)?)\s*-?\s*(seconds?|secs?|s|minutes?|mins?|m)\b/i.exec(
    goal,
  );
  if (!m) return null;
  const n = Number(m[1]);
  return Math.round(/^m/i.test(m[2]) ? n * 60 : n);
}
const paceRange = (goal) => (/intro/i.test(goal) ? [140, 160] : [130, 170]);
const quoted = (goal) =>
  /end(?:s|ing)? with\s*[“"']([^”"']{1,40})[”"']/i.exec(goal)?.[1] || null;

// The checks a goal asks for, read from its words.
function checksFor(goal) {
  const list = [];
  if (/hook/i.test(goal))
    list.push({ key: 'hook', label: 'Hook in the first 10 seconds' });
  if (/filler/i.test(goal)) list.push({ key: 'fillers', label: 'No filler words' });
  if (quoted(goal))
    list.push({ key: 'ending', label: `End with “${quoted(goal)}”` });
  const target = targetSeconds(goal);
  if (target) list.push({ key: 'length', label: `Under ${clock(target)}` });
  if (!list.length)
    list.push(
      { key: 'opening', label: 'Say what this is about first' },
      { key: 'pace', label: 'Keep a steady pace' },
      { key: 'ending', label: 'End with a clear next step' },
    );
  return list.map((c) => ({ ...c, status: 'pending', at: null }));
}

const fillersUntil = (seconds) => {
  const counts = {};
  let total = 0;
  for (let minute = 0; minute * 60 < seconds; minute++)
    for (const [at, word] of FILLERS)
      if (minute * 60 + at <= seconds) {
        counts[word] = (counts[word] || 0) + 1;
        total += 1;
      }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return { total, top };
};
const firstFiller = () => FILLERS[0][0];
// Faster in the middle, as people are when the demo starts.
const paceAt = (t) =>
  t < 5 ? null : Math.round(150 + 32 * Math.sin((Math.min(t, 80) / 80) * Math.PI));

const TIPS = [
  {
    kind: 'pace',
    text: 'Slow down a little',
    reason: (r, range) =>
      `${r.pace} words a minute. ${range[0]} to ${range[1]} lands better.`,
  },
  {
    kind: 'fillers',
    text: 'Fewer “um”s',
    reason: (r) =>
      `${r.fillers.top[0]?.[1] || r.fillers.total} “${r.fillers.top[0]?.[0] || 'um'}” so far. A short pause works better.`,
  },
  {
    kind: 'pause',
    text: 'Pause after each point',
    reason: (r) =>
      `Your longest pause is ${r.longestPause} s. Give each point a beat.`,
  },
  {
    kind: 'length',
    text: 'Start wrapping up',
    reason: (r) =>
      r.target
        ? `${clock(r.elapsed)} of ${clock(r.target)}. Head for your ending.`
        : `${clock(r.elapsed)} so far. Head for your ending.`,
  },
];

function createPractice({ publish, start, find, hidden = () => false, goals, signedIn: libraryOpen = true }) {
  let practiceRevision = 0;
  let practice = { on: false, goal: libraryOpen ? goals?.open('sample') || '' : '' };
  let coach = null;
  let serial = 0;
  let failNext = false;
  let forced = null; // preview-only: 'hidden' | 'unavailable'
  const timers = new Set(); // the live coach's, cleared at Stop
  const background = new Set(); // feedback being made outlives the session
  const later = (ms, fn, set = timers) => {
    const t = setTimeout(() => {
      set.delete(t);
      fn();
    }, ms);
    set.add(t);
    return t;
  };
  let tipTimer = null;

  const change = (patch) => {
    coach = { ...coach, ...patch };
    publish();
  };

  function readings(elapsed) {
    const target = targetSeconds(coach.goal);
    return {
      pace: paceAt(elapsed),
      fillers: fillersUntil(elapsed),
      longestPause:
        elapsed < 5 ? null : Math.round((0.6 + (Math.min(elapsed, 60) / 60) * 1.2) * 10) / 10,
      elapsed,
      target,
      range: paceRange(coach.goal),
    };
  }

  function checksAt(elapsed) {
    return coach.checks.map((c) => {
      if (c.status !== 'pending') return c;
      if (c.key === 'hook' && elapsed >= 8) return { ...c, status: 'met', at: 8 };
      if (c.key === 'opening' && elapsed >= 9) return { ...c, status: 'met', at: 9 };
      if (c.key === 'fillers' && elapsed >= firstFiller())
        return { ...c, status: 'missed', at: firstFiller() };
      if (c.key === 'length' && targetSeconds(coach.goal) < elapsed)
        return { ...c, status: 'missed', at: targetSeconds(coach.goal) };
      return c;
    });
  }

  function show(tip) {
    clearTimeout(tipTimer);
    timers.delete(tipTimer);
    tipTimer = later(TIP_SHOWN, () => coach && change({ tip: null }));
    return tip;
  }

  const between = () => libraryOpen && !coach;
  const commands = {
    setPractice({ on }) {
      if (!between()) return;
      practice = { ...practice, on };
      publish();
    },
    setPracticeGoal({ text }) {
      if (!between()) return;
      practice = { ...practice, goal: text.slice(0, GOAL_MAX) };
      goals?.save(practice.goal);
      publish();
    },
    muteCoach({ value }) {
      if (!coach || coach.status !== 'live') return;
      change({ muted: value, ...(value ? { tip: null } : {}) });
    },
    showLastTip() {
      if (!coach?.tips.length || coach.status !== 'live') return;
      change({ tip: show(coach.tips.at(-1)), fresh: false, muted: false });
    },
    // The panel has shown the live coach: the dot on the Coach button goes.
    seenCoach() {
      if (coach?.fresh) change({ fresh: false });
    },
    recordAnotherTake({ id }) {
      const record = find(id);
      if (!record?.practice || !between()) return;
      practice = { on: true, goal: record.practice.goal };
      publish();
      start();
    },
  };

  return {
    commands,
    view: () => ({ practice, coach, practiceRevision }),
    reset(open) {
      libraryOpen = open;
      practice = { on: false, goal: goals?.open(libraryOpen ? 'sample' : null) || '' };
      coach = null;
      timers.forEach(clearTimeout);
      timers.clear();
      return { practice, coach, practiceRevision: ++practiceRevision };
    },
    // The title a practice recording gets when it has none: the goal's first sentence.
    title: () =>
      practice.on && practice.goal.trim()
        ? practice.goal.trim().split(/(?<=[.!?])\s/)[0].replace(/[.!?]$/, '').slice(0, 80)
        : '',
    began() {
      if (!practice.on) return;
      const goal = practice.goal.trim();
      const status = forced || (hidden() ? 'hidden' : 'connecting');
      coach = {
        status,
        message:
          status === 'hidden'
            ? 'Tips would be in the video, so they’re off. Feedback comes after you stop.'
            : status === 'unavailable'
              ? 'Live tips aren’t available right now. Feedback comes after you stop.'
              : 'Getting the coach ready…',
        goal,
        muted: false,
        tip: null,
        tips: [],
        fresh: false,
        readings: {
          pace: null,
          fillers: { total: 0, top: [] },
          longestPause: null,
          elapsed: 0,
          target: targetSeconds(goal),
          range: paceRange(goal),
        },
        checks: checksFor(goal),
      };
      publish();
    },
    tick(elapsed) {
      if (!coach) return;
      const patch = { readings: readings(elapsed), checks: checksAt(elapsed) };
      if (coach.status === 'connecting' && elapsed >= 2)
        Object.assign(patch, { status: 'live', message: '' });
      const live = (patch.status || coach.status) === 'live';
      if (live && elapsed > 0 && elapsed % TIP_EVERY === 0 && !coach.muted) {
        const rule = TIPS[(elapsed / TIP_EVERY - 1) % TIPS.length];
        const tip = {
          id: `tip-${++serial}`,
          kind: rule.kind,
          text: rule.text,
          reason: rule.reason(patch.readings, patch.readings.range),
          at: elapsed,
        };
        Object.assign(patch, {
          tip: show(tip),
          tips: [...coach.tips, tip],
          fresh: true,
        });
      }
      change(patch);
    },
    // Returns what the recording carries, or null when it was not a practice take.
    finish(duration, ready) {
      if (!coach) return null;
      const take = coach;
      coach = null;
      timers.forEach(clearTimeout);
      timers.clear();
      const failed = failNext;
      failNext = false;
      later(
        FEEDBACK_AFTER,
        () =>
          ready(
            failed
              ? { status: 'failed', goal: take.goal }
              : feedbackFor(take, duration),
          ),
        background,
      );
      publish();
      return { practice: { goal: take.goal }, feedback: { status: 'pending', goal: take.goal } };
    },
    // Preview-only: the coach's quieter states and feedback that could not be made.
    simulate(kind) {
      if (kind === 'feedback-failed') failNext = true;
      if (kind === 'coach-hidden') forced = 'hidden';
      if (kind === 'coach-unavailable') forced = 'unavailable';
    },
    dispose() {
      for (const set of [timers, background]) {
        set.forEach(clearTimeout);
        set.clear();
      }
    },
  };
}

// Sample feedback on a take: each check with what happened and where, pace across it, filler
// words and length against the goal.
function feedbackFor(take, duration) {
  const goal = take.goal;
  const target = targetSeconds(goal);
  const range = paceRange(goal);
  const fillers = fillersUntil(duration);
  const words = fillers.top.map(([w, n]) => `“${w}” ${n}`).join(', ');
  const ending = quoted(goal);
  const checks = checksFor(goal).map(({ key, label }) => {
    if (key === 'hook')
      return { label, status: 'met', detail: 'Hook in 10 s', quote: 'You lost the last recording you made.', at: Math.min(8, duration) };
    if (key === 'opening')
      return { label, status: 'met', detail: 'Said what this is about', quote: 'Here’s what we’re looking at today.', at: Math.min(9, duration) };
    if (key === 'fillers')
      return fillers.total
        ? { label, status: 'missed', detail: `Filler words: ${fillers.total}${words ? ` (${words})` : ''}`, quote: '', at: Math.min(firstFiller(), duration) }
        : { label, status: 'met', detail: 'No filler words', quote: '', at: null };
    if (key === 'length') {
      const over = duration - target;
      return over > 0
        ? { label, status: 'missed', detail: `Length ${clock(duration)}, ${over} s over`, quote: '', at: duration }
        : { label, status: 'met', detail: `Length ${clock(duration)}`, quote: '', at: duration };
    }
    if (key === 'pace')
      return { label, status: 'missed', detail: `Rushed in the middle: ${paceAt(Math.min(40, duration)) || 182} words a minute`, quote: '', at: Math.min(40, duration) };
    return { label, status: 'met', detail: ending ? `Ended with “${ending}”` : 'Ended with a next step', quote: '', at: Math.max(0, duration - 3) };
  });
  const series = [];
  for (let at = 5; at <= Math.max(5, duration); at += 5) series.push({ at, wpm: paceAt(at) });
  const spoken = series.filter((p) => p.wpm);
  return {
    status: 'ready',
    goal,
    met: checks.filter((c) => c.status === 'met').length,
    total: checks.length,
    checks,
    pace: {
      series,
      range,
      average: spoken.length
        ? Math.round(spoken.reduce((sum, p) => sum + p.wpm, 0) / spoken.length)
        : null,
    },
    fillers,
    length: { seconds: duration, target },
    tips: take.tips.map(({ text, reason, at }) => ({ text, reason, at })),
  };
}

module.exports = { createPractice, targetSeconds };
