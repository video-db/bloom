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

const FEED_BASE = 'https://artifacts.videodb.io/record.md';
const FEED_URL = `${FEED_BASE}/latest-mac.json`;
const LINUX_FEED_URL = `${FEED_BASE}/latest-linux.json`;
const WIN_FEED_URL = `${FEED_BASE}/latest-win.json`;
// Beside Record.md.exe when the per-user installer put Record.md there (not a copy run from elsewhere).
const WIN_UNINSTALLER = 'Uninstall Record.md.exe';
// Linux: the package's root-owned helper (build/linux/install-update), in /opt/Record.md/resources.
const LINUX_HELPER = path.join('resources', 'install-update');
const LINUX_PACKAGE = 'record-md';
const BUNDLE_ID = 'com.videodb.record-md';
const FIRST_CHECK_MS = 3 * 60 * 1000;
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
const IDLE_POLL_MS = 60 * 1000;
const MAX_FAILURES = 2; // a version that fails to go in this often is left for a newer one
const MAX_SIZE = 800 * 1024 * 1024;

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
// (the system asks for the password); Record.md opens again when asked, the new version or, when the
// install did not happen, the old one.
const LINUX_INSTALL_SCRIPT = `#!/bin/sh
PID="$1"; PKEXEC="$2"; HELPER="$3"; DEB="$4"; VERSION="$5"; SHA="$6"; APP="$7"; RELAUNCH="$8"; RESULT="$9"
i=0
while kill -0 "$PID" 2>/dev/null; do
  sleep 0.5; i=$((i + 1))
  if [ "$i" -gt 600 ]; then echo "timeout" > "$RESULT"; exit 1; fi
done
"$PKEXEC" "$HELPER" "$DEB" "$VERSION" "$SHA"
code=$?
case "$code" in
  0) echo "installed" > "$RESULT" ;;
  126|127) echo "cancelled" > "$RESULT" ;;
  *) echo "failed-$code" > "$RESULT" ;;
esac
if [ "$RELAUNCH" = "1" ]; then nohup "$APP" >/dev/null 2>&1 & fi
exit 0
`;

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

// The feed's payload, only when Record.md's key signed it and it says what an update must.
// A feed for another platform is refused; the Mac feed predates the field, so it may leave it out.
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
    if (
      !/^\d+\.\d+\.\d+$/.test(payload?.version) ||
      !files ||
      typeof files !== 'object'
    )
      return null;
    if ((payload.platform ?? (platform === 'darwin' ? 'darwin' : null)) !== platform)
      return null;
    for (const file of Object.values(files))
      if (
        !allowedUrl(file?.url) ||
        !/^[a-f0-9]{64}$/.test(file?.sha256) ||
        // Linux: the package's own SHA-256, signed with the rest, for the root helper.
        (file?.packageSha256 !== undefined && !/^[a-f0-9]{64}$/.test(file.packageSha256)) ||
        (platform === 'linux' && file?.packageSha256 === undefined) ||
        !Number.isInteger(file?.size) ||
        file.size <= 0 ||
        file.size > MAX_SIZE
      )
        return null;
    return payload;
  } catch {
    return null;
  }
}

// When an update can go in without anyone noticing. Nothing being recorded, written, sent
// or made into a version; and either no Record.md window open and a minute without use, or
// half an hour away from the Mac with a window left open.
function idle({ state, windowsOpen, systemIdleSeconds }) {
  const quiet =
    ['idle', 'finished', 'processing-error'].includes(state?.phase) &&
    !(state.pending || []).some((p) => p.status === 'processing') &&
    !(state.recordings || []).some((r) => r.making?.status === 'working');
  if (!quiet) return false;
  return windowsOpen ? systemIdleSeconds >= 30 * 60 : systemIdleSeconds >= 60;
}

// The designated requirement an app is signed with, as codesign states it, or null.
async function requirementOf(app) {
  try {
    const text = await run('/usr/bin/codesign', ['-d', '-r-', app]);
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
  quit = () => {},
  fetchImpl = globalThis.fetch,
  arch = process.arch,
  platform = process.platform,
  feedUrl = process.env.RECORD_MD_UPDATE_FEED ||
    (platform === 'linux'
      ? LINUX_FEED_URL
      : platform === 'win32'
        ? WIN_FEED_URL
        : FEED_URL),
  execPath = process.execPath, // Linux: what opens Record.md again after an update
  pkexecPath = '/usr/bin/pkexec',
  macVersion = () => run('/usr/bin/sw_vers', ['-productVersion']),
  rootUid = 0,
  // Windows' own tar.exe reads zips; Ubuntu has no unzip by default, so Python reads it there.
  tarPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'),
  pythonPath = '/usr/bin/python3',
  debFields = (deb) =>
    run('/usr/bin/dpkg-deb', ['-f', deb, 'Package', 'Version', 'Architecture']),
  publicKey = PUBLIC_KEY,
  pid = process.pid,
  bundleId = BUNDLE_ID, // tests use another, so their stand-in apps never pass for Record.md
  log = () => {},
}) {
  const LINUX = platform === 'linux';
  const WIN = platform === 'win32';
  // The file the feed names is a zip on every system: VideoDB's artifacts publisher takes only
  // zips as update packages. On Windows it holds the installer, on Linux the package.
  const updateFile = 'update.zip';
  const winInstaller = (v) => `record.md-${v}-win-x64.exe`;
  const linuxPackage = (v) => `record.md-${v}-linux-x64.deb`;
  let ready = null; // { version, app, dir } once a checked update is waiting
  let busy = null; // the check in progress
  let installing = false;
  // What Settings shows: idle | checking | current | downloading | ready | failed | unavailable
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
      return JSON.parse(fs.readFileSync(failuresFile, 'utf8')) || {};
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
    fs.writeFileSync(failuresFile, JSON.stringify(counts));
  }
  // What an earlier install of one version did, and whether its folder is still needed.
  function tidyOne(name, dir, counts) {
    let result = '';
    try {
      result = fs.readFileSync(path.join(dir, 'result'), 'utf8').trim();
    } catch {
      /* not tried yet */
    }
    // Windows: an install was started and Record.md is open again on the old version.
    if (!result && fs.existsSync(path.join(dir, 'attempt')) && newer(name, version)) {
      result = 'failed-not-installed';
      fs.rmSync(path.join(dir, 'attempt'), { force: true });
    }
    if (result && result !== 'installed') {
      // A wait that ran out, or a password prompt the person cancelled (Linux), is not a
      // failed install: the update is offered again at the next quit.
      if (!['timeout', 'cancelled'].includes(result))
        counts[name] = (counts[name] || 0) + 1;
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
    await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
    // Once Record.md is signed with its own certificate, an update must be signed with the same
    // one: the running app's requirement names it ("certificate root" for a self-signed
    // one). An ad hoc Record.md names only its own build's hash.
    const required = await requirementOf(appPath);
    if (/certificate (leaf|root)/.test(required || ''))
      await run('/usr/bin/codesign', [
        '--verify',
        '--deep',
        '--strict',
        `-R=${required}`,
        app,
      ]);
    return (await compatible(plist, dir, payload.version)) ? app : null;
  }

  // Downloads one version, unless its checked zip is already here, and checks it. Leaves
  // `ready` set when it may go in.
  async function stage(payload, file) {
    const dir = path.join(updatesDir, payload.version);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const zip = path.join(dir, updateFile);
    let app;
    try {
      app = await unpack(dir, payload, file);
    } catch {
      fs.rmSync(zip, { force: true });
      await download(file, zip);
      app = await unpack(dir, payload, file);
    }
    if (!app) return null;
    ready = { payload, file, dir, app };
    if (WIN || LINUX) log(`update ${payload.version} is ready`);
    return ready;
  }

  // Looks for a newer Record.md and downloads it. A check someone asked for says how it went;
  // a background one changes what is shown only when it finds something.
  function check({ manual = false } = {}) {
    if (installing) return Promise.resolve();
    if (ready) {
      if (manual) show({ state: 'ready', version: ready.payload.version });
      return Promise.resolve();
    }
    if (manual) show({ state: 'checking' });
    if (!busy) busy = lookForUpdate().finally(() => (busy = null));
    const attempt = busy;
    return attempt.then((outcome) => {
      if (manual || outcome.state !== 'failed') show(outcome);
    });
  }
  async function lookForUpdate() {
    try {
      if (!placeable()) return { state: 'unavailable' };
      const response = await fetchImpl(feedUrl, {
        signal: AbortSignal.timeout(30 * 1000),
      });
      if (!response.ok) throw new Error(`feed answered ${response.status}`);
      const payload = verifiedPayload(await response.json(), publicKey, platform);
      if (!payload) throw new Error('the feed is not signed by Record.md');
      const current = { state: 'current', checkedAt: Date.now() };
      if (!newer(payload.version, version)) return current;
      if ((failures()[payload.version] || 0) >= MAX_FAILURES) return current;
      const file = payload.files[arch];
      if (!file) return current;
      if (platform === 'darwin' && (await skippedOnThisMac(payload.version))) return current;
      show({ state: 'downloading', version: payload.version });
      if (!(await stage(payload, file))) return current;
      return { state: 'ready', version: payload.version };
    } catch (error) {
      log(`update check: ${error.message}`); // tried again at the next check
      return { state: 'failed' };
    }
  }

  async function recheck() {
    const app = await unpack(ready.dir, ready.payload, ready.file);
    if (!app) {
      ready = null;
      show({ state: 'current', checkedAt: Date.now() });
    }
    return app;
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
        // after. It is started on its own: Node ties a child that is not detached to Record.md and
        // ends it as Record.md quits, and PowerShell started detached does not run its script, so
        // nothing waits for its exit code. The attempt is written down instead; if Record.md opens
        // still on the old version, tidy() counts it as a failure.
        fs.writeFileSync(path.join(ready.dir, 'attempt'), ready.payload.version);
        fs.rmSync(path.join(ready.dir, 'result'), { force: true });
        const child = spawn(
          app,
          ['--updated', '/S', ...(relaunch ? ['--force-run'] : [])],
          { detached: true, stdio: 'ignore', windowsHide: true },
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
        const child = spawn(
          '/bin/sh',
          [
            script,
            String(pid),
            pkexecPath,
            path.join(appPath, LINUX_HELPER),
            app,
            ready.payload.version,
            // The package's SHA-256 from the signed feed, so the root helper checks the file
            // against what was signed, not against a hash taken of a file the person can write.
            ready.file.packageSha256,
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
      const child = spawn(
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
      ready = null; // checked again from scratch at the next check
      installing = false;
      return false;
    }
  }

  // Idle: Record.md is asked to quit, and the update goes in as it does (applyOnQuit). If the
  // quit is called off, nothing has been started, and the next idle moment tries again.
  let quitAskedAt = 0;
  async function whenIdle() {
    if (!ready || installing) return;
    // Asked to quit a while ago and still running: the quit was called off. Start over,
    // and do not reopen Record.md at some later quit the person makes themselves.
    if (quitAskedAt && Date.now() - quitAskedAt >= 2 * 60 * 1000) {
      quitAskedAt = 0;
      relaunchAfter = false;
    }
    if (quitAskedAt) return;
    if (
      idle({
        state: getState(),
        windowsOpen: windowsOpen(),
        systemIdleSeconds: systemIdleSeconds(),
      })
    ) {
      quitAskedAt = Date.now();
      relaunchAfter = true;
      // The update is checked again before Record.md is asked to quit, so a bad one never
      // costs a restart.
      try {
        if (!(await recheck())) {
          relaunchAfter = false;
          quitAskedAt = 0;
          return;
        }
      } catch (error) {
        log(`update not installed: ${error.message}`);
        ready = null;
        relaunchAfter = false;
        return;
      }
      quit();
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
    // Whether quitting should wait for applyOnQuit.
    hasUpdate: () => enabled && !!ready && !installing,
    // Check for updates, from Settings.
    checkNow: () => (enabled ? check({ manual: true }) : Promise.resolve()),
    // Restart to update, from Settings: only when nothing is being recorded or processed.
    installNow() {
      if (!enabled || !ready || installing) return false;
      const state = getState();
      if (
        !['idle', 'finished', 'processing-error'].includes(state?.phase) ||
        (state.pending || []).some((p) => p.status === 'processing')
      )
        return false;
      relaunchAfter = true;
      quit();
      return true;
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
  INSTALL_SCRIPT,
  LINUX_INSTALL_SCRIPT,
  FEED_URL,
  LINUX_FEED_URL,
  WIN_FEED_URL,
};
