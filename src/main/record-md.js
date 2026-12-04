// Bloom is now Record.md. Once Record.md's signed feed is published, Bloom offers to install
// it. Record.md is downloaded and checked as Bloom checks its own updates, put beside Bloom
// (in Applications), and opened; Bloom then quits and moves itself to the Trash. Until the
// feed is there Bloom says nothing; if anything fails, Bloom stays and says where to get it.
// Electron's fs cannot move an app that holds an app.asar; original-fs can (see updater.js).
const fs = (() => {
  try {
    return require('original-fs');
  } catch {
    return require('node:fs');
  }
})();
const path = require('node:path');
const { PUBLIC_KEY } = require('./update-key');
const {
  verifiedPayload,
  newer,
  quiet,
  run,
  download,
  unpackApp,
  checkApp,
  requirementOf,
} = require('./updater');

const FEED_URL = 'https://artifacts.videodb.io/record.md/latest-mac.json';
const DOWNLOAD_PAGE = 'https://artifacts.videodb.io/record.md/';
const HOSTS = ['artifacts.videodb.io'];
const APP_NAME = 'Record.md.app';
const BUNDLE_ID = 'com.videodb.record-md';
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

function createRecordMdMove({
  enabled = true,
  appPath, // the running Bloom.app
  updatesDir, // Bloom's updates folder; Record.md is unpacked in record-md/ inside it
  applicationsDir = '/Applications',
  getState,
  fetchImpl = globalThis.fetch,
  arch = process.arch,
  feedUrl = FEED_URL,
  hosts = HOSTS,
  publicKey = PUBLIC_KEY,
  bundleId = BUNDLE_ID, // tests use another, so their stand-in apps never pass for Record.md
  requirementOfApp = requirementOf,
  openApp = (app) => run('/usr/bin/open', ['-a', app]),
  trash, // moves a path to the Trash (shell.trashItem)
  quit,
  announce = () => {}, // the one notification, the first time the feed is found
  log = () => {},
}) {
  let payload = null; // Record.md's verified feed, once it is published
  let step = 'offered'; // offered | waiting | installing | failed
  let dismissed = false; // Later: until Bloom next opens
  let announced = false;
  let checking = null;
  let scheduled = false;
  const listeners = new Set();
  const timers = [];
  const changed = () => {
    for (const listener of listeners) listener(shown());
  };

  // What the card shows, or null when there is no card.
  function shown() {
    if (!payload) return null;
    if (dismissed && ['offered', 'failed'].includes(step)) return null;
    return { state: step };
  }

  async function fetchFeed() {
    const response = await fetchImpl(feedUrl, {
      signal: AbortSignal.timeout(30 * 1000),
    });
    if (!response.ok) throw new Error(`feed answered ${response.status}`);
    const verified = verifiedPayload(await response.json(), publicKey, 'darwin', {
      hosts,
    });
    if (!verified) throw new Error('the feed is not signed by VideoDB');
    if (!verified.files[arch]) throw new Error(`the feed has no ${arch} build`);
    return verified;
  }

  // Looks for Record.md's feed. Not there yet, or unreachable: Bloom carries on as before.
  function check() {
    if (!checking)
      checking = fetchFeed()
        .then((found) => {
          const first = !payload;
          payload = found;
          if (!first) return;
          log(`Record.md ${found.version} is published`);
          changed();
          if (!announced) {
            announced = true;
            announce();
          }
        })
        .catch((error) => log(`Record.md feed: ${error.message}`))
        .finally(() => (checking = null));
    return checking;
  }

  // Beside Bloom, wherever the person keeps it; Applications when Bloom runs from a disk
  // image or a translocated copy.
  function folder() {
    const normal =
      appPath?.endsWith('.app') &&
      !appPath.includes('/AppTranslocation/') &&
      !appPath.startsWith('/Volumes/');
    return normal ? path.dirname(appPath) : applicationsDir;
  }

  const checks = {
    bundleId,
    runningApp: appPath,
    asIdentifier: bundleId,
    requirementOfApp,
  };

  // A Record.md already there that is this version or newer, and is the real one.
  async function usable(app, version) {
    try {
      if (!fs.lstatSync(app).isDirectory()) return false;
      const plist = path.join(app, 'Contents', 'Info.plist');
      const has = await run('/usr/bin/plutil', [
        '-extract',
        'CFBundleShortVersionString',
        'raw',
        '-o',
        '-',
        plist,
      ]);
      if (newer(version, has)) return false;
      await checkApp({ app, version: has, ...checks });
      return true;
    } catch {
      return false;
    }
  }

  async function move() {
    let latest = payload;
    try {
      latest = await fetchFeed();
    } catch (error) {
      log(`Record.md feed: ${error.message}; using the one found earlier`);
    }
    const file = latest.files[arch];
    const target = path.join(folder(), APP_NAME);
    if (await usable(target, latest.version))
      log(`Record.md is already in ${path.dirname(target)}`);
    else {
      const dir = path.join(updatesDir, 'record-md', latest.version);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const zip = path.join(dir, 'record-md.zip');
      await download(fetchImpl, file, zip);
      const app = await unpackApp({
        zip,
        file,
        into: path.join(dir, 'unpacked'),
        appName: APP_NAME,
        version: latest.version,
        ...checks,
      });
      // An older or damaged Record.md there (or a link by that name) makes way for this one.
      if (fs.lstatSync(target, { throwIfNoEntry: false })) await trash(target);
      // mv copies when the folders are on different volumes; what arrives is checked again.
      await run('/bin/mv', [app, target]);
      await checkApp({ app: target, version: latest.version, ...checks });
      log(`Record.md ${latest.version} is in ${path.dirname(target)}`);
    }
    await openApp(target);
    fs.rmSync(path.join(updatesDir, 'record-md'), {
      recursive: true,
      force: true,
    });
    // Record.md is open: Bloom goes to the Trash and quits. If the Trash refuses, Bloom
    // still quits; the person has Record.md.
    try {
      await trash(appPath);
      log('Bloom is in the Trash');
    } catch (error) {
      log(`Bloom could not be moved to the Trash: ${error.message}`);
    }
    quit();
  }

  // Install Record.md: now if nothing is being recorded, saved or processed, otherwise as
  // soon as that is done.
  function install() {
    if (!enabled || !payload || step === 'installing') return false;
    dismissed = false;
    if (!quiet(getState())) {
      if (step !== 'waiting') {
        step = 'waiting';
        log('Record.md will install when the recording is done');
        changed();
      }
      return false;
    }
    step = 'installing';
    changed();
    move().catch((error) => {
      log(`Record.md could not be installed: ${error.message}`);
      step = 'failed';
      changed();
    });
    return true;
  }

  return {
    start() {
      if (!enabled) return;
      void check();
      timers.push(setInterval(() => check(), CHECK_EVERY_MS));
      for (const timer of timers) timer.unref?.();
    },
    stop() {
      for (const timer of timers.splice(0)) clearInterval(timer);
    },
    // Called with every engine state: a waiting install goes ahead once Bloom is quiet.
    // Started on the next turn, as this runs while the state is being sent out.
    observe(state) {
      if (step !== 'waiting' || scheduled || !quiet(state)) return;
      scheduled = true;
      setImmediate(() => {
        scheduled = false;
        if (step === 'waiting') install();
      });
    },
    install,
    later() {
      if (step === 'installing' || step === 'waiting') return;
      dismissed = true;
      step = 'offered';
      changed();
    },
    shown,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    check, // for tests
  };
}

module.exports = {
  createRecordMdMove,
  FEED_URL,
  DOWNLOAD_PAGE,
};
