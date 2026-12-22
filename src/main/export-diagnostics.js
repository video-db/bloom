// Help ▸ Export Diagnostics…: asks where to save the zip, writes it, and shows it in Finder.
// What goes in is listed in the README inside (diagnostics.js); recordings appear by id and
// stage only, and the account by its state only.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULTS, CHOICES } = require('./prefs');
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
  'notifyMeetingEnded',
];

function diagnosticSettings(prefs) {
  const settings = {};
  for (const key of FLAGS)
    if (typeof prefs[key] === 'boolean') settings[key] = prefs[key];
  for (const key of ['appearance', 'recordingQuality', 'whenFinished', 'camSize', 'camShape', 'nudgeMinutes', 'practiceTips'])
    if (CHOICES[key].includes(prefs[key])) settings[key] = prefs[key];

  // New free-text preferences get only a length bucket. Skip device IDs and version metadata.
  for (const [key, initial] of Object.entries(DEFAULTS)) {
    if (typeof initial !== 'string' || Object.hasOwn(CHOICES, key) || key === 'camDevice' || key === 'lastVersion') continue;
    if (typeof prefs[key] !== 'string') continue;
    const size = prefs[key].length;
    settings[key] = {
      present: size > 0,
      length: size === 0 ? '0' : size <= 40 ? '1-40' : size <= 200 ? '41-200' : '>200',
    };
  }
  return settings;
}

// Everything here is a version, a state or a choice: never a key, a title or a window name.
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
    environment: state.environment || null,
    account: {
      status: state.account?.status || null,
      method: state.account?.method || null,
    },
    recorder: { status: state.recorder?.status || null },
    permissions: state.permissions || null,
    phase: state.phase || null,
    settings: diagnosticSettings(prefs),
    recordings: (state.recordings || []).slice(0, 20).map((r) => ({
      id: r.id,
      status: r.status || null,
      stage: r.jobStage || r.stage || null,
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
