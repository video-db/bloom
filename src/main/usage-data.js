// Usage data as the rest of main sees it: one object that is safe to call from anywhere and does
// nothing in a build that cannot send (analytics-config.js) or once Share usage data is off.
// It joins the sender (analytics.js), the events worked out from commands and state
// (analytics-events.js) and the account: events carry a salted key of the VideoDB user, never
// the user ID, with whether the account is one of VideoDB's team (a list of keys made at build
// time) and, once VideoDB has said, its plan.
const crypto = require('node:crypto');
const { createAnalytics, analyticsPost } = require('./analytics');
const { resolveConfig, accountKey } = require('./analytics-config');
const { createUsageEvents, processGone, childArea } = require('./analytics-events');

const LAUNCH_MS = 60_000; // how long after launch a saved sign-in has to be confirmed

// prefs: preferences (shareUsage, usageGeneration). getEngine(): the engine once built.
// closing(): Record.md is on its way out (lifecycle.js). config: resolveConfig's answer.
function createUsageData({
  prefs,
  dataDir,
  version,
  config,
  post,
  osVersion = null,
  platform = process.platform,
  arch = process.arch,
  getEngine = () => null,
  closing = () => false,
  log = () => {},
  uuid = () => crypto.randomUUID(),
  now,
  timers,
}) {
  const clock = now || Date.now;
  const launchedAt = clock();
  // Off holds in memory even when the preference could not be saved.
  let optedOut = false;
  const sharing = () => !optedOut && prefs.all().shareUsage !== false;
  // A build that can send and a person who shares, with no consent ID yet (a first launch, or
  // the first version with usage data): it gets one, so its events have a generation.
  if (config.on && sharing() && !prefs.all().usageGeneration) prefs.set('usageGeneration', uuid());
  const analytics = createAnalytics({
    config,
    dataDir,
    consent: sharing,
    generation: () => prefs.all().usageGeneration,
    version,
    osVersion,
    platform,
    arch,
    log,
    post,
    ...(now ? { now } : {}),
    ...(timers ? { timers } : {}),
  });
  // A copy that was turned off before (or whose data folder was copied) keeps nothing.
  if (!sharing()) analytics.setConsent(false);
  let account = null;
  let keyed = { user: null, key: null }; // the last user keyed, so a state change costs no hash
  // Events of the first moments after launch that need an account (an update that went in or
  // failed, the last run's end): sent once the saved sign-in is confirmed, dropped if it is not
  // within LAUNCH_MS. Signed out, only app_installed and app_opened go.
  const afterSignIn = [];
  const trackAccount = (name, props) => {
    if (account || clock() - launchedAt > LAUNCH_MS) return analytics.track(name, props);
    if (afterSignIn.length < 20) afterSignIn.push([name, props]);
    return false;
  };
  const say = (fn) => {
    try {
      return fn();
    } catch (error) {
      log('warn', 'usage data failed', { error: String(error?.code || 'error') });
      return undefined;
    }
  };
  const identify = () =>
    analytics.identify(account, {
      team: !!account && config.team?.has(account),
      plan: account && analytics.remember().free_account === account ? 'free' : undefined,
    });
  const events = createUsageEvents({
    track: analytics.track,
    remember: analytics.remember,
    closing,
    onPlan: (plan) => {
      if (plan !== 'free' || !account) return;
      analytics.remember({ free_account: account });
      identify();
    },
  });

  // Signed in or out, from the engine, before the events of the same change are worked out.
  function observe(state) {
    say(() => {
      const signedIn = state?.account?.status === 'signed-in';
      const user = signedIn ? getEngine()?.userId?.() || null : null;
      if (user !== keyed.user) keyed = { user, key: accountKey(user, config.salt) };
      const key = keyed.key;
      if (key !== account) {
        account = key;
        identify();
        if (account && clock() - launchedAt <= LAUNCH_MS)
          for (const [name, props] of afterSignIn.splice(0)) analytics.track(name, props);
      }
      events.observe(state);
    });
  }

  return {
    available: () => analytics.available(),
    why: () => analytics.why(),
    observe,
    // A command on its way to the engine; origin is the window it came from, or null.
    command: (name, args, origin = null) => say(() => events.command(name, args, origin)),
    sleptLong: () => say(() => events.sleptLong()),
    share: (method) => say(() => analytics.track('share', { method })),
    askAI: (app) => say(() => analytics.track('ask_ai', { app })),
    update: (result) => say(() => trackAccount('update', { result })),
    rendererGone: (reason) => say(() => {
      const e = processGone('renderer', reason);
      if (e) trackAccount('error', e);
    }),
    childGone: (type, reason) => say(() => {
      const e = processGone(childArea(type), reason);
      if (e) trackAccount('error', e);
    }),
    // At launch: the first launch of all, an update that went in, the previous run that did not
    // end cleanly, then this opening. before: prefs.json as this run found it.
    launch(before = {}) {
      say(() => {
        if (!analytics.enabled()) return;
        const seen = analytics.remember();
        const usedBefore = !!(before.onboardingComplete || before.lastVersion);
        if (seen.fresh && !usedBefore) analytics.track('app_installed');
        analytics.track('app_opened');
        if (before.lastVersion && before.lastVersion !== version) trackAccount('update', { result: 'installed' });
        if (seen.running) trackAccount('error', { area: 'main', code: 'unclean_exit' });
        analytics.remember({ running: true });
      });
    },
    // Share usage data switched. Off takes effect before the preference is saved: nothing more
    // is sent, what waits and the install ID are deleted, and the next opt-in is a new install.
    // On counts only once it is saved (ipc.js calls this after the save).
    consentChanged(value) {
      say(() => {
        if (value === false) {
          optedOut = true;
          prefs.set('usageGeneration', uuid());
          analytics.setConsent(false);
        } else if (value === true) {
          optedOut = false;
          if (!prefs.all().usageGeneration) prefs.set('usageGeneration', uuid());
        }
      });
    },
    // Quitting: one last send, at most 2 s.
    flushAtQuit: () =>
      say(() => (analytics.enabled() ? Promise.resolve(analytics.shutdown()).catch(() => {}) : null)),
    // Exiting, whatever the path: what waits is written, and this run counts as ended cleanly.
    saveAtExit: () => say(() => analytics.saveNow({ running: false })),
  };
}

// The usage data of this run, from the build's settings and the packaged app.
function usageDataForApp({ app, net, prefs, automated, testBuild, log, getEngine, closing }) {
  const config = resolveConfig({ packaged: !!app.isPackaged, testBuild, automated });
  let osVersion = null;
  try {
    osVersion = process.getSystemVersion().split('.').slice(0, 2).join('.');
  } catch {
    // not known on this system
  }
  const usage = createUsageData({
    prefs,
    dataDir: app.getPath('userData'),
    version: app.getVersion?.() || '',
    config,
    post: typeof net?.fetch === 'function' ? analyticsPost(net.fetch.bind(net)) : null,
    osVersion,
    getEngine,
    closing,
    log,
  });
  log('info', 'usage data', { on: usage.available() && prefs.all().shareUsage !== false, why: usage.why() });
  return usage;
}

module.exports = { createUsageData, usageDataForApp };
