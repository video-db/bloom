// Export only known fields. Native output can be arbitrary prose, truncated JSON,
// or several earlier errors replayed together by the SDK.
const SOURCES = new Set([
  'capture', 'capture sdk', 'app', 'engine', 'record', 'update', 'agent', 'practice',
  'transcript', 'discarded', 'take', 'turn-into', 'record.md started', 'log lines skipped',
  'screen recording entry cleared', 'screen recording entry could not be cleared',
  'diagnostics exported', 'diagnostics export failed',
]);
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
const STATE = /^(?:idle|starting|authorizing|recording|paused|stopping|stopped|saving|finished|finalizing|ready|uploading|uploaded|processing|complete|failed|needs_recovery|reconciliation_required|discarding|discarded)$/;
const CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const EVENT = /^(?:local-)?(?:recording|processing|session|device|window|capture|upload)[-_](?:started|stopped|ready|live|complete|failed|progress|notice|changed|error|relay-failed|token-error|token-needed)$/;

const FIELDS = {
  event: EVENT, code: CODE, errorCode: CODE, version: VERSION,
  state: STATE, stage: STATE, status: STATE,
};

function isLogCode(code) {
  return Number.isSafeInteger(code) || (typeof code === 'string' && CODE.test(code));
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function facts(out, data) {
  if (!data || typeof data !== 'object') return;
  for (const [key, pattern] of Object.entries(FIELDS)) {
    if (typeof data[key] === 'string' && pattern.test(data[key])) out[key] = data[key];
  }
  if (Number.isSafeInteger(data.code)) out.code = data.code;
}

function consoleFacts(out, line) {
  const binary = /^\[Capture Binary(?: Debug)?\]:\s*(.*)$/.exec(line);
  if (binary) {
    const body = binary[1];
    if (body.startsWith('{')) {
      facts(out, parse(body));
      return;
    }
    if (STATE.test(body)) out.state = body;
    // Stop at the first unknown field. Never mine a title or message for codes.
    for (const field of body.replace(/^(?:INFO|WARN|ERROR|DEBUG) /, '').split(' ')) {
      const match = /^(\w+)=(\S+)$/.exec(field);
      if (!match || !Object.hasOwn(FIELDS, match[1]) || !FIELDS[match[1]].test(match[2])) break;
      out[match[1]] = match[2];
    }
    const version = /^Capture v(\d+\.\d+\.\d+)\b/.exec(body);
    if (version) out.version = version[1];
    return;
  }
  const phase = /^\[engine\] phase (\w+) -> (\w+)$/.exec(line);
  if (phase && STATE.test(phase[1]) && STATE.test(phase[2])) {
    out.previousState = phase[1];
    out.state = phase[2];
  }
  const refused = /^\[record\] the recorder refused (?:to start|a practice take): (\S+)/.exec(line);
  if (refused && CODE.test(refused[1])) out.code = refused[1];
  const exit = /^VideoDB Capture: Process exited with code (\d+),/.exec(line);
  if (exit) out.code = Number(exit[1]);
}

function exportLine(raw) {
  const row = parse(raw);
  const out = {};
  if (row && typeof row === 'object') {
    if (typeof row.at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(row.at)) out.at = row.at;
    if (['debug', 'info', 'warn', 'error'].includes(row.level)) out.level = row.level;
    if (SOURCES.has(row.msg)) out.msg = row.msg;
    if (typeof row.v === 'string' && VERSION.test(row.v)) out.v = row.v;
    if (typeof row.run === 'string' && /^[a-f0-9]{8}$/.test(row.run)) out.run = row.run;
    if (['darwin', 'linux', 'win32'].includes(row.platform)) out.platform = row.platform;
    if (['arm64', 'x64'].includes(row.arch)) out.arch = row.arch;
    if (typeof row.packaged === 'boolean') out.packaged = row.packaged;
    if (Number.isSafeInteger(row.count)) out.count = row.count;
    facts(out, row);
    if (typeof row.line === 'string') consoleFacts(out, row.line);
  }
  // Never copy a path fragment, even when it contains spaces or escaped separators.
  if (/\/|\\\\/.test(raw) || (!row && raw.includes('\\'))) out.line = '[path redacted]';
  else if (row?.line || row?.error || !Object.keys(out).length) out.line = '[text redacted]';
  return JSON.stringify(out);
}

function exportLog(text) {
  return text.replace(/[^\r\n]+/g, exportLine);
}

module.exports = { exportLog, isLogCode };
