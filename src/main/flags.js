// Command-line and environment flags, and the paths this entry reads and writes.
const path = require('node:path');
const { app } = require('electron');

const ROOT = path.join(__dirname, '..');
const ASSETS = path.join(ROOT, 'assets');
const UI = path.join(ROOT, 'ui');
const PRELOAD = path.join(ROOT, 'preload.js');

// Flags that exist for the tests. A packaged app ignores them, so nothing in someone's
// shell or launch arguments can make their Record.md start empty or skip setup.
const TEST_ONLY = [
  'fresh',
  'fixture',
  'fixture-browser',
  'skip-onboarding',
  'keep-open',
  'capture-visible', // the main window and the tray panel in the system's screenshots while recording (windows.js)
];

// On when passed as --name, or as RECORD_MD_NAME=1 in the environment.
const flag = (name) =>
  !(app.isPackaged && TEST_ONLY.includes(name)) &&
  (process.argv.includes(`--${name}`) ||
    process.env[`RECORD_MD_${name.toUpperCase().replace(/-/g, '_')}`] === '1');

// A test build carries this in its package.json (build/dist.js, build/linux.cjs, build/windows.cjs);
// a release build never does.
const TEST_BUILD_FIELD = 'recordMdTestBuild';
const testBuild = () => {
  try {
    return require(path.join(ROOT, '..', 'package.json'))[TEST_BUILD_FIELD] === true;
  } catch {
    return false;
  }
};

// One update feed to read instead of the platform's own, for testing an update: only a run from
// source or a test build reads it (updater.js feedOverride), so nothing in a packaged release's
// launch environment can hold it on an older version.
const updateFeed = () =>
  require('./updater').feedOverride({ packaged: app.isPackaged, testBuild: testBuild(), env: process.env });

// Lets either theme be reviewed on any machine.
const forcedTheme = () =>
  flag('light') ? 'light' : flag('dark') ? 'dark' : null;

// Must run before anything reads the user-data path.
// A run driven by the tests rather than by a person.
const automated = () => flag('fresh') || flag('fixture');

// The folder is not the system default on purpose: the app this one replaced kept its key and
// database there, and this app never opens them (no legacy-data migration).
function separateUserData() {
  app.setName('Record.md');
  // Automated runs get their own folder: they must not read or write a person's data, and
  // they must be able to start while that person's Record.md is open (one instance per folder).
  const folder = automated() ? 'Record.md Test' : 'Record.md';
  app.setPath('userData', path.join(app.getPath('appData'), folder));
}

// null keeps preferences in memory only, so automation starts from defaults.
const prefsFile = () =>
  flag('fresh') ? null : path.join(app.getPath('userData'), 'prefs.json');

module.exports = {
  ASSETS,
  UI,
  PRELOAD,
  flag,
  testBuild,
  updateFeed,
  automated,
  forcedTheme,
  separateUserData,
  prefsFile,
};
