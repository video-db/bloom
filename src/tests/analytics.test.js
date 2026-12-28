// Usage data: the catalogue, the sender, the wire shape, when it is off, and the events worked
// out from the engine. No network: the proxy is a stand-in that records what it was sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const catalogue = require('../main/analytics-catalogue');
const { createAnalytics, sendable, amplitudeAccepted, MAX_QUEUE } = require('../main/analytics');
const config = require('../main/analytics-config');
const { createUsageEvents, makeKinds, processGone } = require('../main/analytics-events');
const { createUsageData } = require('../main/usage-data');
const { createPrefs } = require('../main/prefs');
const build = require('../../build/analytics-config');

// Test values made at runtime: no key-shaped literal in the repository.
const KEY = crypto.randomBytes(16).toString('hex');
const URL_ = ['https:', '', 'proxy.example.test', 'amp'].join('/');
const USER = `u-${crypto.randomBytes(6).toString('hex')}`;
const GEN = crypto.randomUUID();
const ON = { on: true, why: 'release', apiKey: KEY, serverUrl: URL_ };

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-usage-'));

// A proxy that accepts everything, as Amplitude answers through it.
function proxy({ status = 200 } = {}) {
  const sent = [];
  const post = async (url, body) => {
    const parsed = JSON.parse(body);
    sent.push({ url, ...parsed });
    return { status, text: async () => JSON.stringify({ code: 200, events_ingested: parsed.events.length }) };
  };
  return { sent, post, events: () => sent.flatMap((s) => s.events) };
}

function sender(options = {}) {
  const dataDir = options.dataDir || tmp();
  const p = options.proxy || proxy();
  let consent = true;
  const a = createAnalytics({
    config: ON,
    dataDir,
    consent: () => consent,
    generation: () => GEN,
    version: '3.1.0',
    platform: 'darwin',
    osVersion: '14.5',
    arch: 'arm64',
    post: p.post,
    ...options,
  });
  return { a, p, dataDir, setConsent: (v) => (consent = v) };
}

test('the catalogue refuses events and properties it does not list', () => {
  assert.equal(catalogue.cleanEvent('recording_title', { title: 'x' }), null);
  assert.equal(catalogue.cleanEvent('__proto__', {}), null);
  assert.deepEqual(catalogue.cleanEvent('share', { method: 'copy_link', url: 'https://x.test/a', title: 'Q3' }), { method: 'copy_link' });
  const { a, p } = sender();
  a.identify(USER);
  assert.equal(a.track('recording_renamed', { title: 'Board meeting' }), false);
  assert.equal(a.track('share', { method: 'copy_link', note: 'secret' }), true);
  return a.flush().then(() => {
    assert.deepEqual(p.events().map((e) => e.event_type), ['share']);
    assert.equal(p.events()[0].event_properties.note, undefined);
  });
});

test('every value is checked against its list: outside it becomes other, or is left out', () => {
  const clean = (name, props) => catalogue.cleanEvent(name, props);
  assert.deepEqual(clean('recording_start_failed', { reason: 'plan_limit' }), { reason: 'plan_limit' });
  assert.deepEqual(clean('recording_start_failed', { reason: 'insufficient_credit' }), { reason: 'insufficient_credit' });
  assert.deepEqual(clean('recording_start_failed', { reason: 'Your card was declined' }), { reason: 'other' });
  assert.deepEqual(clean('ask_ai', { app: 'gemini' }), {}); // no 'other' in its list: left out
  assert.deepEqual(clean('recording_started', { mic: 'yes', camera: true, mode: 'window' }), { camera: true, mode: 'window' });
  assert.deepEqual(clean('make_version', { kinds: ['zoom', 'title', 'zoom', '/etc/passwd', 42], result: 'success' }), {
    kinds: ['title', 'zoom'],
    result: 'success',
  });
  // Only the plan is a property of every event; the rest are Amplitude's own fields.
  assert.deepEqual(catalogue.cleanSupers({ version: '3.1.0', os: 'macos', arch: 'arm64', plan: 'gold', team: true }), {});
  assert.deepEqual(catalogue.cleanSupers({ plan: 'free', team: true }), { plan: 'free' });
  // Each list in the catalogue is one of a few fixed words, never free text.
  for (const [name, props] of Object.entries(catalogue.EVENTS)) {
    assert.match(name, /^[a-z_]{3,40}$/);
    for (const [key, rule] of Object.entries(props)) {
      assert.match(key, /^[a-z_]{2,20}$/, `${name}.${key}`);
      for (const value of rule.values || []) assert.match(value, /^[a-z0-9_]{1,20}$/, `${name}.${key}`);
    }
  }
});

test('no personal data gets through: emails, paths, titles, links and device names are dropped', async () => {
  const words = [
    'someone@example.com', 'Jo.Bloggs@example.org', '/Users/jo/Movies/rec.mp4', 'C:\\Users\\Jo\\Desktop',
    '~/Library/Application Support/Record.md', 'Q3 board meeting with Acme', 'Recording · 3 Dec, 10:41',
    'https://console.videodb.io/player?v=1', "Jo's MacBook Pro", 'u-1234567890', 'transcript: hello there',
  ];
  const { a, p } = sender();
  a.identify(USER, { plan: 'free' });
  const rng = (() => {
    let seed = 7;
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  })();
  const pick = () => words[Math.floor(rng() * words.length)];
  for (let round = 0; round < 40; round++)
    for (const [name, props] of Object.entries(catalogue.EVENTS)) {
      const fuzz = {};
      for (const key of [...Object.keys(props), 'title', 'email', 'path', 'url', 'device', 'version', 'os_version'])
        fuzz[key] = rng() < 0.3 ? [pick(), pick()] : pick();
      a.track(name, fuzz);
    }
  await a.flush();
  assert.equal(p.events().length, 40 * Object.keys(catalogue.EVENTS).length, 'every event went, cleaned');
  const wire = JSON.stringify(p.sent);
  for (const w of words) assert(!wire.includes(w), `sent: ${w}`);
  assert(!/@|\\\\|\/Users|https?:\/\/(?!proxy)|MacBook/.test(wire.replace(URL_, '')), 'a pattern of personal data');
  // The user ID goes only where Amplitude keeps the user.
  assert(!JSON.stringify(p.events().map((e) => e.event_properties)).includes('u-'));
  // Every string sent is the key, a fixed word, an ID Record.md made, or a version.
  for (const e of p.events())
    for (const v of Object.values(e.event_properties))
      for (const one of [].concat(v)) if (typeof one === 'string') assert.match(one, /^[a-z0-9_.]{1,20}$/);
});

test('signed out, only the install, the opening and sign-ins are sent, in the shape the copy takes', async () => {
  const { a, p } = sender();
  for (const name of ['app_installed', 'app_opened', 'recording_started', 'update', 'error']) a.track(name, {});
  a.track('sign_in', { result: 'failure', reason: 'network' });
  a.identify(USER);
  a.track('sign_in', { result: 'success' });
  a.track('recording_started', { source: 'bar' });
  a.identify(null);
  a.track('share', { method: 'copy_link' });
  await a.flush();
  assert.deepEqual(p.events().map((e) => e.event_type), ['app_installed', 'app_opened', 'sign_in', 'sign_in', 'recording_started']);
  const [installed, , failed, signedIn, started] = p.events();
  assert.equal(installed.user_id, undefined);
  assert.deepEqual(installed.event_properties, {});
  assert.equal(failed.user_id, undefined);
  assert.equal(signedIn.user_id, undefined, 'a sign-in never carries the user');
  assert.deepEqual(signedIn.event_properties, { result: 'success' });
  assert.equal(started.user_id, USER, "the VideoDB user ID, as Call.md's events carry it");
  assert.deepEqual(started.event_properties, { source: 'bar', plan: 'unknown' });
  for (const e of p.events()) {
    assert.equal(e.library, 'record-md-desktop/3.1.0');
    assert.equal(e.app_version, '3.1.0');
    assert.equal(e.platform, 'Desktop');
    assert.equal(e.os_name, 'macos');
    assert.equal(e.os_version, '14.5');
    assert.equal(e.device_model, 'arm64');
    assert.match(e.device_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.match(e.insert_id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert(e.session_id >= 1e12 && e.session_id < 1e13, 'a launch in milliseconds');
  }
  // A queue file changed by hand cannot send an account's event without a VideoDB user, nor
  // put an email where the user goes; a pre-release version is not sent at all.
  assert.equal(sendable({ ...started, user_id: 'someone@example.com' }), null);
  assert.equal(sendable({ ...started, app_version: '3.1.0-beta.1' }), null);
  // Plan names are the copy's: free, pro, or unknown.
  a.identify(USER, { plan: 'paid' });
  a.track('recording_deleted');
  a.identify(USER, { plan: 'free' });
  a.track('recording_deleted');
  await a.flush();
  assert.deepEqual(p.events().slice(-2).map((e) => e.event_properties.plan), ['unknown', 'free']);
});

test('off unless a packaged release build has its key and address, and never in tests or CI', () => {
  const file = (data) => () => JSON.stringify(data);
  const full = { api_key: KEY, server_url: URL_ };
  const at = { resourcesPath: '/app/resources', env: {} };
  assert.equal(config.resolveConfig({ ...at, packaged: true, read: file(full) }).on, true);
  assert.equal(config.resolveConfig({ ...at, packaged: false, read: file(full) }).why, 'development');
  assert.equal(config.resolveConfig({ ...at, packaged: true, automated: true, read: file(full) }).on, false);
  assert.equal(config.resolveConfig({ ...at, packaged: true, testBuild: true, read: file(full) }).why, 'test build');
  assert.equal(config.resolveConfig({ ...at, packaged: true, env: { CI: 'true' }, read: file(full) }).on, false);
  assert.equal(config.resolveConfig({ ...at, packaged: true, env: { RECORD_MD_ANALYTICS: '0' }, read: file(full) }).on, false);
  assert.equal(config.resolveConfig({ ...at, packaged: true, read: () => { throw new Error('ENOENT'); } }).on, false);
  for (const missing of ['api_key', 'server_url']) {
    const { [missing]: _, ...rest } = full;
    assert.equal(config.resolveConfig({ ...at, packaged: true, read: file(rest) }).on, false, missing);
  }
  assert.equal(config.resolveConfig({ ...at, packaged: true, read: file({ ...full, server_url: 'http://proxy.example.test/amp' }) }).on, false);
  // Without a configured build the sender does nothing and writes nothing.
  const dir = tmp();
  const off = createAnalytics({ config: { on: false }, dataDir: dir, generation: () => GEN, post: async () => assert.fail('sent') });
  assert.equal(off.track('app_opened'), false);
  assert.equal(off.available(), false);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a test build and a plain pack never get the settings; a release build gets them owner-only', () => {
  const env = { RECORD_MD_ANALYTICS_KEY: KEY, RECORD_MD_ANALYTICS_URL: URL_ };
  const testBuild = build.stageAnalytics({ test: true }, env);
  assert.deepEqual(testBuild.env, {});
  assert.match(testBuild.line, /off \(test build/);
  assert.match(build.stageAnalytics({ test: false }, {}).line, /absent/);
  const release = build.stageAnalytics({ test: false }, env);
  try {
    const staged = release.env[build.STAGED];
    if (process.platform !== 'win32') assert.equal(fs.statSync(staged).mode & 0o077, 0);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(staged, 'utf8'))), ['api_key', 'server_url'], 'no salt, no accounts');
    assert.doesNotMatch(release.line, new RegExp(KEY));
    // afterPack: beside the app for a release build, and nothing (an old file removed) without.
    const resources = tmp();
    assert.equal(build.placeAnalytics(resources, release.env), true);
    const placed = config.parseConfig(fs.readFileSync(path.join(resources, 'analytics.json'), 'utf8'));
    assert.deepEqual(placed, { apiKey: KEY, serverUrl: URL_ });
    assert.equal(build.placeAnalytics(resources, {}), false);
    assert.equal(fs.existsSync(path.join(resources, 'analytics.json')), false);
  } finally {
    release.remove();
  }
  // A partial or malformed set stops the build, and its message never holds a value.
  for (const broken of [
    { RECORD_MD_ANALYTICS_KEY: KEY },
    { RECORD_MD_ANALYTICS_URL: URL_ },
    { ...env, RECORD_MD_ANALYTICS_URL: 'http://proxy.example.test' },
    { ...env, RECORD_MD_ANALYTICS_KEY: 'not a key' },
  ])
    assert.throws(() => build.analyticsSettings(broken), (e) => !e.message.includes(KEY) && !e.message.includes(URL_));
});

test('events wait on disk owner-only, go in batches, back off, and keep within their limits', async () => {
  let clock = 1_000_000;
  const failing = proxy({ status: 503 });
  const { a, dataDir } = sender({ proxy: failing, now: () => clock });
  a.identify(USER);
  for (let i = 0; i < MAX_QUEUE + 25; i++) a.track('recording_deleted');
  assert.equal(a.pending(), MAX_QUEUE, 'the oldest go first');
  await a.flush();
  assert.equal(failing.sent.length, 1, 'a failure stops the batch run');
  assert.equal(a.pending(), MAX_QUEUE, 'nothing is lost');
  await a.flush();
  assert.equal(failing.sent.length, 1, 'backing off');
  await a.shutdown();
  const file = path.join(dataDir, 'analytics', 'queue.json');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o077, 0);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o077, 0);
  }
  // The next launch sends what waited, 500 to a request, and drops what is older than 7 days.
  clock += 60_000;
  const ok = proxy();
  const next = sender({ dataDir, proxy: ok, now: () => clock });
  await next.a.flush();
  assert.deepEqual(ok.sent.map((s) => s.events.length), [500, 500, 500, 500]);
  assert.equal(ok.sent[0].api_key, KEY);
  assert.equal(ok.sent[0].url, URL_);
  next.a.identify(USER);
  next.a.track('recording_deleted');
  clock += 8 * 86_400_000;
  const later = proxy();
  await next.a.flush();
  await sender({ dataDir, proxy: later, now: () => clock }).a.flush();
  assert.equal(later.sent.length, 0);
  // A batch the proxy refuses as malformed is split, so one bad event costs only itself.
  assert.equal(amplitudeAccepted('{"code":200,"events_ingested":2}', 2), true);
  assert.equal(amplitudeAccepted('<html>ok</html>', 2), false);
  assert.equal(amplitudeAccepted('{"code":400,"events_ingested":0}', 2), false);
});

test('Share usage data off stops at once and deletes the queue and the install ID', async () => {
  let release;
  const hold = new Promise((resolve) => (release = resolve));
  let aborted = false;
  const post = (_url, _body, { signal }) => {
    signal.addEventListener('abort', () => (aborted = true));
    return hold.then(() => ({ status: 200, text: async () => '{"code":200}' }));
  };
  const dir = tmp();
  const prefs = createPrefs(path.join(dir, 'prefs.json'));
  const usage = createUsageData({ prefs, dataDir: dir, version: '3.1.0', config: ON, post, getEngine: () => null });
  assert.match(prefs.all().usageGeneration, /^[0-9a-f-]{36}$/, 'a consent ID from the first launch');
  usage.launch({});
  usage.saveAtExit();
  const state = path.join(dir, 'analytics', 'state.json');
  const { device_id: first } = JSON.parse(fs.readFileSync(state, 'utf8'));
  assert.match(first, /^[0-9a-f-]{36}$/);
  const flushing = usage.flushAtQuit();
  await new Promise((r) => setImmediate(r));
  const generation = prefs.all().usageGeneration;
  usage.consentChanged(false); // before the preference is saved
  prefs.set('shareUsage', false);
  assert.equal(aborted, true, 'the send under way is aborted');
  release();
  await flushing;
  assert.equal(fs.existsSync(path.join(dir, 'analytics')), false, 'queue and install ID deleted');
  assert.notEqual(prefs.all().usageGeneration, generation, 'a new consent');
  usage.launch({});
  usage.saveAtExit();
  assert.equal(fs.existsSync(path.join(dir, 'analytics')), false, 'nothing kept while off');
  // On again: a new install ID, never the old one.
  prefs.set('shareUsage', true);
  usage.consentChanged(true);
  usage.launch({ onboardingComplete: true });
  usage.saveAtExit();
  assert.notEqual(JSON.parse(fs.readFileSync(state, 'utf8')).device_id, first);
});

test('launch events that need the account wait for the sign-in, and carry the VideoDB user', async () => {
  const p = proxy();
  const dir = tmp();
  const prefs = createPrefs(null);
  let user = null;
  const usage = createUsageData({ prefs, dataDir: dir, version: '3.1.0', config: ON, post: p.post, getEngine: () => ({ userId: () => user }) });
  // Updated from 3.0.1, and the last run did not end cleanly.
  fs.mkdirSync(path.join(dir, 'analytics'), { recursive: true });
  usage.launch({ onboardingComplete: true, lastVersion: '3.0.1' });
  usage.saveAtExit();
  const s = JSON.parse(fs.readFileSync(path.join(dir, 'analytics', 'state.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'analytics', 'state.json'), JSON.stringify({ ...s, running: true }));
  const again = createUsageData({ prefs, dataDir: dir, version: '3.1.0', config: ON, post: p.post, getEngine: () => ({ userId: () => user }) });
  again.launch({ onboardingComplete: true, lastVersion: '3.0.1' });
  again.observe({ account: { status: 'checking' }, phase: 'idle', recordings: [] });
  user = USER;
  again.observe({ account: { status: 'signed-in' }, phase: 'idle', recordings: [] });
  await again.flushAtQuit();
  // The first run's opening waited on disk; its update was dropped, as it never signed in.
  const sent = p.events();
  assert.deepEqual(sent.map((e) => e.event_type), ['app_opened', 'app_opened', 'update', 'error']);
  assert.equal(sent[1].user_id, undefined);
  assert.equal(sent[2].user_id, USER);
  assert.deepEqual(sent[2].event_properties, { result: 'installed', plan: 'unknown' });
  assert.deepEqual(sent[3].event_properties, { area: 'app', code: 'crash', plan: 'unknown' });
  // A plan limit marks this account free from then on, also after a restart.
  again.command('start', {}, 'bar');
  again.observe({ account: { status: 'signed-in' }, phase: 'idle', recordings: [], problem: { kind: 'unavailable', message: 'm', reason: 'plan-limit' } });
  again.share('copy_link');
  await again.flushAtQuit();
  assert.deepEqual(p.events().slice(-2).map((e) => [e.event_type, e.event_properties.plan]), [['recording_start_failed', 'free'], ['share', 'free']]);
  assert(!fs.readFileSync(path.join(dir, 'analytics', 'state.json'), 'utf8').includes(USER), 'the plan is kept by a hash');
});

// The engine's states for the events below, as small as they can be.
const idle = (over = {}) => ({ account: { status: 'signed-in' }, phase: 'idle', problem: null, sources: { mic: true, systemAudio: false, camera: false, window: '' }, channels: { mics: [{}] }, practice: { on: false }, recordings: [], elapsed: 0, ...over });

function observer(options = {}) {
  const seen = [];
  const kept = {};
  const plans = [];
  const ev = createUsageEvents({
    track: (name, props = {}) => seen.push([name, props]),
    remember: (patch) => (patch ? Object.assign(kept, patch) : kept),
    onPlan: (plan) => plans.push(plan),
    ...options,
  });
  ev.observe(idle());
  return { ev, seen, plans, names: () => seen.map(([n]) => n) };
}

test('a recording started says where from and with what, never what is recorded', () => {
  const { ev, seen } = observer();
  ev.command('start', {}, 'panel');
  ev.observe(idle({ phase: 'starting' }));
  ev.observe(idle({ phase: 'recording', sources: { mic: true, systemAudio: true, camera: true, window: 'window:42' }, purpose: 'Board meeting' }));
  assert.deepEqual(seen, [['recording_started', { source: 'panel', mode: 'window', mic: true, system_audio: true, camera: true, ai_assist: false }]]);
  for (const [origin, source] of [['bar', 'bar'], ['main', 'bar'], [null, 'shortcut'], ['onboarding', 'onboarding']]) {
    const o = observer();
    o.ev.command('start', {}, origin);
    o.ev.observe(idle({ phase: 'recording' }));
    assert.equal(o.seen[0][1].source, source, String(origin));
  }
  const take = observer();
  take.ev.command('recordTake', { id: 'r1', from: 3 }, 'main');
  take.ev.observe(idle({ phase: 'recording' }));
  assert.equal(take.seen[0][1].source, 'take');
  const practice = observer();
  practice.ev.observe(idle({ practice: { on: true, goal: 'Slow down' } }));
  practice.ev.command('start', {}, 'bar');
  practice.ev.observe(idle({ phase: 'recording', practice: { on: true, goal: 'Slow down' } }));
  assert.deepEqual([practice.seen[0][1].source, practice.seen[0][1].ai_assist], ['practice', true]);
});

test('a start that fails says why, with the plan limit and no credit as reasons of their own', async () => {
  const cases = [
    [{ kind: 'unavailable', message: 'm', reason: 'plan-limit' }, 'plan_limit'],
    [{ kind: 'forbidden', message: 'm', reason: 'insufficient-credit' }, 'insufficient_credit'],
    [{ kind: 'plan-limit', message: 'm' }, 'plan_limit'], // VideoDB's refusal as the problem's own kind
    [{ kind: 'insufficient-credit', message: 'm' }, 'insufficient_credit'],
    [{ kind: 'permission', message: 'm' }, 'permission'],
    [{ kind: 'recorder-busy', message: 'm' }, 'recorder_busy'],
    [{ kind: 'unavailable', message: 'm' }, 'network'],
    [{ kind: 'recorder-refused', message: 'm' }, 'other'],
  ];
  for (const [problem, reason] of cases) {
    const o = observer();
    o.ev.command('start', {}, 'bar');
    o.ev.observe(idle({ phase: 'starting' }));
    o.ev.observe(idle({ problem }));
    assert.deepEqual(o.seen, [['recording_start_failed', { reason }]], reason);
    assert.deepEqual(o.plans, reason === 'plan_limit' ? ['free'] : []);
  }
  // The same refusal again, after each start cleared it, counts each time.
  const again = observer();
  const refused = { kind: 'unavailable', message: 'm', reason: 'plan-limit' };
  for (let i = 0; i < 3; i++) {
    again.ev.command('start', {}, 'bar');
    again.ev.observe(idle({ phase: 'starting', problem: null }));
    again.ev.observe(idle({ problem: refused }));
  }
  assert.deepEqual(again.seen, Array(3).fill(['recording_start_failed', { reason: 'plan_limit' }]));
  const noMic = observer();
  noMic.ev.command('start', {}, 'bar');
  noMic.ev.observe(idle({ problem: { kind: 'source', message: 'm' }, channels: { mics: [] } }));
  assert.deepEqual(noMic.seen, [['recording_start_failed', { reason: 'no_mic' }]]);
  // A start cancelled before it began is no failure.
  const cancelled = observer();
  cancelled.ev.command('start', {}, 'bar');
  cancelled.ev.observe(idle({ phase: 'starting' }));
  cancelled.ev.observe(idle());
  assert.deepEqual(cancelled.seen, []);

  // Through the real engine: VideoDB's "no credit" reaches the event, never its words.
  const { createFixture } = require('./helpers/fixture');
  const { ServiceError } = require('../engine/videodb/errors');
  const f = createFixture();
  try {
    await f.command('signIn', { key: 'synthetic-key' });
    const o = observer();
    o.ev.observe(f.engine.getState());
    f.engine.onState(o.ev.observe);
    f.recorder.start = async () => {
      throw Object.assign(new ServiceError('recorder-refused', 'Recording could not start. Try again.'), { refused: true, reason: 'insufficient-credit' });
    };
    o.ev.command('start', {}, 'bar');
    await f.command('start');
    assert.deepEqual(o.seen, [['recording_start_failed', { reason: 'insufficient_credit' }]]);
    assert.equal(f.engine.getState().problem.message, 'Recording could not start. Try again.', 'what the person reads is unchanged');
  } finally {
    f.engine.dispose();
  }
});

test('a stop says how long in a band and why; ready, the first recording, failures and results follow', () => {
  let closing = false;
  const { ev, seen, names } = observer({ closing: () => closing });
  const recording = (over) => idle({ phase: 'recording', elapsed: 125, ...over });
  ev.observe(recording());
  ev.command('stop', {}, 'bar');
  ev.observe(idle({ phase: 'stopping', elapsed: 125 }));
  assert.deepEqual(seen.pop(), ['recording_stopped', { duration_band: '1_5m', reason: 'user' }]);
  ev.observe(recording({ elapsed: 5 }));
  ev.command('discardRecording', {}, 'bar');
  ev.observe(idle({ phase: 'saving' }));
  assert.deepEqual(seen.splice(0), [['recording_discarded', {}], ['recording_stopped', { duration_band: 'under_1m', reason: 'user' }]]);
  ev.observe(recording({ elapsed: 4000 }));
  ev.sleptLong();
  ev.command('stop');
  ev.observe(idle({ phase: 'saving' }));
  assert.deepEqual(seen.pop()[1], { duration_band: 'over_60m', reason: 'slept' });
  ev.observe(recording());
  closing = true;
  ev.observe(idle({ phase: 'saving' }));
  assert.equal(seen.pop()[1].reason, 'quit');
  closing = false;
  ev.observe(recording());
  ev.observe(idle({ phase: 'stopped', problem: { kind: 'recorder-exited', message: 'm' } }));
  assert.deepEqual(seen.splice(0), [['recording_stopped', { duration_band: '1_5m', reason: 'failed' }], ['error', { area: 'capture', code: 'crash' }]]);
  ev.observe(recording());
  ev.observe(idle({ phase: 'saving' }));
  assert.equal(seen.pop()[1].reason, 'other', 'ended by the recorder itself');
  // A Stop that stopped nothing (while idle) does not make the next one the person's.
  ev.observe(idle());
  ev.command('stop', {}, 'bar');
  ev.command('start', {}, 'bar');
  ev.observe(recording());
  ev.observe(idle({ phase: 'saving' }));
  assert.deepEqual(seen.splice(0).map(([n, p]) => [n, p.reason]), [['recording_started', undefined], ['recording_stopped', 'other']]);

  // Ready: once a recording becomes ready, and the first of all once only.
  const rec = (status, over = {}) => ({ id: 'r1', title: 'Secret plans', status, duration: 42, jobStage: 'sending', ...over });
  ev.observe(idle({ recordings: [rec('processing')] }));
  ev.observe(idle({ recordings: [rec('ready', { videoId: 'v1' })] }));
  ev.observe(idle({ recordings: [rec('processing', { id: 'r2' })] }));
  ev.observe(idle({ recordings: [rec('ready', { id: 'r2', videoId: 'v2' })] }));
  assert.deepEqual(seen.splice(0), [['recording_ready', {}], ['first_recording', {}], ['recording_ready', {}]]);
  ev.observe(idle({ recordings: [rec('processing', { id: 'r3' })] }));
  ev.observe(idle({ recordings: [rec('error', { id: 'r3', jobStage: 'failed' })] }));
  assert.deepEqual(seen.pop(), ['recording_failed', { reason: 'upload' }]);

  // Make, the Agent and Turn into: their result once they settle.
  const args = { id: 'r1', silences: true, subtitles: true, title: false, chapters: false, zooms: [{}], text: 'Secret title' };
  ev.command('makeVersion', args, 'main');
  const ready = rec('ready', { videoId: 'v1' });
  ev.observe(idle({ recordings: [{ ...ready, making: { status: 'working' }, agent: { status: 'working' }, turns: { pr: { status: 'working' } } }] }));
  ev.observe(idle({ recordings: [{ ...ready, making: { status: 'ready' }, agent: { status: 'error' }, turns: { pr: { status: 'ready', markdown: 'Secret' } } }] }));
  assert.deepEqual(seen.splice(0), [
    ['make_version', { kinds: ['silences', 'captions', 'zoom'], result: 'success' }],
    ['agent_plan', { result: 'failure' }],
    ['turn_into', { kind: 'pr', result: 'success' }],
  ]);
  assert.deepEqual(makeKinds({ crop: { top: 0.1 }, end: true, manual: [{}], trim: { from: 0, to: 1 } }), ['cut', 'trim', 'end_card', 'look']);
  // A delete counts once VideoDB has deleted it: not when refused, failed, retried or a no-op.
  const listed = idle({ recordings: [ready, rec('processing', { id: 'r4' })] });
  ev.observe(listed);
  ev.command('deleteRecording', { id: 'r4' }, 'main'); // not in VideoDB yet: the engine does nothing
  ev.command('deleteRecording', { id: 'nope' }, 'main');
  ev.command('deleteRecording', { id: 'r1' }, 'main');
  ev.observe(idle({ ...listed, problem: { kind: 'unavailable', message: 'm' } })); // it failed
  ev.command('deleteRecording', { id: 'r1' }, 'main'); // and is tried again
  assert.deepEqual(names().filter((n) => n === 'recording_deleted'), []);
  ev.observe(idle({ recordings: [rec('processing', { id: 'r4' })] }));
  ev.observe(idle({ recordings: [] }));
  assert.deepEqual(names().filter((n) => n === 'recording_deleted'), ['recording_deleted']);
  // Signing out empties the list: no delete.
  const out = observer();
  out.ev.observe(idle({ recordings: [ready] }));
  out.ev.command('deleteRecording', { id: 'r1' }, 'main');
  out.ev.observe(idle({ account: { status: 'signed-out' }, recordings: [] }));
  assert.deepEqual(out.names(), []);
});

test('a discard with nothing recording, a hidden recording\'s results and a clean process exit say nothing', () => {
  const { ev, names } = observer();
  ev.observe(idle());
  ev.command('discardRecording', {}, 'bar'); // nothing being recorded: nothing thrown away
  // A recording discarded from the bar is still sent and processed, hidden: neither its being
  // ready nor its failing is a result the person sees.
  const hidden = (status, over) => ({ id: 'r9', status, discardedAt: 1, ...over });
  ev.observe(idle({ recordings: [hidden('processing')] }));
  ev.observe(idle({ recordings: [hidden('ready', { videoId: 'v9' })] }));
  ev.observe(idle({ recordings: [hidden('processing', { id: 'r8' })] }));
  ev.observe(idle({ recordings: [hidden('error', { id: 'r8', jobStage: 'failed' })] }));
  // The Agent or a Turn into on a recording in a collection being browsed settles there too.
  const browsed = (agent, turn) => idle({ browsing: { recordings: [{ id: 'b1', agent: { status: agent }, turns: { guide: { status: turn } } }] } });
  ev.observe(browsed('working', 'working'));
  ev.observe(browsed('ready', 'error'));
  assert.deepEqual(names(), ['agent_plan', 'turn_into']);
  assert.equal(processGone('clean-exit'), false);
  assert.equal(processGone(undefined), false);
  for (const reason of ['crashed', 'oom', 'killed', 'abnormal-exit']) assert.equal(processGone(reason), true, reason);
});

test('a sign-in says how it ended, by a reason from its list', () => {
  const { ev, seen } = observer();
  ev.observe(idle({ account: { status: 'signed-out' } }));
  ev.command('signInWithBrowser', {}, 'onboarding');
  ev.observe(idle({ account: { status: 'checking' } }));
  ev.observe(idle({ account: { status: 'signed-out' } }));
  ev.observe(idle({ account: { status: 'signed-out' }, problem: { kind: 'cancelled', message: 'Sign-in was cancelled.' } }));
  ev.command('signInWithBrowser', {}, 'onboarding');
  ev.observe(idle({ account: { status: 'checking' } }));
  ev.observe(idle({ account: { status: 'offline' } }));
  ev.observe(idle({ account: { status: 'offline' }, problem: { kind: 'network', message: 'm' } }));
  ev.command('signInWithBrowser', {}, 'onboarding');
  ev.observe(idle({ account: { status: 'checking' } }));
  ev.observe(idle({ account: { status: 'signed-in' } }));
  assert.deepEqual(seen, [
    ['sign_in', { result: 'cancelled', reason: 'cancelled' }],
    ['sign_in', { result: 'failure', reason: 'network' }],
    ['sign_in', { result: 'success' }],
  ]);
});
