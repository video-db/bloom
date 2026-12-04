// Walkthrough-only: gives the fixture's engine the sample engine's Practice mode, so the
// practice screens can be driven before the real engine has it. Loaded with `-r` ahead of
// src/main/index.js (see practice-ui.cjs); it changes the fixture, never the app.
const fixtureModule = require('./fixture');
const { createPractice } = require('../../engine/sample/practice');

const PRACTICE_COMMANDS = [
  'setPractice',
  'setPracticeGoal',
  'muteCoach',
  'showLastTip',
  'seenCoach',
  'recordAnotherTake',
];
const running = (phase) => ['recording', 'paused'].includes(phase);

// tipsHidden: main's rule for when the tip card would be in the recording (Linux only).
function withPractice(engine, tipsHidden = () => false) {
  const listeners = new Set();
  const takes = new Map(); // sessionId -> { practice, feedback }
  let base = engine.getState();
  const decorate = (list) =>
    list.map((r) => (takes.has(r.sessionId) ? { ...r, ...takes.get(r.sessionId) } : r));
  const merged = () => ({
    ...base,
    ...practice.view(),
    recordings: decorate(base.recordings),
  });
  const emit = () => {
    const state = merged();
    for (const listener of listeners) listener(state);
  };
  const command = engine.command.bind(engine);
  const practice = createPractice({
    publish: emit,
    start: () => command('start'),
    find: (id) => decorate(base.recordings).find((r) => r.id === id),
    // The app's own rule: the card would be in the video (main/window-system.js).
    hidden: () => !!tipsHidden(base),
  });
  let session = null;
  engine.onState((next) => {
    const before = base;
    base = next;
    if (next.phase === 'recording' && next.sessionId && next.sessionId !== session) {
      session = next.sessionId;
      practice.began();
    } else if (running(next.phase))
      // The fixture's clock can jump; the coach hears every second of it.
      for (let t = before.elapsed + 1; t <= next.elapsed; t++) practice.tick(t);
    if (running(before.phase) && !running(next.phase) && session) {
      const key = session;
      const take = practice.finish(before.elapsed, (feedback) => {
        takes.set(key, { ...takes.get(key), feedback });
        emit();
      });
      if (take) takes.set(key, take);
    }
    emit();
  });
  engine.getState = merged;
  engine.onState = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  engine.command = (name, args = {}) => {
    if (!PRACTICE_COMMANDS.includes(name)) return command(name, args);
    practice.commands[name](args);
    return true;
  };
  engine.practice = practice; // for the walkthrough's simulate calls
  return engine;
}

const create = fixtureModule.createFixture;
fixtureModule.createFixture = (options) => {
  const fixture = create(options);
  fixture.engine = withPractice(fixture.engine, options?.tipsHidden);
  return fixture;
};
