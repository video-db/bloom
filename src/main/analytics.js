// The usage-data sender, Call.md's design: events from the catalogue (analytics-catalogue.js)
// wait in analytics/queue.json in the data folder (owner-only; at most MAX_QUEUE events and
// MAX_AGE_MS old), and go in batches to Amplitude's HTTP V2 format at VideoDB's proxy, with
// backoff while it cannot be reached, and a last send at quit. From the main process only.
// Every method is guarded: usage data never throws into its caller, and its files are written
// off the path of a recording. Turning Share usage data off stops sending at once, including a
// send under way, and deletes what waits and the install's random ID.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { EVENTS, SIGNED_OUT_EVENTS, VERSION, OS_VERSION, cleanEvent, cleanSupers } = require('./analytics-catalogue');

const MAX_QUEUE = 2000; // events kept while they cannot be sent; the oldest go first
const MAX_AGE_MS = 7 * 86_400_000;
const BATCH = 500; // events per request (Amplitude accepts up to 2,000)
const SEND_EVERY_MS = 30_000;
const SEND_AT = 50; // queued events that send at once
const BACKOFF_MAX_MS = 30 * 60_000;
const QUIT_WAIT_MS = 2000;
const REQUEST_TIMEOUT_MS = 15_000; // a request with no answer by then is aborted and tried later
const SAVE_AFTER_MS = 1000; // queue writes are gathered for this long

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VIDEODB_USER = /^u-[A-Za-z0-9-]{3,64}$/; // the only user ID sent; never an email
const OS_NAMES = ['macos', 'windows', 'linux', 'other'];
const ARCHES = ['arm64', 'x64', 'ia32'];
const LIBRARY = 'record-md-desktop'; // with the version, how VideoDB's copy knows Record.md's events
const osName = (platform) => ({ darwin: 'macos', win32: 'windows', linux: 'linux' })[platform] || 'other';
const cleanUserId = (id) => (typeof id === 'string' && VIDEODB_USER.test(id) ? id : null);

// An event as it is sent, rebuilt field by field from one that was queued (in memory or read
// back from queue.json), its properties through the catalogue again: null when anything is
// wrong with it. A queue file changed by hand can only send what the catalogue allows. The
// shape is the one VideoDB's copy takes: library record-md-desktop/<version>, platform
// Desktop, a known os_name, UUIDs, a release version.
function sendable(e) {
  if (!e || typeof e !== 'object' || typeof e.device_id !== 'string' || !UUID.test(e.device_id)) return null;
  if (!Number.isFinite(e.time) || !Number.isFinite(e.session_id) || typeof e.insert_id !== 'string' || !UUID.test(e.insert_id))
    return null;
  if (typeof e.event_type !== 'string' || !Object.hasOwn(EVENTS, e.event_type)) return null;
  if (typeof e.app_version !== 'string' || !VERSION.test(e.app_version)) return null;
  // A sign-in never carries the user: it counts the way in, signed in or not.
  const userId = e.event_type === 'sign_in' ? null : cleanUserId(e.user_id);
  if (!userId && !SIGNED_OUT_EVENTS.has(e.event_type)) return null;
  const props = e.event_properties && typeof e.event_properties === 'object' ? e.event_properties : {};
  // The plan belongs to an account.
  const supers = userId ? cleanSupers(props) : {};
  return {
    device_id: e.device_id,
    ...(userId ? { user_id: userId } : {}),
    session_id: Math.round(e.session_id),
    time: Math.round(e.time),
    insert_id: e.insert_id,
    event_type: e.event_type,
    platform: 'Desktop',
    os_name: OS_NAMES.includes(e.os_name) ? e.os_name : 'other',
    ...(typeof e.os_version === 'string' && OS_VERSION.test(e.os_version) ? { os_version: e.os_version } : {}),
    ...(ARCHES.includes(e.device_model) ? { device_model: e.device_model } : {}),
    app_version: e.app_version,
    library: `${LIBRARY}/${e.app_version}`,
    event_properties: cleanEvent(e.event_type, props, supers),
  };
}

// Whether a reply is Amplitude's acceptance of `count` events: a JSON object with code 200 (or
// no code) and, when it says how many it took, exactly that many; at least one of the two, and
// no error. Anything else (a page from something in between, an empty reply) is not delivery.
function amplitudeAccepted(text, count) {
  let body;
  try {
    body = JSON.parse(String(text || ''));
  } catch {
    return false;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const hasCode = Object.hasOwn(body, 'code');
  const hasCount = Object.hasOwn(body, 'events_ingested');
  if (!hasCode && !hasCount) return false;
  if (hasCode && body.code !== 200) return false;
  if (hasCount && !(Number.isInteger(count) && body.events_ingested === count)) return false;
  return !Object.hasOwn(body, 'error') && !Object.hasOwn(body, 'missing_field');
}

// Electron's net.fetch, refusing redirects, as the sender's post(url, body, { signal }).
function analyticsPost(fetch) {
  return (url, body, { signal }) =>
    fetch(url, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', Accept: '*/*' }, body, signal });
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// JSON written beside the file, then renamed over it, owner-only.
async function writeJsonAsync(file, value) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
    await fs.promises.rename(tmp, file);
  } catch (error) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}
function writeJsonSync(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

const UNCONFIRMED = -1; // a 2xx without Amplitude's reply: not taken as delivered

// config: resolveConfig's answer (analytics-config.js). consent(): Share usage data, read each
// time. generation(): the consent's random ID from prefs.json, made again at every opt-out;
// events and the install ID from another generation are dropped. post: analyticsPost(net.fetch)
// in the app, a fake in tests.
function createAnalytics({
  config = { on: false },
  dataDir,
  consent = () => true,
  generation = () => null,
  version = '0.0.0',
  platform = process.platform,
  osVersion = null,
  arch = process.arch,
  log = () => {},
  post = null,
  now = () => Date.now(),
  timers = { setTimeout, clearTimeout },
  requestTimeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  const dir = dataDir ? path.join(dataDir, 'analytics') : null;
  const stateFile = dir && path.join(dir, 'state.json');
  const queueFile = dir && path.join(dir, 'queue.json');
  const sessionId = now(); // one launch is one Amplitude session
  const configured = Boolean(config && config.on && dir && post);
  const { apiKey, serverUrl } = config || {};
  // A data folder can outlive a change of project or proxy: events are bound to where they go.
  const destination = configured
    ? crypto.createHash('sha256').update(JSON.stringify([apiKey, serverUrl])).digest('hex')
    : null;
  const gen = () => {
    const g = generation();
    return destination && typeof g === 'string' && UUID.test(g) ? `${g}:${destination}` : null;
  };
  const on = () => configured && consent() !== false && Boolean(gen());

  let state = null;
  let queue = null;
  let account = null; // the VideoDB user ID once signed in
  let plan = 'unknown'; // the account's plan, once VideoDB has said
  let sendTimer = null;
  let saveTimer = null;
  let stateTimer = null;
  let sending = null;
  let backoffMs = 0;
  let blockedUntil = 0;
  let epoch = 0; // turned off: every save and send begun before it is abandoned
  let writes = Promise.resolve(); // one write at a time, in order
  const inFlight = new Set(); // AbortControllers of requests under way

  const say = (level, message, fields) => {
    try {
      log(level, message, fields);
    } catch {
      // a log line never matters more than the caller
    }
  };
  const write = (file, value, when) => {
    writes = writes
      .then(() => (when === epoch && on() ? writeJsonAsync(file, value()) : null))
      .catch((error) => say('warn', 'analytics: could not save', { error: String(error?.code || 'error') }));
    return writes;
  };

  const loadState = () => {
    const g = gen();
    if (!state) state = (stateFile && readJson(stateFile)) || {};
    // From another consent generation: a folder an opt-out could not delete keeps no install
    // ID past it.
    if (!state || typeof state !== 'object' || state.g !== g) state = {};
    if (!state.device_id) state = { g, device_id: crypto.randomUUID(), fresh: true };
    return state;
  };
  const stateValue = () => {
    const { fresh, ...keep } = state || {};
    return keep;
  };
  const saveStateSoon = () => {
    if (stateTimer || !stateFile) return;
    const when = epoch;
    stateTimer = timers.setTimeout(() => {
      stateTimer = null;
      write(stateFile, stateValue, when);
    }, SAVE_AFTER_MS);
    stateTimer?.unref?.();
  };
  // The queue within its limits: events of this generation that can still be sent.
  const trim = (q) => {
    const g = gen();
    const oldest = now() - MAX_AGE_MS;
    const kept = [];
    for (const e of Array.isArray(q) ? q : []) {
      if (!e || !g || e.g !== g) continue;
      const out = sendable(e);
      if (out && out.time >= oldest) kept.push({ ...out, g });
    }
    return kept.slice(-MAX_QUEUE);
  };
  const loadQueue = () => {
    if (!queue) queue = trim((queueFile && readJson(queueFile)) || []);
    return queue;
  };
  const saveQueueNow = () => {
    timers.clearTimeout(saveTimer);
    saveTimer = null;
    return queueFile && queue ? write(queueFile, () => queue, epoch) : writes;
  };
  const saveQueueSoon = () => {
    if (saveTimer) return;
    saveTimer = timers.setTimeout(() => saveQueueNow(), SAVE_AFTER_MS);
    saveTimer?.unref?.();
  };
  const scheduleSend = (ms = SEND_EVERY_MS) => {
    if (sendTimer && ms > 0) return;
    timers.clearTimeout(sendTimer);
    sendTimer = timers.setTimeout(() => {
      sendTimer = null;
      flush().catch(() => {});
    }, Math.max(ms, blockedUntil - now()));
    sendTimer?.unref?.();
  };
  const enqueue = (event) => {
    const q = loadQueue();
    q.push(event);
    const oldest = now() - MAX_AGE_MS;
    while (q.length && (q.length > MAX_QUEUE || q[0].time < oldest)) q.shift();
    saveQueueSoon();
    scheduleSend(q.length >= SEND_AT ? 0 : SEND_EVERY_MS);
  };

  // Queues one event from the catalogue. Signed out, only SIGNED_OUT_EVENTS go.
  function track(name, props = {}) {
    if (!on()) return false;
    if (typeof name !== 'string' || !Object.hasOwn(EVENTS, name)) {
      say('warn', 'analytics: an event not in the catalogue was dropped');
      return false;
    }
    if (!account && !SIGNED_OUT_EVENTS.has(name)) return false;
    const s = loadState();
    const event = sendable({
      device_id: s.device_id,
      ...(account ? { user_id: account } : {}),
      session_id: sessionId,
      time: now(),
      insert_id: crypto.randomUUID(),
      event_type: name,
      os_name: osName(platform),
      ...(osVersion ? { os_version: osVersion } : {}),
      device_model: arch,
      app_version: version,
      event_properties: { ...cleanEvent(name, props), ...(account ? cleanSupers({ plan }) : {}) },
    });
    if (!event) return false;
    enqueue({ ...event, g: s.g });
    return true;
  }

  // Signed in (the VideoDB user ID, and its plan when known) or out (null).
  function identify(id, { plan: known } = {}) {
    account = cleanUserId(id);
    plan = account && ['free', 'pro'].includes(known) ? known : 'unknown';
    return !!account;
  }

  // Share usage data turned off: requests under way are aborted, nothing more is sent or saved,
  // and the folder with the queue and the install ID is deleted.
  function setConsent(allowed) {
    if (allowed) return;
    epoch += 1;
    for (const c of inFlight) c.abort();
    inFlight.clear();
    for (const t of [sendTimer, saveTimer, stateTimer]) timers.clearTimeout(t);
    sendTimer = saveTimer = stateTimer = null;
    queue = [];
    state = {}; // never read the old state again in this process
    blockedUntil = backoffMs = 0;
    if (!dir) return;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      say('warn', 'analytics: could not delete its folder', { error: String(error?.code || 'error') });
    }
    // Again once any write already under way has finished.
    writes = writes
      .then(() => fs.promises.rm(dir, { recursive: true, force: true }))
      .catch((error) => say('warn', 'analytics: could not finish deletion', { error: String(error?.code || 'error') }));
  }

  // One request, aborted at requestTimeoutMs or when Share usage data is turned off. 0 for a
  // network failure.
  async function send(events) {
    const controller = new AbortController();
    inFlight.add(controller);
    const timer = timers.setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      const body = JSON.stringify({ api_key: apiKey, events: events.map(({ g, ...e }) => e), options: { min_id_length: 1 } });
      const r = await post(serverUrl, body, { signal: controller.signal });
      const status = controller.signal.aborted ? 0 : Number(r?.status) || 0;
      if (status < 200 || status >= 300) return status;
      const text = typeof r?.text === 'function' ? await r.text() : '';
      if (controller.signal.aborted) return 0;
      return amplitudeAccepted(text, events.length) ? status : UNCONFIRMED;
    } catch (error) {
      say('info', 'analytics: not sent, events wait', { error: String(error?.code || error?.name || 'network') });
      return 0;
    } finally {
      timers.clearTimeout(timer);
      inFlight.delete(controller);
    }
  }

  function retryLater(status) {
    backoffMs = Math.min(backoffMs ? backoffMs * 2 : SEND_EVERY_MS, BACKOFF_MAX_MS);
    blockedUntil = now() + backoffMs;
    if (status) say('info', 'analytics: sending later', { status, in_s: Math.round(backoffMs / 1000) });
    return { done: 0, later: true };
  }

  // Sends events from the front of the queue: { done, later }. A batch refused as malformed or
  // too large (400, 413) is split in halves, so one bad event costs only itself.
  async function sendSplit(events, when, budget) {
    if (when !== epoch || !on()) return { done: 0, later: true };
    if (budget.remaining <= 0) return retryLater(0);
    budget.remaining--;
    const status = await send(events);
    if (when !== epoch) return { done: 0, later: true };
    if (status >= 200 && status < 300) return { done: events.length, later: false };
    if (status === UNCONFIRMED) say('warn', "analytics: the server answered without Amplitude's reply; events wait");
    if (status === 400 || status === 413) {
      if (events.length === 1) {
        say('warn', 'analytics: an event was refused and dropped', { status, event: events[0].event_type });
        return { done: 1, later: false };
      }
      const half = Math.ceil(events.length / 2);
      const first = await sendSplit(events.slice(0, half), when, budget);
      if (first.later) return first;
      const second = await sendSplit(events.slice(half), when, budget);
      return { done: first.done + second.done, later: second.later };
    }
    return retryLater(status);
  }

  // Sends what waits, in batches, each event checked against the catalogue again on the way out.
  function flush() {
    if (sending) return sending;
    if (!on()) return Promise.resolve(false);
    const when = epoch;
    sending = (async () => {
      queue = trim(loadQueue());
      let sentAny = false;
      const budget = { remaining: 20 };
      while (when === epoch && on() && queue.length && now() >= blockedUntil) {
        const r = await sendSplit(queue.slice(0, BATCH), when, budget);
        if (when !== epoch) return false;
        if (r.done) {
          queue.splice(0, r.done);
          sentAny = true;
          if (!r.later) backoffMs = 0;
        }
        if (r.later) break;
      }
      if (when !== epoch || !on()) return sentAny;
      await saveQueueNow();
      if (queue.length) scheduleSend(backoffMs || SEND_EVERY_MS);
      return sentAny;
    })()
      .catch((error) => {
        say('warn', 'analytics: sending failed', { error: String(error?.code || 'error') });
        return false;
      })
      .finally(() => {
        sending = null;
      });
    return sending;
  }

  // At quit: one last send, waiting at most QUIT_WAIT_MS; what is left is saved for next time.
  async function shutdown() {
    timers.clearTimeout(sendTimer);
    sendTimer = null;
    if (!on()) return writes;
    let timer = null;
    await Promise.race([flush().catch(() => {}), new Promise((resolve) => (timer = setTimeout(resolve, QUIT_WAIT_MS)))]);
    clearTimeout(timer);
    if (queue) await saveQueueNow();
    await writes;
  }

  // As Record.md exits (also on the system's exit, with no time for a request): what waits, and
  // what analytics remembers, written now, so nothing queued since the last save is lost.
  function saveNow(patch = null) {
    if (!on()) return;
    timers.clearTimeout(saveTimer);
    timers.clearTimeout(stateTimer);
    saveTimer = stateTimer = null;
    if (patch) Object.assign(loadState(), patch);
    if (state && stateFile) writeJsonSync(stateFile, stateValue());
    if (queue && queueFile) writeJsonSync(queueFile, queue);
  }

  // What analytics remembers between launches (state.json): the install's random ID and firsts.
  // Reading it makes the ID on the first launch (fresh: true until it is saved).
  function remember(patch = null) {
    if (!on()) return {};
    const s = loadState();
    if (patch) {
      Object.assign(s, patch);
      saveStateSoon();
    }
    return { ...s };
  }

  const guard = (name, fn, fallback) => (...args) => {
    try {
      const r = fn(...args);
      return r && typeof r.then === 'function'
        ? r.catch((error) => (say('warn', `analytics: ${name} failed`, { error: String(error?.code || 'error') }), fallback))
        : r;
    } catch (error) {
      say('warn', `analytics: ${name} failed`, { error: String(error?.code || 'error') });
      return fallback;
    }
  };

  return {
    // Whether this build can send at all: Settings shows Share usage data only then.
    available: () => configured,
    enabled: guard('enabled', on, false),
    track: guard('track', track, false),
    identify: guard('identify', identify, false),
    setConsent: guard('setConsent', setConsent, undefined),
    flush: guard('flush', flush, false),
    shutdown: guard('shutdown', shutdown, undefined),
    saveNow: guard('saveNow', saveNow, undefined),
    remember: guard('remember', remember, {}),
    pending: guard('pending', () => (queue ? queue.length : on() ? loadQueue().length : 0), 0),
    settled: () => writes.then(() => {}),
    why: () => (config && config.why) || 'off',
  };
}

module.exports = {
  MAX_QUEUE,
  MAX_AGE_MS,
  BATCH,
  amplitudeAccepted,
  analyticsPost,
  createAnalytics,
  sendable,
};
