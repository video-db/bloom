// Help ▸ Export Diagnostics…: asks where to save the zip, writes it, and shows it in Finder.
// What goes in is listed in the README inside (diagnostics.js); recordings appear by id and
// stage only, and the account by its state only.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CHOICES } = require('./prefs');
const { collectReport, newReportId, zip } = require('./diagnostics');

function sdkFacts() {
  try {
    // The SDK does not export its package.json; it sits beside its dist folder.
    const pkg = JSON.parse(
      fs.readFileSync(
        path.join(path.dirname(require.resolve('videodb-capture')), '..', 'package.json'),
        'utf8',
      ),
    );
    return {
      sdk: pkg.version || null,
      capture: pkg.binaryConfig?.platformVersions?.[`${process.platform}-${process.arch}`] ||
        pkg.binaryConfig?.version ||
        null,
    };
  } catch {
    return { sdk: null, capture: null };
  }
}

const FLAGS = [
  'onboardingComplete', 'bloomChecked', 'floatingControl', 'startChime', 'controlsInRecording',
  'camMirror', 'openAtLogin', 'defaultMic', 'autoTranscribe', 'defaultSystemAudio', 'defaultCamera',
  'askPurpose', 'autoSilences', 'autoFiller', 'autoChapters', 'autoCaptions', 'notifyLinkReady',
  'notifyMeetingEnded', 'shareUsage',
];

function diagnosticSettings(prefs) {
  const settings = {};
  for (const key of FLAGS)
    if (typeof prefs[key] === 'boolean') settings[key] = prefs[key];
  for (const key of ['appearance', 'recordingQuality', 'whenFinished', 'camSize', 'camShape', 'nudgeMinutes', 'practiceTips'])
    if (CHOICES[key].includes(prefs[key])) settings[key] = prefs[key];

  for (const key of ['speakerNotes', 'practiceGoal']) {
    if (typeof prefs[key] !== 'string') continue;
    const size = prefs[key].length;
    settings[key] = {
      present: size > 0,
      length: size === 0 ? '0' : size <= 40 ? '1-40' : size <= 200 ? '41-200' : '>200',
    };
  }
  return settings;
}

// Everything here is a version, a state or a choice: never a key, a title, a device's, window's
// or collection's name, an account's name or address, or a path. Each value is checked against
// the shape it should have, so a name that reached one of these fields by mistake is left out.
const WORD = /^[a-z][a-z0-9_-]{0,39}$/; // a state or choice as the engine names it: 'signed-in', 'ready'
const ID = /^[A-Za-z0-9_-]{1,80}$/; // a recording's own id, local or VideoDB's
const ENVIRONMENTS = ['VideoDB production'];
const word = (value) => (typeof value === 'string' && WORD.test(value) ? value : null);

function permissionFacts(permissions) {
  if (!permissions || typeof permissions !== 'object') return null;
  const out = {};
  for (const [key, value] of Object.entries(permissions))
    if (/^[A-Za-z]{1,20}$/.test(key) && typeof value === 'boolean') out[key] = value;
  return out;
}

function reportFacts({ state = {}, prefs = {}, version = '' }) {
  return {
    app: { name: 'Record.md', version, ...sdkFacts() },
    system: {
      platform: process.platform,
      release: os.release(),
      arch: process.arch,
      electron: process.versions.electron || null,
      node: process.versions.node,
    },
    environment: ENVIRONMENTS.includes(state.environment) ? state.environment : null,
    account: {
      status: word(state.account?.status),
      method: word(state.account?.method),
    },
    recorder: { status: word(state.recorder?.status) },
    permissions: permissionFacts(state.permissions),
    phase: word(state.phase),
    settings: diagnosticSettings(prefs),
    recordings: (state.recordings || []).slice(0, 20).map((r) => ({
      id: typeof r.id === 'string' && ID.test(r.id) ? r.id : null,
      status: word(r.status),
      stage: word(r.jobStage || r.stage),
      duration: Number.isFinite(r.duration) ? r.duration : null,
      createdAt: Number.isFinite(r.createdAt) ? new Date(r.createdAt).toISOString() : null,
      processed: !!r.videoId,
    })),
  };
}

function writeDiagnostics(file, { logDir, state, prefs, version, now = new Date() }) {
  const id = newReportId(now);
  const files = collectReport(id, {
    facts: reportFacts({ state, prefs, version }),
    logDir,
    now,
  });
  fs.writeFileSync(file, zip(files, now), { mode: 0o600 });
  return id;
}

async function exportDiagnostics({ dialog, shell, window, logDir, state, prefs, version, log }) {
  const day = new Date().toISOString().slice(0, 10);
  const choice = await dialog.showSaveDialog(window, {
    title: 'Export Diagnostics',
    defaultPath: path.join(os.homedir(), 'Desktop', `Record.md diagnostics ${day}.zip`),
    filters: [{ name: 'Zip archive', extensions: ['zip'] }],
  });
  if (choice.canceled || !choice.filePath) return null;
  const id = writeDiagnostics(choice.filePath, { logDir, state, prefs, version });
  log?.('info', 'diagnostics exported', { report: id });
  shell.showItemInFolder(choice.filePath);
  return id;
}

module.exports = { exportDiagnostics, writeDiagnostics, reportFacts };
