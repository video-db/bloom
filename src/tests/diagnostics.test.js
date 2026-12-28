const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLogger, listLogFiles } = require('../main/log-files');
const { collectReport, redact, unzip } = require('../main/diagnostics');
const { hookConsole } = require('../main/console-log');
const { createPrefs, DEFAULTS } = require('../main/prefs');
const { writeDiagnostics, reportFacts } = require('../main/export-diagnostics');

const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-diag-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('the log keeps one private file a day and starts a new one the next day', (t) => {
  const dir = temp(t);
  let now = new Date('2026-11-26T10:00:00');
  const log = createLogger(path.join(dir, 'record.md.log'), { fields: { v: '2.4.0', run: 'r1' }, now: () => now });
  log('info', 'first');
  now = new Date('2026-11-27T09:00:00');
  log('warn', 'second', { count: 2 });
  const names = listLogFiles(dir).map((f) => f.name);
  assert.deepEqual(names, ['record.md.log', 'record.md-2026-11-26.log']);
  const line = JSON.parse(fs.readFileSync(path.join(dir, 'record.md.log'), 'utf8'));
  assert.equal(line.msg, 'second');
  assert.equal(line.v, '2.4.0');
  assert.equal(line.count, 2);
  assert.equal(fs.statSync(path.join(dir, 'record.md.log')).mode & 0o777, 0o600);
});

test('keys, tokens, signed links and email addresses never reach a report', () => {
  const out = redact(
    'apiKey=sk-abcdefghijklmnop "token": "secret-value" Bearer abcdefghijkl https://s3.example/v.mp4?X-Amz-Signature=abc person@example.com /Users/someone/x',
    '/Users/someone',
  );
  for (const leak of ['sk-abcdefghijklmnop', 'secret-value', 'abcdefghijkl', 'X-Amz-Signature', 'person@example.com', '/Users/someone'])
    assert(!out.includes(leak), leak);
  assert(out.includes('https://s3.example/v.mp4?[query redacted]'));
  assert(out.includes('~/x'));
});

test('what main prints goes to the log, redacted, labelled and rate limited', () => {
  const lines = [];
  const target = { log() {}, info() {}, warn() {}, error() {} };
  let clock = 0;
  hookConsole((level, msg, extra) => lines.push({ level, msg, ...extra }), {
    perMin: 4,
    now: () => clock,
    target,
  });
  target.error('[Capture Binary]: Capture v0.3.6');
  target.log('[Capture Binary]: ERROR stream stalled');
  target.log('[update] apiKey=sk-abcdefghijklmnop');
  target.warn('plain');
  target.log('dropped');
  clock = 61000;
  target.log('after');
  assert.deepEqual(
    lines.map((l) => [l.level, l.msg]),
    [['info', 'capture'], ['error', 'capture'], ['info', 'update'], ['warn', 'app'], ['warn', 'log lines skipped'], ['info', 'app']],
  );
  assert(!lines[2].line.includes('sk-abcdefghijklmnop'));
});

test('the diagnostics zip holds a README, the facts and recent logs, and nothing secret', (t) => {
  const dir = temp(t);
  const logDir = path.join(dir, 'logs');
  const log = createLogger(path.join(logDir, 'record.md.log'));
  log('info', 'signed in', { line: 'token=synthetic-console-token' });
  const file = path.join(dir, 'report.zip');
  const id = writeDiagnostics(file, {
    logDir,
    version: '2.4.0',
    prefs: { defaultMic: true, appearance: 'system', note: 'x'.repeat(100) },
    state: {
      environment: 'VideoDB development',
      account: { status: 'signed-in', method: 'token', label: 'VideoDB account' },
      permissions: { screen: true, mic: false },
      recordings: [{ id: 'rec-1', title: 'Board meeting secrets', status: 'ready', duration: 12, videoId: 'm-1', createdAt: 0 }],
    },
  });
  assert.match(id, /^RM-\d{6}-[A-Z0-9]{4}$/);
  const files = unzip(fs.readFileSync(file));
  assert.deepEqual(Object.keys(files).sort(), ['README.txt', 'logs/record.md.log', 'report.json']);
  const report = JSON.parse(files['report.json']);
  assert.equal(report.app.version, '2.4.0');
  assert.deepEqual(report.account, { status: 'signed-in', method: 'token' });
  assert.equal(report.recordings[0].processed, true);
  assert.equal(report.settings.note, undefined, 'long free text is left out');
  const all = Object.values(files).map(String).join('\n');
  assert(!all.includes('Board meeting secrets'));
  assert(!all.includes('synthetic-console-token'));
});

test('exported diagnostics exclude recording content, short user text, device labels and paths', (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'report.zip');
  const logDir = path.join(dir, 'logs');
  DEFAULTS.futureText = '';
  t.after(() => { delete DEFAULTS.futureText; });
  const prefs = createPrefs();
  assert(prefs.set('futureText', 'future-marker'));
  assert.equal(prefs.all().futureText, 'future-marker');
  assert(prefs.set('speakerNotes', 'notes-marker'));
  assert(prefs.set('practiceGoal', 'goal-marker'));
  assert(prefs.set('lastDisplay', { id: 'display:1', name: 'display-marker' }));
  assert(prefs.set('camDevice', 'camera-marker'));
  const log = createLogger(path.join(logDir, 'record.md.log'));
  const target = { log() {}, info() {}, warn() {}, error() {} };
  hookConsole(log, { target });
  target.log('[Capture Binary]: ready');
  log('info', 'opened', { line: path.join(os.homedir(), 'sample.log') });
  writeDiagnostics(file, {
    logDir,
    prefs: prefs.all(),
    state: {
      windows: { list: [{ title: 'window-marker' }] },
      channels: { mics: [{ id: 'mic:1', name: 'mic-marker' }] },
      recordings: [{
        id: 'rec-1', title: 'title-marker', transcript: 'transcript-marker',
        status: 'ready', duration: 12, createdAt: 0, videoId: 'video-1',
        path: path.join(dir, 'path-marker.mp4'),
      }],
    },
  });
  const files = unzip(fs.readFileSync(file));
  assert.deepEqual(Object.keys(files).sort(), ['README.txt', 'logs/record.md.log', 'report.json']);
  const report = JSON.parse(files['report.json']);
  assert.deepEqual(report.recordings, [{
    id: 'rec-1', status: 'ready', stage: null, duration: 12,
    createdAt: new Date(0).toISOString(), processed: true,
  }]);
  assert.deepEqual(Object.keys(report.settings).sort(), [
    'onboardingComplete', 'bloomChecked', 'floatingControl', 'startChime', 'controlsInRecording',
    'camMirror', 'openAtLogin', 'defaultMic', 'autoTranscribe', 'defaultSystemAudio', 'defaultCamera',
    'askPurpose', 'autoSilences', 'autoFiller', 'autoChapters', 'autoCaptions', 'notifyLinkReady',
    'notifyMeetingEnded', 'shareUsage', 'appearance', 'recordingQuality', 'whenFinished', 'camSize', 'camShape',
    'nudgeMinutes', 'practiceTips', 'speakerNotes', 'practiceGoal',
  ].sort());
  assert.equal(report.settings.defaultMic, true);
  const capture = JSON.parse(String(files['logs/record.md.log']).split('\n')[0]);
  assert.equal(capture.msg, 'capture');
  assert.equal(capture.state, 'ready');
  for (const [name, bytes] of Object.entries(files)) {
    assert(!String(bytes).includes('futureText'), name);
    assert(!String(bytes).includes('-marker'), name);
  }
});

test('settings accept only known choices and flags, and report free text by length', () => {
  const { settings } = reportFacts({ prefs: {
    appearance: 'system', nudgeMinutes: 30, defaultMic: false,
    camSize: 'invalid', practiceTips: 'private', autoFiller: 'yes', lastVersion: 'custom',
    futureFlag: true, futureNumber: 1,
  } });
  assert.deepEqual(settings, { appearance: 'system', nudgeMinutes: 30, defaultMic: false });
  for (const [size, length] of [[0, '0'], [1, '1-40'], [40, '1-40'], [41, '41-200'], [200, '41-200'], [201, '>200']]) {
    const text = 'x'.repeat(size);
    const summary = { present: size > 0, length };
    assert.deepEqual(reportFacts({ prefs: { speakerNotes: text, practiceGoal: text } }).settings,
      { speakerNotes: summary, practiceGoal: summary });
  }
});

test('exported logs retain recorder facts without free text or path components', (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'report.zip');
  const logDir = path.join(dir, 'logs');
  const current = path.join(logDir, 'record.md.log');
  const log = createLogger(current, { fields: { v: '3.1.0', run: '1234abcd' } });
  const target = { log() {}, info() {}, warn() {}, error() {} };
  hookConsole(log, { target });
  target.error('[Capture Binary]:', {
    event: 'processing-failed', code: 'UPLOAD_FAILED', state: 'failed', version: '0.3.7',
    title: 'TitleMarker', window: 'WindowMarker', device: 'MicMarker',
    message: 'ERROR NoteMarker code=PRIVATE_MARKER', path: '~/Documents/Home Marker.mov',
  });
  target.log('[Capture Binary Debug]: ready DeviceMarker');
  target.warn('VideoDB Capture: Process error: C:\\Folder Marker\\FileMarker.mov');
  target.error('Last errors: ReplayMarker');
  target.log('[Capture Binary]: Capture v0.3.7');
  target.log('[engine] phase recording -> saving');
  log('error', 'capture', {
    errorCode: 'TARGET_NOT_FOUND', line: 'WindowMarker', details: { name: 'DisplayMarker' },
  });
  for (const value of ['~/HomeMarker', '/tmp/Absolute Marker.mov', '\\\\server\\share\\ShareMarker',
    path.join(os.homedir(), 'LocalMarker'), 'C:\\Folder Marker\\FileMarker.mov']) {
    log('warn', 'app', { error: value });
  }
  target.log('[Capture Binary]: ERROR event=recording-failed code=DISK_FULL state=failed title=Marker code=PRIVATE_MARKER');
  target.warn('[record] the recorder refused to start: TARGET_NOT_FOUND WindowMarker');
  target.log('VideoDB Capture: Process exited with code 7, signal Marker');
  fs.appendFileSync(current, 'broken { TruncatedMarker\n');
  const original = fs.readFileSync(current, 'utf8');
  assert.match(original, /TitleMarker/);
  writeDiagnostics(file, { logDir });
  assert.equal(fs.readFileSync(current, 'utf8'), original);
  const files = unzip(fs.readFileSync(file));
  for (const [name, bytes] of Object.entries(files))
    assert.doesNotMatch(String(bytes), /marker|server\\\\share|Documents/i, name);
  const rows = String(files['logs/record.md.log']).trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows[0], {
    at: JSON.parse(original.split('\n')[0]).at, level: 'error', msg: 'capture',
    v: '3.1.0', run: '1234abcd', event: 'processing-failed', code: 'UPLOAD_FAILED',
    state: 'failed', version: '0.3.7', line: '[path redacted]',
  });
  assert.equal(rows[4].version, '0.3.7');
  assert.equal(rows[5].state, 'saving');
  assert.equal(rows[6].errorCode, 'TARGET_NOT_FOUND');
  for (const row of rows.slice(7, 12)) assert.equal(row.line, '[path redacted]');
  assert.equal(rows[12].event, 'recording-failed');
  assert.equal(rows[12].code, 'DISK_FULL');
  assert.equal(rows[12].state, 'failed');
  assert.equal(rows[13].code, 'TARGET_NOT_FOUND');
  assert.equal(rows[14].code, 7);
  assert.deepEqual(rows[15], { line: '[text redacted]' });
});

test('extra logs omit the original filename and unstructured output', (t) => {
  const file = path.join(temp(t), 'DeviceMarker.log');
  fs.writeFileSync(file, 'TitleMarker /tmp/FolderMarker/file.mov');
  const files = collectReport('test', { extraLogs: [file] });
  assert.deepEqual(Object.keys(files).sort(), ['README.txt', 'logs/extra-1.log', 'report.json']);
  assert.deepEqual(JSON.parse(files['logs/extra-1.log']), { line: '[path redacted]' });
});

test('report facts never carry a title, a key or a window name', () => {
  const facts = reportFacts({
    state: { recordings: [{ id: 'r', title: 'Secret', windowTitle: 'Mail' }], sources: { window: 'Mail' } },
  });
  assert(!JSON.stringify(facts).includes('Secret'));
  assert(!JSON.stringify(facts).includes('Mail'));
});

test('a JWT, an mcp- key, an x-access-token header and the console sign-in answer never reach a report', () => {
  const jwt = [{ alg: 'test-only' }, { sub: 'sample-user' }, 'sample-signature']
    .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
    .join('.');
  const out = redact(
    [
      `id ${jwt}`,
      'key mcp-abcdefghijklmnop',
      'x-access-token: consoletokenvalue123',
      '{"access_token":"console-access-1234","refresh_token":"console-refresh-5678","videodb_api_key":"vdb-key-abcdef"}',
      'videodb_api_key=vdb-key-ghijkl&state=x',
    ].join('\n'),
    '/Users/someone',
  );
  assert(out.includes('[jwt redacted]'));
  for (const leak of [jwt, 'mcp-abcdefghijklmnop', 'consoletokenvalue123', 'console-access-1234', 'console-refresh-5678', 'vdb-key-abcdef', 'vdb-key-ghijkl'])
    assert(!out.includes(leak), leak);
});

test('the diagnostics zip names no device, window, collection, account or home folder in any field', (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'report.zip');
  const logDir = path.join(dir, 'logs');
  const home = os.homedir();
  // Synthetic names only, each with a marker the zip is searched for.
  const email = ['synthetic.person-marker', 'example.com'].join('@');
  const named = (what) => `Synthetic ${what} name-marker`;
  const log = createLogger(path.join(logDir, 'record.md.log'));
  log('info', 'record', { mic: named('mic'), display: named('display'), window: named('window'), user: email });
  const prefs = createPrefs();
  assert(prefs.set('lastDisplay', { id: 'display:1', name: named('display') }));
  assert(prefs.set('camDevice', named('camera')));
  writeDiagnostics(file, {
    logDir,
    version: '3.1.0',
    prefs: prefs.all(),
    state: {
      // Each field the report keeps, given a name or a path instead of a state.
      environment: named('workspace'),
      account: { status: named('account'), method: email, label: named('account'), email },
      recorder: { status: path.join(home, 'name-marker'), message: named('recorder') },
      permissions: { screen: true, mic: named('mic'), [named('key')]: true },
      phase: named('phase'),
      sources: { screen: 'display:1', microphone: named('mic'), window: 'w-1' },
      channels: {
        displays: [{ id: 'display:1', name: named('display') }],
        mics: [{ id: 'mic:1', name: named('mic') }],
        systemAudio: [{ id: 'sys', name: named('speaker') }],
      },
      windows: { supported: true, list: [{ id: 'w-1', app: named('app'), title: named('window') }] },
      collections: [{ id: 'c-1', name: named('collection') }],
      browsing: { id: 'c-1', name: named('collection'), recordings: [] },
      recordings: [
        { id: 'local-1', title: named('title'), status: 'ready', jobStage: 'complete', duration: 3, createdAt: 0, videoId: 'm-1' },
        { id: path.join(home, 'Movies', 'name-marker.mp4'), status: named('status'), jobStage: email, duration: 4 },
      ],
    },
  });
  const files = unzip(fs.readFileSync(file));
  const report = JSON.parse(files['report.json']);
  assert.equal(report.environment, null);
  assert.deepEqual(report.account, { status: null, method: null });
  assert.deepEqual(report.recorder, { status: null });
  assert.deepEqual(report.permissions, { screen: true });
  assert.equal(report.phase, null);
  assert.deepEqual(report.recordings.map((r) => [r.id, r.status, r.stage]), [
    ['local-1', 'ready', 'complete'],
    [null, null, null],
  ]);
  for (const [name, bytes] of Object.entries(files)) {
    const text = String(bytes);
    assert.doesNotMatch(text, /marker|Synthetic|example\.com/i, name);
    assert(!text.includes(home) && !text.includes(JSON.stringify(home).slice(1, -1)), name);
  }
});

// Each [home, text, expected]: the forms a path takes in a log, whatever computer the tests run on.
const USERS = 'Users';
const HOMES = {
  'Windows, plain': [`C:\\${USERS}\\Example`, `path C:\\${USERS}\\Example\\x`, 'path ~\\x'],
  'Windows, in JSON': [`C:\\${USERS}\\Example`, JSON.stringify({ link: `C:\\${USERS}\\Example\\x.lnk` }), '{"link":"~\\\\x.lnk"}'],
  'Windows, the folder alone in JSON': [`C:\\${USERS}\\Example`, JSON.stringify({ cwd: `C:\\${USERS}\\Example` }), '{"cwd":"~"}'],
  'Windows, forward slashes': [`C:\\${USERS}\\Example`, `C:/${USERS}/Example/x`, '~/x'],
  'Windows, a file link': [`C:\\${USERS}\\Example`, `at file:///C:/${USERS}/Example/x.js:1:2`, 'at file:///~/x.js:1:2'],
  'Windows, another case': [`C:\\${USERS}\\Example`, `c:\\${USERS.toLowerCase()}\\EXAMPLE\\x`, '~\\x'],
  'Windows, an accent': [`C:\\${USERS}\\Zoé`, JSON.stringify({ a: `C:\\${USERS}\\Zoé\\x`, c: `file:///C:/${USERS}/Zo%C3%A9/x` }), '{"a":"~\\\\x","c":"file:///~/x"}'],
  'Windows, the short name': [`C:\\${USERS}\\Example Person`, JSON.stringify({ tmp: `C:\\${USERS}\\EXAMPL~1\\AppData` }), '{"tmp":"~\\\\AppData"}'],
  'Windows, a longer name': [`C:\\${USERS}\\Ann`, JSON.stringify({ a: `C:\\${USERS}\\Ann\\x`, b: `C:\\${USERS}\\Anna\\x` }), `{"a":"~\\\\x","b":"C:\\\\${USERS}\\\\Anna\\\\x"}`],
  'macOS, a longer name': [`/${USERS}/ann`, `/${USERS}/ann/x /${USERS}/anna/x '/${USERS}/ann'`, `~/x /${USERS}/anna/x '~'`],
  'Linux, percent-encoded': ['/home/example', encodeURIComponent('/home/example/x'), '~%2Fx'],
};
for (const [name, [home, text, expected]] of Object.entries(HOMES))
  test(`the home folder is ~ in a report: ${name}`, () => assert.equal(redact(text, home), expected));

test('without a home folder nothing is taken for one', () => {
  for (const none of ['', '/', null]) assert.equal(redact('/usr/lib and C:\\x', none), '/usr/lib and C:\\x');
});
