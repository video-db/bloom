// What opens at launch: setup on first run, the recorder bar for a returning person who opened
// the app, nothing but the tray at login, and never a decision made while the saved key is
// still being checked.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openFirstWindow } = require('../main/first-window');

function world({ onboardingComplete, flags = [], sample = false, login = false, account }) {
  const opened = [];
  let finishCheck;
  let state = { sample, account, phase: 'idle', sources: { mic: true }, permissions: { screen: false, mic: false } };
  const listeners = [];
  const engine = {
    ready: new Promise((resolve) => {
      finishCheck = resolve;
    }),
    getState: () => state,
    onState: (fn) => {
      listeners.push(fn);
      return () => listeners.splice(listeners.indexOf(fn), 1);
    },
    command: (name, args) => opened.push(`command:${name}:${args.key}`),
  };
  const windows = {
    showBar: () => opened.push('bar'),
    settleAtLogin: () => opened.push('login'),
    openOnboarding: () => opened.push('onboarding'),
    openMain: (view) => opened.push(`main:${view}`),
  };
  const run = openFirstWindow({
    engine,
    windows,
    prefs: { all: () => ({ onboardingComplete }) },
    flag: (name) => flags.includes(name),
    atLogin: () => login,
  });
  const setAccount = (status, extra = {}) => {
    state = { ...state, ...extra, account: { status } };
    for (const fn of [...listeners]) fn(state);
  };
  return { opened, finishCheck, run, setAccount };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('a returning person sees nothing until the saved key is checked, then the recorder bar', async () => {
  const w = world({ onboardingComplete: true });
  await settle();
  assert.deepEqual(w.opened, [], 'no window while the key is being checked');
  w.finishCheck();
  await w.run;
  assert.deepEqual(w.opened, ['bar']);
});

test('opened at login, a returning person gets only the tray', async () => {
  const w = world({ onboardingComplete: true, login: true });
  w.finishCheck();
  await w.run;
  assert.deepEqual(w.opened, ['login']);
});

test('first run opens setup straight away', async () => {
  const w = world({ onboardingComplete: false });
  await w.run;
  assert.deepEqual(w.opened, ['onboarding']);
});

test('the sample engine starts first run without permissions, and flags open the main window', async () => {
  const first = world({ onboardingComplete: false, sample: true });
  await first.run;
  assert.deepEqual(first.opened, [
    'command:setPermission:screen',
    'command:setPermission:mic',
    'onboarding',
  ]);
  const skipping = world({
    onboardingComplete: false,
    flags: ['skip-onboarding', 'open-main'],
  });
  skipping.finishCheck();
  await skipping.run;
  assert.deepEqual(skipping.opened, ['bar', 'main:home']);
});

test('the bar comes as soon as the saved key is answered, without waiting for the recorder and library', async () => {
  const w = world({ onboardingComplete: true, account: { status: 'checking' } });
  await settle();
  assert.deepEqual(w.opened, [], 'nothing while the key is checked');
  w.setAccount('signed-in', { permissions: { screen: true, mic: true } });
  await w.run;
  assert.deepEqual(w.opened, ['bar'], 'the engine is still starting');
});

test('signed in but not yet set up (permissions still unknown), it waits for the start before choosing', async () => {
  const w = world({ onboardingComplete: true, account: { status: 'checking' } });
  w.setAccount('signed-in'); // no permissions yet: setup would look incomplete
  await settle();
  assert.deepEqual(w.opened, [], 'not yet: the recorder has not reported permissions');
  w.finishCheck();
  await w.run;
  assert.deepEqual(w.opened, ['bar']);
});
