// What usage data may say: every event and property Record.md can send, each value from a fixed
// list or a narrow pattern. Anything else is dropped before it is queued and again before it is
// sent (analytics.js), so no title, transcript, name, email, path, link or device name can get
// through, whatever a caller passes. Adding an event or a value means adding it here, to the
// guide (docs/guide.md, Usage data) and to the copy that brings these events into VideoDB's
// own analytics.
const bool = { type: 'bool' };
const oneOf = (...values) => ({ type: 'enum', values });
const listOf = (...values) => ({ type: 'list', values });

// Every value here is one that the copy bringing these events into VideoDB's own analytics lists
// for the same event and property, the start sources and share methods below included; that copy
// lists a few more Record.md does not send yet, and drops any value it does not list. So a value
// is added there before a release sends it here.

// How long a recording ran, in bands, never to the second.
const DURATION_BANDS = ['under_1m', '1_5m', '5_15m', '15_30m', '30_60m', 'over_60m'];
// Where a recording was started: the recorder bar (floating or docked in the main window), the
// tray panel, the record shortcut (or its command line), a re-recorded part of a recording, an
// AI Assist take, or setup's first recording.
const START_SOURCES = ['bar', 'panel', 'shortcut', 'take', 'practice', 'onboarding', 'other'];
const START_FAILURES = ['permission', 'plan_limit', 'insufficient_credit', 'recorder_busy', 'no_mic', 'network', 'other'];
// user: Stop, Discard or Start over (the bar, the panel, the shortcut, a reminder). slept: a long
// sleep stopped it. quit: Record.md was quit, or the system ended it. failed: the recorder
// stopped unexpectedly. other: the recorder ended it by itself.
const STOP_REASONS = ['user', 'slept', 'quit', 'failed', 'other'];
const FAIL_REASONS = ['capture', 'upload', 'processing', 'other'];
// What a version made in Make changes: the Make card's switches and its edits. look: the crop
// and the frame.
const MAKE_KINDS = ['cut', 'trim', 'silences', 'captions', 'title', 'end_card', 'look', 'zoom', 'hide'];
const TURN_KINDS = ['guide', 'bug', 'pr', 'message', 'agent'];
const RESULTS = ['success', 'failure', 'cancelled'];
// available: a newer version was found and is downloading; ready: downloaded and checked;
// installed: this launch runs it; failure: a check or an install that did not work.
const UPDATE_RESULTS = ['available', 'ready', 'installed', 'failure'];
// app: Record.md itself (a window or helper process that went away, a run that did not end
// cleanly); capture: the recorder stopped unexpectedly.
const ERROR_AREAS = ['capture', 'app', 'other'];
const ERROR_CODES = ['crash', 'other'];
const SIGN_IN_REASONS = ['cancelled', 'expired', 'timeout', 'refused', 'network', 'other'];

const EVENTS = Object.freeze({
  app_installed: {}, // the first launch of all on this computer
  app_opened: {},
  sign_in: { result: oneOf(...RESULTS), reason: oneOf(...SIGN_IN_REASONS) },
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
  recording_ready: {},
  recording_failed: { reason: oneOf(...FAIL_REASONS) },
  make_version: { kinds: listOf(...MAKE_KINDS), result: oneOf(...RESULTS) },
  agent_plan: { result: oneOf('ready', 'failure') },
  turn_into: { kind: oneOf(...TURN_KINDS), result: oneOf(...RESULTS) },
  ask_ai: { app: oneOf('claude', 'chatgpt') },
  // copy_link: Copy link; version_link: a version's link; auto_copy: copied by itself when ready
  // (Settings › When a recording finishes); copy_for_ai: Copy for AI; open: the recording opened
  // from the corner card.
  share: { method: oneOf('copy_link', 'version_link', 'auto_copy', 'copy_for_ai', 'open') },
  recording_deleted: {},
  recording_discarded: {},
  update: { result: oneOf(...UPDATE_RESULTS) },
  error: { area: oneOf(...ERROR_AREAS), code: oneOf(...ERROR_CODES) },
});

// Sent while signed out, without a user: the install, the opening, and how a sign-in went (the
// way into the app). Everything else needs a signed-in account.
const SIGNED_OUT_EVENTS = new Set(['app_installed', 'app_opened', 'sign_in']);

// In every signed-in event's properties. The version, the system, its version and the processor
// go in Amplitude's own fields (app_version, os_name, os_version, device_model); the account's
// key and whether it is one of VideoDB's team are worked out from the user ID on VideoDB's side.
const SUPER_PROPERTIES = Object.freeze({
  plan: oneOf('free', 'pro', 'unknown'),
});

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/; // a release: VideoDB's copy takes no other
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
  if (!Number.isFinite(s) || s < 60) return 'under_1m';
  if (s < 300) return '1_5m';
  if (s < 900) return '5_15m';
  if (s < 1800) return '15_30m';
  if (s < 3600) return '30_60m';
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
  VERSION,
  OS_VERSION,
  cleanValue,
  cleanEvent,
  cleanSupers,
  durationBand,
};
