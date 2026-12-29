// Record.md updates itself. It reads a signed feed, downloads and checks a newer version in the
// background, and puts it in place only when Record.md is not in use, or when the person next
// quits. Nothing is shown and nothing waits on it; anything that goes wrong is tried again
// later. Apple's updater is not used: it refuses builds that are not signed by Apple.
const crypto = require('node:crypto');
// Electron's own fs treats an app.asar inside the downloaded app as a folder and cannot
// delete or copy it; its original-fs sees plain files. Plain Node (the tests) has only fs.
const fs = (() => {
  try {
    return require('original-fs');
  } catch {
    return require('node:fs');
  }
})();
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const { PUBLIC_KEY } = require('./update-key');
const SIGNERS = require('./update-signers');
const { canSignOut, CAPTURING_PHASES } = require('../engine');

const MAC_FEED_PLATFORM = 'darwin-2';
const FEED_BASE = 'https://artifacts.videodb.io/record.md';
const FEED_URL = `${FEED_BASE}/latest-mac.json`;
const LINUX_FEED_URL = `${FEED_BASE}/latest-linux.json`;
const WIN_FEED_URL = `${FEED_BASE}/latest-win.json`;
// Beside Record.md.exe when the per-user installer put Record.md there (not a copy run from elsewhere).
const WIN_UNINSTALLER = 'Uninstall Record.md.exe';
// Linux: the package's root-owned helper (build/linux/install-update), in /opt/Record.md/resources.
const LINUX_HELPER = path.join('resources', 'install-update');
const LINUX_PACKAGE = 'record-md';
const BUNDLE_ID = SIGNERS.bundleId;
const FIRST_CHECK_MS = 3 * 60 * 1000;
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
const IDLE_POLL_MS = 60 * 1000;
const MAX_FAILURES = 2; // a version that fails to go in this often is left for a newer one
const MAX_SIZE = 800 * 1024 * 1024;
const MAX_STEPS = 16;
// A step that failed twice is tried again a day later: the release after it may need what only
// the step brings (a signer or key), so going straight to the newest would fail as well.
const STEP_RETRY_MS = 24 * 60 * 60 * 1000;
// Windows: how long the installer's waiter gives Record.md to be running again after a restart
// it asked for, and how long an attempt with no result yet may still have its waiter running.
const WIN_REOPEN_SECONDS = 60;
const WIN_WAITER_GRACE_MS = 15 * 60 * 1000;
const VERSION = /^\d+\.\d+\.\d+$/;

// Swaps the new app in once Record.md has exited, keeping the old one until that has worked
// and putting it back if it has not. Paths arrive as arguments, never inside the script.
const INSTALL_SCRIPT = `#!/bin/sh
PID="$1"; APP="$2"; NEW="$3"; OLD="$4"; RELAUNCH="$5"; RESULT="$6"
i=0
while kill -0 "$PID" 2>/dev/null; do
  sleep 0.5; i=$((i + 1))
  if [ "$i" -gt 600 ]; then echo "timeout" > "$RESULT"; exit 1; fi
done
reopen() { if [ "$RELAUNCH" = "1" ]; then /usr/bin/open -g "$APP"; fi; }
rm -rf "$OLD"
if ! mv "$APP" "$OLD"; then echo "move-old-failed" > "$RESULT"; reopen; exit 1; fi
if ! mv "$NEW" "$APP"; then
  rm -rf "$APP"; mv "$OLD" "$APP"; echo "move-new-failed" > "$RESULT"; reopen; exit 1
fi
echo "installed" > "$RESULT"
reopen
exit 0
`;

// Linux, ported from Call.md 2.0: once Record.md has exited, pkexec runs the package's helper as root
// (the system asks for the password) with the package and the signed feed it came from; the helper
// checks the feed's signature itself. Record.md opens again when asked, the new version or, when the
// install did not happen, the old one.
const LINUX_INSTALL_SCRIPT = `#!/bin/sh
PID="$1"; PKEXEC="$2"; HELPER="$3"; DEB="$4"; FEED="$5"; APP="$6"; RELAUNCH="$7"; RESULT="$8"
i=0
while kill -0 "$PID" 2>/dev/null; do
  sleep 0.5; i=$((i + 1))
  if [ "$i" -gt 600 ]; then echo "timeout" > "$RESULT"; exit 1; fi
done
"$PKEXEC" "$HELPER" "$DEB" "$FEED"
code=$?
case "$code" in
  0) echo "installed" > "$RESULT" ;;
  126|127) echo "cancelled" > "$RESULT" ;;
  *) echo "failed-$code" > "$RESULT" ;;
esac
if [ "$RELAUNCH" = "1" ]; then nohup "$APP" >/dev/null 2>&1 & fi
exit 0
`;

// Windows: waits for the silent installer and writes what it did, so a failed install no longer
// leaves Record.md closed. The installer itself waits for Record.md to close. When a restart was
// asked for and the installer failed, or Record.md is not running again in time, the installed
// Record.md is opened (the previous version when the install failed). Paths arrive in the
// environment, never inside the script or through cmd's argument parsing. The decisions are
// windowsOutcome's, below. cmd, not PowerShell: PowerShell started detached does not run its script.
const WIN_INSTALL_SCRIPT = [
  '@echo off',
  'setlocal DisableDelayedExpansion',
  'set "RMD_FLAGS=--updated /S"',
  'if "%RMD_UPDATE_RELAUNCH%"=="1" set "RMD_FLAGS=--updated /S --force-run"',
  '"%RMD_UPDATE_INSTALLER%" %RMD_FLAGS%',
  'set "RMD_CODE=%ERRORLEVEL%"',
  'if not "%RMD_CODE%"=="0" goto failed',
  'if not "%RMD_UPDATE_RELAUNCH%"=="1" goto installed',
  'set /a RMD_WAITED=0',
  ':wait',
  'tasklist /NH /FI "IMAGENAME eq %RMD_UPDATE_IMAGE%" /FI "USERNAME eq %USERDOMAIN%\\%USERNAME%" 2>nul | find /I "%RMD_UPDATE_IMAGE%" >nul && goto installed',
  'if %RMD_WAITED% GEQ %RMD_UPDATE_WAIT% goto notreopened',
  'ping -n 3 127.0.0.1 >nul',
  'set /a RMD_WAITED+=2',
  'goto wait',
  ':installed',
  '>"%RMD_UPDATE_RESULT%" echo installed',
  'exit /b 0',
  ':notreopened',
  '>"%RMD_UPDATE_RESULT%" echo failed-not-reopened',
  'start "" "%RMD_UPDATE_APP%"',
  'exit /b 0',
  ':failed',
  '>"%RMD_UPDATE_RESULT%" echo failed-%RMD_CODE%',
  'if "%RMD_UPDATE_RELAUNCH%"=="1" start "" "%RMD_UPDATE_APP%"',
  'exit /b 0',
  '',
].join('\r\n');

// What WIN_INSTALL_SCRIPT does once the installer has exited: the result it writes, and whether
// it opens Record.md. `runningAgain` is whether Record.md was running within WIN_REOPEN_SECONDS.
function windowsOutcome({ exitCode, relaunch, runningAgain }) {
  if (exitCode !== 0) return { result: `failed-${exitCode}`, open: relaunch };
  if (!relaunch || runningAgain) return { result: 'installed', open: false };
  return { result: 'failed-not-reopened', open: true };
}

// "2.3.10" is newer than "2.3.9".
function newer(candidate, current) {
  const parts = (v) =>
    String(v)
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const [a, b] = [parts(candidate), parts(current)];
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
}

// https, or plain http to this Mac only (for testing a feed locally).
function allowedUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost'].includes(url.hostname))
    );
  } catch {
    return false;
  }
}

// One file an update names: where it is, its SHA-256 and size. Linux also has the package's own
// SHA-256, signed with the rest, for the root helper.
function goodFile(file, platform) {
  return (
    allowedUrl(file?.url) &&
    /^[a-f0-9]{64}$/.test(file?.sha256) &&
    (file?.packageSha256 === undefined || /^[a-f0-9]{64}$/.test(file.packageSha256)) &&
    (platform !== 'linux' || file?.packageSha256 !== undefined) &&
    Number.isInteger(file?.size) &&
    file.size > 0 &&
    file.size <= MAX_SIZE
  );
}

// Mac stepping stones: a copy older than `below` installs `version` first, a release that changed
// what older copies accept (its signer, say). Each step lifts a copy to at least `below`, so it is
// never taken twice, and is older than the feed's own version. Both Mac CPUs are named.
function goodSteps(steps, top) {
  if (!Array.isArray(steps) || steps.length > MAX_STEPS) return false;
  const versions = new Set();
  for (const step of steps) {
    if (!step || typeof step !== 'object') return false;
    if (!VERSION.test(step.below) || !VERSION.test(step.version)) return false;
    if (newer(step.below, step.version) || !newer(top, step.version)) return false;
    if (versions.has(step.version)) return false;
    versions.add(step.version);
    const files = step.files;
    if (!files || typeof files !== 'object' || !files.arm64 || !files.x64) return false;
    for (const file of Object.values(files))
      if (!goodFile(file, 'darwin') || file.packageSha256 !== undefined) return false;
  }
  return true;
}

// The feed's payload, only when Record.md's key signed it and it says what an update must.
// A feed for another platform, or one that does not name its platform, is refused. Only the Mac's
// may carry steps.
function verifiedPayload(feed, publicKey = PUBLIC_KEY, platform = 'darwin') {
  if (typeof feed?.payload !== 'string' || typeof feed?.signature !== 'string')
    return null;
  try {
    const signed = crypto.verify(
      null,
      Buffer.from(feed.payload, 'utf8'),
      publicKey,
      Buffer.from(feed.signature, 'base64'),
    );
    if (!signed) return null;
    const payload = JSON.parse(feed.payload);
    const files = payload?.files;
    if (!VERSION.test(payload?.version) || !files || typeof files !== 'object')
      return null;
    if (payload.platform !== (platform === 'darwin' ? MAC_FEED_PLATFORM : platform))
      return null;
    for (const file of Object.values(files))
      if (!goodFile(file, platform)) return null;
    if (
      payload.steps !== undefined &&
      (platform !== 'darwin' || !goodSteps(payload.steps, payload.version))
    )
      return null;
    return payload;
  } catch {
    return null;
  }
}

// RECORD_MD_UPDATE_FEED: one feed for testing an update, read only by a run from source or a test
// build. A packaged release ignores it: its signature check would still hold, but a feed served
// from elsewhere could keep that copy on an older signed version.
function feedOverride({ packaged, testBuild, env = {} }) {
  if (packaged && !testBuild) return undefined;
  return env.RECORD_MD_UPDATE_FEED || undefined;
}

// Work on a recording that a quit would cut off, and that would not finish after the relaunch:
// a version being made, a take being joined to it, a practice take's feedback, the Make agent's
// plan, a Turn into or a summary being written.
function recordingBusy(r) {
  return (
    r?.making?.status === 'working' ||
    r?.take?.status === 'joining' ||
    r?.feedback?.status === 'pending' ||
    r?.agent?.status === 'working' ||
    r?.summaryStatus === 'working' ||
    Object.values(r?.turns || {}).some((t) => t?.status === 'working')
  );
}

// Nothing being recorded or sent, the moments Sign out also waits for: what Settings' Restart
// to update also needs.
const notRecording = canSignOut;

// Nothing a quit would cut off: nothing being recorded, written, sent, made into a version or
// downloaded, no take joined, no feedback or AI request still coming. `busy` is work the
// engine's state does not show (a download, an AI Assist review still to come).
function quiet({ state, busy = false }) {
  return (
    !busy &&
    notRecording(state) &&
    ![...(state.recordings || []), ...(state.browsing?.recordings || [])].some(recordingBusy)
  );
}

// When an update can go in without anyone noticing: quiet, and either no Record.md window open
// and a minute without use, or half an hour away from the computer with a window left open.
function idle({ state, windowsOpen, systemIdleSeconds, busy = false }) {
  if (!quiet({ state, busy })) return false;
  return windowsOpen ? systemIdleSeconds >= 30 * 60 : systemIdleSeconds >= 60;
}

// The version a Mac copy installs from this feed: the lowest step it is below, else the newest.
function target(payload, installed) {
  const step = (payload.steps || [])
    .filter((s) => newer(s.below, installed) && newer(s.version, installed))
    .sort((a, b) => (newer(a.version, b.version) ? 1 : -1))[0];
  if (!step) return { payload, step: false };
  const { steps, ...rest } = payload;
  return { payload: { ...rest, version: step.version, files: step.files }, step: true };
}

// VideoDB's Apple Developer ID for Record.md: Apple's Developer ID intermediate and Developer ID
// Application leaf markers, and the team, never a name. Written as codesign states a Developer ID
// app's own designated requirement.
const developerIdRequirement = (id, team) =>
  `identifier "${id}" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${team}"`;
// What codesign states for an app signed with Record.md's own certificate (3.0).
const releaseRequirement = (id, sha1) =>
  `identifier "${id}" and certificate root = H"${sha1.toLowerCase()}"`;
// codesign writes "exists" as a comment and may leave a team unquoted.
const plain = (text) =>
  text.replace(/\/\*\s*exists\s*\*\//g, 'exists').replace(/"/g, '').replace(/\s+/g, ' ').trim();

// The requirement an update must meet, from the installed app's own; null when there is none to
// trust. Installed with Record.md's certificate: that certificate or the Developer ID. Installed
// with the Developer ID: the Developer ID alone. Anything else, ad hoc or another signer or none:
// nothing is accepted.
function updateRequirement(installed, { bundleId, releaseCertificateSha1, developerIdTeam } = SIGNERS) {
  if (
    typeof installed !== 'string' ||
    !/^[\w.-]+$/.test(bundleId || '') ||
    !/^[A-Fa-f0-9]{40}$/.test(releaseCertificateSha1 || '') ||
    !/^[A-Z0-9]{10}$/.test(developerIdTeam || '')
  )
    return null;
  const developerId = developerIdRequirement(bundleId, developerIdTeam);
  const release = releaseRequirement(bundleId, releaseCertificateSha1);
  if (plain(installed) === plain(release)) return `(${release}) or (${developerId})`;
  if (plain(installed) === plain(developerId)) return developerId;
  return null;
}

// A signature that is not trusted: logged and the update left alone, not counted as a failed install.
const refused = (message) => Object.assign(new Error(message), { refused: true });

// The designated requirement an app is signed with, as codesign states it, or null.
async function requirementOf(app, codesign = (args) => run('/usr/bin/codesign', args)) {
  try {
    const text = await codesign(['-d', '-r-', app]);
    const line = text.split('\n').find((l) => l.startsWith('designated => '));
    return line ? line.slice('designated => '.length).trim() : null;
  } catch {
    return null;
  }
}

const run = (file, args, { trim = true, timeout = 5 * 60 * 1000 } = {}) =>
  new Promise((resolve, reject) =>
    execFile(file, args, { timeout }, (error, stdout) =>
      error ? reject(error) : resolve(trim ? stdout.trim() : stdout),
    ),
  );

function createUpdater({
  enabled = true,
  version,
  appPath, // the installed Record.md.app
  updatesDir,
  getState,
  windowsOpen = () => false,
  systemIdleSeconds = () => 0,
  // Work outside the engine's state that an update waits for: a download, an AI Assist review.
  inUse = () => false,
  closing = () => false,
  flushLibraries = () => true,
  quit = () => {},
  fetchImpl = globalThis.fetch,
  arch = process.arch,
  platform = process.platform,
  // One feed, for testing a release (feedOverride); without it the platform's own.
  feedUrl = undefined,
  execPath = process.execPath, // Linux: what opens Record.md again after an update
  pkexecPath = '/usr/bin/pkexec',
  macVersion = () => run('/usr/bin/sw_vers', ['-productVersion']),
  rootUid = 0,
  // Windows' own tar.exe reads zips; Ubuntu has no unzip by default, so Python reads it there.
  tarPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'),
  cmdPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'),
  pythonPath = '/usr/bin/python3',
  debFields = (deb) =>
    run('/usr/bin/dpkg-deb', ['-f', deb, 'Package', 'Version', 'Architecture']),
  publicKey = PUBLIC_KEY,
  pid = process.pid,
  bundleId = BUNDLE_ID, // tests use another, so their stand-in apps never pass for Record.md
  signers = SIGNERS,
  codesign = (args) => run('/usr/bin/codesign', args),
  spawnImpl = spawn,
  now = Date.now,
  log = () => {},
  // How a check or an install went, for usage data: 'available' (downloading), 'ready' or
  // 'failure'. A background check's failure counts too, though Settings shows none.
  onOutcome = () => {},
}) {
  const LINUX = platform === 'linux';
  const outcome = (result) => {
    try {
      onOutcome(result);
    } catch {
      // usage data never stands in the way of an update
    }
  };
  const WIN = platform === 'win32';
  const feedAt = feedUrl || (LINUX ? LINUX_FEED_URL : WIN ? WIN_FEED_URL : FEED_URL);
  const trust = { ...signers, bundleId };
  // The file the feed names is a zip on every system: VideoDB's artifacts publisher takes only
  // zips as update packages. On Windows it holds the installer, on Linux the package.
  const updateFile = 'update.zip';
  const winInstaller = (v) => `record.md-${v}-win-x64.exe`;
  const linuxPackage = (v) => `record.md-${v}-linux-x64.deb`;
  let ready = null; // { version, app, dir } once a checked update is waiting
  let busy = null; // the check in progress
  let installing = false;
  // What Settings shows: idle | checking | current | downloading | ready | failed | unavailable.
  // A ready update also says waiting: true while Restart to update waits for work to end.
  let status = { state: 'idle' };
  const listeners = new Set();
  function show(next) {
    status = next;
    for (const listener of listeners) listener(status);
  }
  const timers = [];
  const failuresFile = path.join(updatesDir, 'failures.json');
  const failures = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(failuresFile, 'utf8'));
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    } catch {
      return {};
    }
  };

  // Somewhere Record.md can replace itself: not a disk image, not a translocated copy.
  function placeable() {
    // Windows: the folder the per-user installer put Record.md in, with its uninstaller.
    if (WIN) {
      try {
        if (!appPath || !fs.existsSync(path.join(appPath, WIN_UNINSTALLER)))
          return false;
        fs.mkdirSync(updatesDir, { recursive: true, mode: 0o700 });
        return true;
      } catch {
        return false;
      }
    }
    // Linux: the folder the package put Record.md in (/opt/Record.md), with the root-owned helper in it.
    if (LINUX) {
      try {
        const helper = fs.lstatSync(path.join(appPath, LINUX_HELPER));
        if (!helper.isFile() || helper.uid !== rootUid || (helper.mode & 0o022) !== 0)
          return false;
        if (!fs.existsSync(pkexecPath)) return false;
        fs.mkdirSync(updatesDir, { recursive: true, mode: 0o700 });
        return true;
      } catch {
        return false;
      }
    }
    if (!appPath?.endsWith('.app') || appPath.includes('/AppTranslocation/'))
      return false;
    if (appPath.startsWith('/Volumes/')) return false;
    try {
      fs.accessSync(path.dirname(appPath), fs.constants.W_OK);
      fs.accessSync(appPath, fs.constants.W_OK);
      fs.mkdirSync(updatesDir, { recursive: true, mode: 0o700 });
      // Both moves in the swap must be renames on one volume: a copy across volumes can
      // stop half way and leave no app at all.
      return (
        fs.statSync(updatesDir).dev === fs.statSync(path.dirname(appPath)).dev
      );
    } catch {
      return false;
    }
  }

  // At launch: what an earlier install did, and what is no longer needed.
  function tidy() {
    if (!fs.existsSync(updatesDir)) return;
    const counts = failures();
    for (const name of fs.readdirSync(updatesDir)) {
      const dir = path.join(updatesDir, name);
      if (!/^\d+\.\d+\.\d+$/.test(name)) continue;
      try {
        tidyOne(name, dir, counts);
      } catch (error) {
        // Windows: the installer that just ran may still hold its file. Tried again next launch.
        log(`update tidy ${name}: ${error.code || error.message}`);
      }
    }
    // Counts for this version or older ones no longer matter: only a newer version is offered.
    for (const name of Object.keys(counts))
      if (VERSION.test(name) && !newer(name, version)) delete counts[name];
    if (counts.lastFailedAt && typeof counts.lastFailedAt === 'object')
      for (const name of Object.keys(counts.lastFailedAt))
        if (VERSION.test(name) && !newer(name, version)) delete counts.lastFailedAt[name];
    fs.writeFileSync(failuresFile, JSON.stringify(counts));
  }
  // What an earlier install of one version did, and whether its folder is still needed.
  function tidyOne(name, dir, counts) {
    // Older than this copy: left by an earlier version, or by one this copy was installed over by
    // hand. It says nothing about the updates to come, so it goes without being read or counted.
    if (newer(version, name)) {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    }
    let result = '';
    try {
      result = fs.readFileSync(path.join(dir, 'result'), 'utf8').trim();
    } catch {
      /* not tried yet */
    }
    // Windows: an install was started and Record.md is open again on the old version. Its
    // waiter writes the result; with none, it never ran or ended early. One that may still be
    // running (the installer can open Record.md before it exits) is left for a later launch, so
    // the attempt is counted once.
    const attempt = path.join(dir, 'attempt');
    if (fs.existsSync(attempt)) {
      if (!result && newer(name, version)) {
        if (now() - fs.statSync(attempt).mtimeMs < WIN_WAITER_GRACE_MS) return;
        result = 'failed-not-installed';
      }
      fs.rmSync(attempt, { force: true });
    }
    if (result && result !== 'installed') {
      // A wait that ran out, or a password prompt the person cancelled (Linux), is not a
      // failed install: the update is offered again at the next quit.
      if (!['timeout', 'cancelled'].includes(result)) {
        outcome('failure');
        counts[name] = (counts[name] || 0) + 1;
        counts.lastFailedAt = { ...counts.lastFailedAt, [name]: now() };
      }
      log(`update ${name} did not go in: ${result}`);
      fs.rmSync(path.join(dir, 'result'), { force: true });
    }
    // Installed, older, or given up on: the folder (with the previous app) goes.
    if (
      !newer(name, version) ||
      (counts[name] || 0) >= MAX_FAILURES ||
      result === 'installed'
    )
      fs.rmSync(dir, { recursive: true, force: true });
  }

  async function download(file, to) {
    const response = await fetchImpl(file.url, {
      signal: AbortSignal.timeout(30 * 60 * 1000),
    });
    if (!response.ok || !response.body)
      throw new Error(`download answered ${response.status}`);
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(to, { mode: 0o600 });
    let size = 0;
    try {
      for await (const chunk of Readable.fromWeb(response.body)) {
        size += chunk.length;
        if (size > file.size)
          throw new Error('download is larger than the feed says');
        hash.update(chunk);
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      }
    } finally {
      await new Promise((r) => out.end(r));
    }
    if (size !== file.size || hash.digest('hex') !== file.sha256)
      throw new Error('download does not match the feed');
  }

  const sha256Of = (file) =>
    new Promise((resolve, reject) => {
      const hash = crypto.createHash('sha256');
      fs.createReadStream(file)
        .on('error', reject)
        .on('data', (chunk) => hash.update(chunk))
        .on('end', () => resolve(hash.digest('hex')));
    });

  // Keep this separate from install failures. A new OS may make the same update usable.
  const skippedFile = (dir) => path.join(dir, 'skipped-macos');
  async function skippedOnThisMac(version) {
    const marker = skippedFile(path.join(updatesDir, version));
    if (!fs.existsSync(marker)) return false;
    if (fs.readFileSync(marker, 'utf8') === (await macVersion())) return true;
    fs.unlinkSync(marker);
    return false;
  }

  async function compatible(plist, dir, version) {
    const key = 'LSMinimumSystemVersion';
    let type;
    try {
      type = await run('/usr/bin/plutil', ['-type', key, plist]);
    } catch (error) {
      // plutil exits 1 for both a missing key and an unreadable plist.
      if (error.code !== 1) throw error;
      await run('/usr/bin/plutil', ['-lint', plist]);
      return true;
    }
    // Raw extraction alone would also accept a number as a version string.
    const minimum = type === 'string'
      ? await run('/usr/bin/plutil', ['-extract', key, 'raw', '-expect', 'string', '-n', plist], { trim: false })
      : null;
    const running = await macVersion();
    const valid = (v) => typeof v === 'string' && /^\d+(?:\.\d+){0,2}$/.test(v) &&
      v.split('.').every((part) => Number.isSafeInteger(Number(part)));
    if (!valid(running)) throw new Error('invalid running macOS version');
    const known = valid(minimum);
    if (known && !newer(minimum, running)) return true;

    fs.writeFileSync(skippedFile(dir), running, { flag: 'wx', mode: 0o600 });
    const reason = known ? `requires macOS ${minimum}` : 'invalid LSMinimumSystemVersion';
    log(`skipping update ${version}: ${reason}, running macOS ${running}`);
    return false;
  }

  // Unpacks the checked zip afresh and checks the app in it. Nothing left on disk from
  // before is trusted: the folder is Record.md's, but anything running as the person can
  // write to it. Returns the app's path, or null for an incompatible Mac update.
  async function unpack(dir, payload, file) {
    const zip = path.join(dir, updateFile);
    if (
      !fs.existsSync(zip) ||
      fs.statSync(zip).size !== file.size ||
      (await sha256Of(zip)) !== file.sha256
    )
      throw new Error('the downloaded update does not match the feed');
    // Windows: the zip holds this version's installer alone. There is no Windows certificate yet,
    // so the signed feed and the zip's SHA-256, checked again just now, are what is trusted.
    if (WIN) {
      const unpacked = path.join(dir, 'unpacked');
      fs.rmSync(unpacked, { recursive: true, force: true });
      fs.mkdirSync(unpacked, { recursive: true });
      await run(tarPath, ['-xf', zip, '-C', unpacked]);
      const name = winInstaller(payload.version);
      const exe = path.join(unpacked, name);
      const entries = fs.readdirSync(unpacked);
      if (entries.length !== 1 || entries[0] !== name || !fs.lstatSync(exe).isFile())
        throw new Error(`the update holds no single ${name}`);
      return exe;
    }
    // Linux: the zip holds this version's package alone; it must be Record.md, for amd64, this version.
    if (LINUX) {
      const unpacked = path.join(dir, 'unpacked');
      fs.rmSync(unpacked, { recursive: true, force: true });
      fs.mkdirSync(unpacked, { recursive: true });
      const name = linuxPackage(payload.version);
      // Anything but the package alone at the zip's top is refused before a byte is written.
      await run(pythonPath, [
        '-I',
        '-c',
        'import sys, zipfile\nz = zipfile.ZipFile(sys.argv[1])\nif z.namelist() != [sys.argv[3]]: sys.exit("unexpected entries")\nz.extract(sys.argv[3], sys.argv[2])',
        zip,
        unpacked,
        name,
      ]);
      const deb = path.join(unpacked, name);
      if (fs.readdirSync(unpacked).length !== 1 || !fs.lstatSync(deb).isFile())
        throw new Error(`the update holds no single ${name}`);
      const [pkg, ver, archName] = String(await debFields(deb))
        .split('\n')
        .map((line) => line.replace(/^[^:]*:\s*/, '').trim());
      if (pkg !== LINUX_PACKAGE) throw new Error('the update is not Record.md');
      if (ver !== payload.version)
        throw new Error('the update is not the version the feed says');
      if (archName !== 'amd64') throw new Error('the update is not for amd64');
      if ((await sha256Of(deb)) !== file.packageSha256)
        throw new Error('the package does not match the feed');
      return deb;
    }
    const unpacked = path.join(dir, 'unpacked');
    fs.rmSync(unpacked, { recursive: true, force: true });
    await run('/usr/bin/ditto', ['-x', '-k', zip, unpacked]);
    const app = path.join(unpacked, 'Record.md.app');
    const entries = fs.readdirSync(unpacked);
    // Exactly Record.md.app, a real folder, not a link to somewhere else.
    if (
      entries.length !== 1 ||
      entries[0] !== 'Record.md.app' ||
      !fs.lstatSync(app).isDirectory()
    )
      throw new Error('the update holds no single Record.md.app');
    const plist = path.join(app, 'Contents', 'Info.plist');
    if (!fs.lstatSync(plist).isFile())
      throw new Error('the update has no Info.plist');
    const read = (key) =>
      run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist]);
    if ((await read('CFBundleIdentifier')) !== bundleId)
      throw new Error('the update is not Record.md');
    if ((await read('CFBundleShortVersionString')) !== payload.version)
      throw new Error('the update is not the version the feed says');
    try {
      await codesign(['--verify', '--deep', '--strict', app]);
    } catch {
      throw refused('the update’s signature does not verify');
    }
    // The signer: Record.md's certificate or VideoDB's Developer ID, as the installed app allows
    // (updateRequirement), with Record.md's identifier. Ad hoc, another team or identifier, or an
    // installed app whose requirement cannot be read or is not one of these: refused.
    const required = await installedRequirement();
    try {
      await codesign(['--verify', '--deep', '--strict', `-R=${required}`, app]);
    } catch {
      throw refused('the update is not signed by a signer Record.md trusts');
    }
    return (await compatible(plist, dir, payload.version)) ? app : null;
  }

  async function installedRequirement() {
    const required = updateRequirement(await requirementOf(appPath, codesign), trust);
    if (!required) throw refused('the installed Record.md has no signature updates can be checked against');
    return required;
  }

  // Downloads one version, unless its checked zip is already here, and checks it. Leaves
  // `ready` set when it may go in. `feed` is the signed feed it came from, for Linux's root helper.
  async function stage(payload, file, feed) {
    const dir = path.join(updatesDir, payload.version);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const zip = path.join(dir, updateFile);
    let app;
    try {
      app = await unpack(dir, payload, file);
    } catch (error) {
      // The zip matched the feed and its signer was refused: the same bytes would be again.
      if (error.refused) throw error;
      fs.rmSync(zip, { force: true });
      await download(file, zip);
      app = await unpack(dir, payload, file);
    }
    if (!app) return null;
    ready = { payload, file, dir, app, feed };
    if (WIN || LINUX) log(`update ${payload.version} is ready`);
    return ready;
  }

  // Looks for a newer Record.md and downloads it. A check someone asked for says how it went;
  // a background one changes what is shown only when it finds something.
  function check({ manual = false } = {}) {
    if (installing) return Promise.resolve();
    if (ready) {
      if (manual) show(readyShown());
      return Promise.resolve();
    }
    if (manual) show({ state: 'checking' });
    if (!busy) busy = lookForUpdate().finally(() => (busy = null));
    const attempt = busy;
    return attempt.then((outcome) => {
      if (manual || outcome.state !== 'failed') show(outcome);
    });
  }
  async function readFeed() {
    const response = await fetchImpl(feedAt, {
      signal: AbortSignal.timeout(30 * 1000),
    });
    if (!response.ok) throw new Error(`feed answered ${response.status}`);
    return response.json();
  }
  async function lookForUpdate() {
    try {
      if (!placeable()) return { state: 'unavailable' };
      const feed = await readFeed();
      const signed = verifiedPayload(feed, publicKey, platform);
      if (!signed) throw new Error('the feed is not signed by Record.md');
      const { payload, step } = target(signed, version);
      const current = { state: 'current', checkedAt: now() };
      if (!newer(payload.version, version)) return current;
      const counts = failures();
      if ((counts[payload.version] || 0) >= MAX_FAILURES) {
        if (!step) return current;
        const since = now() - (counts.lastFailedAt?.[payload.version] || 0);
        if (since >= 0 && since < STEP_RETRY_MS) return current;
      }
      const file = payload.files[arch];
      if (!file) return current;
      if (platform === 'darwin') {
        if (await skippedOnThisMac(payload.version)) return current;
        // Nothing is downloaded for an installed app no update could be accepted for.
        await installedRequirement();
      }
      show({ state: 'downloading', version: payload.version });
      outcome('available');
      if (!(await stage(payload, file, { payload: feed.payload, signature: feed.signature })))
        return current;
      outcome('ready');
      return { state: 'ready', version: payload.version };
    } catch (error) {
      // Tried again at the next check. A refused signer is not a failed install.
      log(`update ${error.refused ? 'refused' : 'check'}: ${error.message}`);
      if (!error.refused) outcome('failure');
      return { state: 'failed' };
    }
  }

  function dropUpdate(next) {
    ready = null;
    quitAskedAt = 0;
    relaunchAfter = false;
    restartAsked = false;
    show(next);
  }

  // Quit can arrive during the idle unpack. Share only that in-flight check: a later
  // install must still verify the files on disk afresh.
  let rechecking = null;
  function recheck() {
    if (!rechecking) {
      rechecking = unpack(ready.dir, ready.payload, ready.file)
        .then((app) => {
          if (!app) dropUpdate({ state: 'current', checkedAt: Date.now() });
          return app;
        })
        .catch((error) => {
          dropUpdate({ state: 'failed' });
          throw error;
        })
        .finally(() => { rechecking = null; });
    }
    return rechecking;
  }

  // Swaps the update in once Record.md has exited, reopening it to the tray when asked. Runs
  // as Record.md quits, never before: a quit that is called off leaves nothing behind. The app
  // is checked again first. True when the script was started.
  async function install({ relaunch }) {
    if (!ready || installing) return false;
    installing = true;
    try {
      const app = await recheck();
      if (!app) {
        installing = false;
        return false;
      }
      if (WIN) {
        // The installer waits for Record.md to close and runs silently; --force-run opens Record.md
        // after. A detached waiter (WIN_INSTALL_SCRIPT) runs it: Node ties a child that is not
        // detached to Record.md and ends it as Record.md quits. The attempt is written down too;
        // if the waiter never writes a result and Record.md opens still on the old version,
        // tidy() counts it as a failure.
        const script = path.join(ready.dir, 'install.cmd');
        const result = path.join(ready.dir, 'result');
        fs.writeFileSync(script, WIN_INSTALL_SCRIPT);
        fs.writeFileSync(path.join(ready.dir, 'attempt'), ready.payload.version);
        fs.rmSync(result, { force: true });
        const child = spawnImpl(
          cmdPath,
          // /s keeps the outer quotes from cmd's own rules; Node must not quote them again.
          ['/d', '/q', '/s', '/c', `""${script}""`],
          {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            windowsVerbatimArguments: true,
            env: {
              ...process.env,
              RMD_UPDATE_INSTALLER: app,
              RMD_UPDATE_APP: execPath,
              RMD_UPDATE_IMAGE: path.basename(execPath),
              RMD_UPDATE_RESULT: result,
              RMD_UPDATE_RELAUNCH: relaunch ? '1' : '0',
              RMD_UPDATE_WAIT: String(WIN_REOPEN_SECONDS),
            },
          },
        );
        child.on('error', (error) => log(`installer: ${error.message}`));
        child.unref();
        log(`installing update ${ready.payload.version}`);
        return true;
      }
      const script = path.join(ready.dir, 'install.sh');
      fs.writeFileSync(script, LINUX ? LINUX_INSTALL_SCRIPT : INSTALL_SCRIPT, {
        mode: 0o700,
      });
      fs.rmSync(path.join(ready.dir, 'result'), { force: true });
      if (LINUX) {
        // The signed feed itself, not a hash taken from it: the root helper checks the signature
        // with its own copy of the key, so nothing that runs as the person can choose what it trusts.
        const feed = path.join(ready.dir, 'feed.json');
        fs.writeFileSync(feed, JSON.stringify(ready.feed), { mode: 0o600 });
        const child = spawnImpl(
          '/bin/sh',
          [
            script,
            String(pid),
            pkexecPath,
            path.join(appPath, LINUX_HELPER),
            app,
            feed,
            execPath,
            relaunch ? '1' : '0',
            path.join(ready.dir, 'result'),
          ],
          { detached: true, stdio: 'ignore' },
        );
        child.on('error', (error) => log(`install script: ${error.message}`));
        child.unref();
        log(`installing update ${ready.payload.version}`);
        return true;
      }
      const child = spawnImpl(
        '/bin/sh',
        [
          script,
          String(pid),
          appPath,
          app,
          path.join(ready.dir, 'previous.app'),
          relaunch ? '1' : '0',
          path.join(ready.dir, 'result'),
        ],
        { detached: true, stdio: 'ignore' },
      );
      child.on('error', (error) => log(`install script: ${error.message}`));
      child.unref();
      log(`installing update ${ready.payload.version}`);
      return true;
    } catch (error) {
      log(`update not installed: ${error.message}`);
      outcome('failure');
      if (ready) dropUpdate({ state: 'failed' });
      installing = false;
      return false;
    }
  }

  // Idle: Record.md is asked to quit, and the update goes in as it does (applyOnQuit). If the
  // quit is called off, nothing has been started, and the next idle moment tries again.
  // Restart to update chosen while work was still under way (restartAsked): the same, as soon
  // as that work ends, without waiting for the person to step away.
  let quitAskedAt = 0;
  let restartAsked = false;
  const readyShown = () => ({
    state: 'ready',
    version: ready.payload.version,
    ...(restartAsked === 'work' ? { waiting: true } : {}),
  });
  // Settings says while a Restart to update waits, and stops saying it once it no longer does.
  function waitToRestart(reason) {
    if (restartAsked === reason) return;
    restartAsked = reason;
    if (ready && status.state === 'ready') show(readyShown());
  }
  // The engine emits each capture phase synchronously, even for a short recording
  // between polls. A refreshed library can also contain new entries, from other devices.
  function dropIfRecorded(state) {
    if (restartAsked && CAPTURING_PHASES.includes(state?.phase)) waitToRestart(false);
  }
  function quitCancelled() {
    quitAskedAt = 0;
    relaunchAfter = false;
    waitToRestart(false);
  }
  function requestQuit() {
    if (!flushLibraries()) return false;
    ready.saveBlocked = false;
    quitAskedAt = Date.now();
    relaunchAfter = true;
    quit();
    return true;
  }
  async function whenIdle() {
    if (!ready || installing || rechecking || closing()) return;
    // Asked to quit a while ago and still running: the quit was called off. Start over,
    // and do not reopen Record.md at some later quit the person makes themselves.
    if (quitAskedAt && Date.now() - quitAskedAt >= 2 * 60 * 1000) {
      quitCancelled();
    }
    if (quitAskedAt) return;
    const now = () => {
      const state = getState();
      dropIfRecorded(state);
      return restartAsked
        ? quiet({ state, busy: inUse() })
        : idle({ state, windowsOpen: windowsOpen(), systemIdleSeconds: systemIdleSeconds(), busy: inUse() });
    };
    if (!now()) return;
    try {
      // A blocked save retries against this same staged update. Install still checks
      // the files on disk afresh before launching the installer.
      if (!ready.saveBlocked && !(await recheck())) return;
    } catch (error) {
      log(`update not installed: ${error.message}`);
      return;
    }
    // Unpacking takes seconds. Ordinary Quit or new work can win in the meantime.
    if (!ready || installing || closing() || quitAskedAt || !now()) return;
    if (!requestQuit()) {
      ready.saveBlocked = true;
      if (restartAsked) waitToRestart('save');
    }
  }
  let relaunchAfter = false; // set when Record.md quits for the update and should come back

  return {
    start() {
      if (!enabled) return;
      if (!placeable()) show({ state: 'unavailable' });
      try {
        tidy();
      } catch (error) {
        log(`update tidy: ${error.message}`);
      }
      timers.push(setTimeout(() => check(), FIRST_CHECK_MS));
      timers.push(setInterval(() => check(), CHECK_EVERY_MS));
      timers.push(setInterval(whenIdle, IDLE_POLL_MS));
      for (const timer of timers) timer.unref?.();
    },
    // Record.md is quitting: a waiting update goes in now. The script is started from here
    // only. Returns a promise of true when the update will also reopen Record.md.
    applyOnQuit({ reopen = false } = {}) {
      const relaunch = reopen || relaunchAfter;
      relaunchAfter = false;
      if (!enabled || !ready) return Promise.resolve(false);
      return install({ relaunch }).then((started) => started && relaunch);
    },
    quitCancelled,
    // Whether quitting should wait for applyOnQuit.
    hasUpdate: () => enabled && !!ready && !installing,
    // Check for updates, from Settings.
    checkNow: () => (enabled ? check({ manual: true }) : Promise.resolve()),
    // Restart to update, from Settings: never while a recording is made or sent (Settings
    // holds the button back then). While other work a quit would cut off is under way (a
    // version being made, a summary, a download, an AI Assist review), Record.md restarts once
    // it ends (whenIdle). True when Record.md is asked to quit now.
    installNow() {
      if (!enabled || !ready || installing || closing() || quitAskedAt || restartAsked === 'work') return false;
      const state = getState();
      if (!notRecording(state)) return false;
      if (quiet({ state, busy: inUse() })) {
        if (requestQuit()) return true;
        waitToRestart('save');
      } else waitToRestart('work');
      return false;
    },
    // Each change in the engine's state: a recording started while Restart to update waits
    // lets the request go at once, not at the next idle check up to a minute later, so
    // Settings stops saying it waits. Only that: the restart itself stays with the idle
    // check, as a state change also comes while the person quits, and a restart asked from
    // here then would reopen Record.md after it.
    observe(state) {
      if (!enabled || !ready || installing || quitAskedAt) return;
      dropIfRecorded(state);
    },
    // What Settings shows.
    shown: () => status,
    onStatus(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      for (const timer of timers.splice(0)) clearTimeout(timer);
    },
    // For tests and diagnostics.
    check,
    whenIdle,
    tidy,
    status: () => ({
      ready: ready && { version: ready.payload.version },
      installing,
    }),
  };
}

module.exports = {
  createUpdater,
  verifiedPayload,
  newer,
  idle,
  quiet,
  feedOverride,
  updateRequirement,
  developerIdRequirement,
  windowsOutcome,
  target,
  INSTALL_SCRIPT,
  LINUX_INSTALL_SCRIPT,
  WIN_INSTALL_SCRIPT,
  WIN_REOPEN_SECONDS,
  MAC_FEED_PLATFORM,
  FEED_URL,
  LINUX_FEED_URL,
  WIN_FEED_URL,
};
