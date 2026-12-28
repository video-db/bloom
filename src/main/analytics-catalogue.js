// What usage data may say: every event and property Record.md can send, each value from a fixed
// list or a narrow pattern. Anything else is dropped before it is queued and again before it is
// sent (analytics.js), so no title, transcript, name, email, path, link or device name can get
// through, whatever a caller passes. Adding an event or a value means adding it here, to the
// guide (docs/guide.md, Usage data) and to the copy that brings these events into VideoDB's
// own analytics.
const bool = { type: 'bool' };
const oneOf = (...values) => ({ type: 'enum', values });
const listOf = (...values) => ({ type: 'list', values });

// How long a recording ran, in bands, never to the second.
const DURATION_BANDS = ['under_10s', '10s_1m', '1m_5m', '5m_15m', '15m_30m', '30m_60m', 'over_60m'];
// Where a recording was started: the recorder bar (floating or docked in the main window), the
// tray panel, the record shortcut (or its command line), a re-recorded part of a recording, an
// AI Assist take, or setup's first recording.
const START_SOURCES = ['bar', 'panel', 'shortcut', 'take', 'practice', 'setup', 'other'];
const START_FAILURES = ['permission', 'plan_limit', 'insufficient_credit', 'recorder_busy', 'no_mic', 'network', 'other'];
// user: Stop (the bar, the panel, the shortcut, a reminder). discard: Discard or Start over.
// sleep: a long sleep stopped it. quit: Record.md was quit, or the system ended it. recorder:
// the recorder ended it by itself. failed: the recorder stopped unexpectedly.
const STOP_REASONS = ['user', 'discard', 'sleep', 'quit', 'recorder', 'failed', 'other'];
const FAIL_REASONS = ['capture', 'upload', 'processing', 'lost', 'other'];
// What a version made in Make changes: the Make card's switches and its edits.
const MAKE_KINDS = ['silences', 'captions', 'title', 'chapters', 'end_card', 'crop', 'frame', 'zoom', 'hide', 'trim', 'cut'];
const TURN_KINDS = ['guide', 'bug', 'pr', 'message', 'agent'];
const RESULTS = ['ready', 'failed'];
const UPDATE_RESULTS = ['ready', 'installed', 'install_started', 'check_failed', 'install_failed'];
const ERROR_AREAS = ['main', 'renderer', 'gpu', 'utility', 'recorder', 'other'];
// Electron's reasons for a process that went away, the previous run that did not end cleanly,
// and the recorder that stopped.
const ERROR_CODES = [
  'unclean_exit', 'crashed', 'oom', 'killed', 'abnormal_exit', 'launch_failed',
  'integrity_failure', 'memory_eviction', 'exited', 'other',
];
const SIGN_IN_RESULTS = ['success', 'failure', 'cancelled'];
const SIGN_IN_REASONS = ['cancelled', 'network', 'timeout', 'refused', 'unavailable', 'other'];

const EVENTS = Object.freeze({
  app_installed: {}, // the first launch of all on this computer
  app_opened: {},
  sign_in: { result: oneOf(...SIGN_IN_RESULTS), reason: oneOf(...SIGN_IN_REASONS) },
  first_recording: {}, // this computer's first recording that became ready
  recording_started: {
    source: oneOf(...START_SOURCES),
    mode: oneOf('display', 'window'),
    mic: bool,
    system_audio: bool,
    camera: bool,
    ai_assist: bool,
  },
  recording_start_failed: { reason: oneOf(...START_FAILURES) },
  recording_stopped: { duration_band: oneOf(...DURATION_BANDS), reason: oneOf(...STOP_REASONS) },
  recording_ready: { duration_band: oneOf(...DURATION_BANDS) },
  recording_failed: { reason: oneOf(...FAIL_REASONS) },
  make_version: { kinds: listOf(...MAKE_KINDS), result: oneOf(...RESULTS) },
  agent_plan: { result: oneOf(...RESULTS) },
  turn_into: { kind: oneOf(...TURN_KINDS), result: oneOf(...RESULTS) },
  ask_ai: { app: oneOf('claude', 'chatgpt') },
  share: { method: oneOf('copy_link', 'copy_for_ai', 'open') },
  recording_deleted: {},
  recording_discarded: {},
  update: { result: oneOf(...UPDATE_RESULTS) },
  error: { area: oneOf(...ERROR_AREAS), code: oneOf(...ERROR_CODES) },
});

// Sent while signed out: everything else waits for a signed-in account (Call.md's rule).
const SIGNED_OUT_EVENTS = new Set(['app_installed', 'app_opened']);

// On every event. plan is left out until VideoDB has said which it is; team only once signed in.
const SUPER_PROPERTIES = Object.freeze({
  version: { type: 'version' },
  os: oneOf('macos', 'windows', 'linux', 'other'),
  os_version: { type: 'os_version' },
  arch: oneOf('arm64', 'x64', 'ia32', 'other'),
  plan: oneOf('free', 'paid'),
  team: bool,
});

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.]{1,20})?$/;
const OS_VERSION = /^\d{1,3}(\.\d{1,3})?$/;

// One value, checked against its rule: the value to send, or undefined to leave it out.
// Outside its list a value becomes 'other' when the list has it, else it is left out: never
// free text.
function cleanValue(rule, value) {
  if (value === undefined || value === null) return undefined;
  switch (rule.type) {
    case 'bool':
      return typeof value === 'boolean' ? value : undefined;
    case 'version':
      return typeof value === 'string' && VERSION.test(value) ? value : undefined;
    case 'os_version':
      return typeof value === 'string' && OS_VERSION.test(value) ? value : undefined;
    case 'enum':
      if (typeof value === 'string' && rule.values.includes(value)) return value;
      return rule.values.includes('other') ? 'other' : undefined;
    case 'list':
      // Only listed values, once each, in the list's order: nothing about what was typed.
      return Array.isArray(value) ? rule.values.filter((v) => value.includes(v)) : undefined;
    default:
      return undefined;
  }
}

function cleanProps(rules, props) {
  const out = {};
  for (const [key, rule] of Object.entries(rules)) {
    const v = cleanValue(rule, props && typeof props === 'object' ? props[key] : undefined);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

// An event's properties, cleaned, with the super-properties: only the catalogue's, each by its
// rule. null for an event that is not in the catalogue.
function cleanEvent(name, props = {}, supers = {}) {
  if (typeof name !== 'string' || !Object.hasOwn(EVENTS, name)) return null;
  return { ...cleanProps(SUPER_PROPERTIES, supers), ...cleanProps(EVENTS[name], props) };
}

// Super-properties alone, as they are added to each event.
const cleanSupers = (supers = {}) => cleanProps(SUPER_PROPERTIES, supers);

// A recording's length in seconds, as its band.
function durationBand(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s < 10) return 'under_10s';
  if (s < 60) return '10s_1m';
  if (s < 300) return '1m_5m';
  if (s < 900) return '5m_15m';
  if (s < 1800) return '15m_30m';
  if (s < 3600) return '30m_60m';
  return 'over_60m';
}

module.exports = {
  EVENTS,
  SUPER_PROPERTIES,
  SIGNED_OUT_EVENTS,
  DURATION_BANDS,
  START_FAILURES,
  MAKE_KINDS,
  ERROR_CODES,
  cleanValue,
  cleanEvent,
  cleanSupers,
  durationBand,
};
