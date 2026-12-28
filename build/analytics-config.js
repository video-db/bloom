// Usage data's settings for a release build, from the release Mac's environment (never from the
// repository): the Amplitude project key, VideoDB's proxy address, the account-key salt and,
// optionally, the VideoDB team's user IDs, which are written only as salted keys.
//   RECORD_MD_ANALYTICS_KEY, RECORD_MD_ANALYTICS_URL, RECORD_MD_ANALYTICS_SALT: all or none.
//   RECORD_MD_ANALYTICS_TEAM: VideoDB user IDs (u-…), separated by commas or spaces.
// The release builders (dist.js, windows.cjs, linux.cjs) stage them in a private temporary file
// for electron-builder's run, and afterPack.js puts them beside the app as analytics.json. A test
// build and `npm run pack` never get them, so they send nothing. No value is ever printed.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  FILE,
  KEY_PATTERN,
  VIDEODB_USER,
  SALT_MIN,
  accountKey,
  parseConfig,
  validServerUrl,
  validSalt,
} = require('../src/main/analytics-config');

const NAMES = ['RECORD_MD_ANALYTICS_KEY', 'RECORD_MD_ANALYTICS_URL', 'RECORD_MD_ANALYTICS_SALT'];
const TEAM = 'RECORD_MD_ANALYTICS_TEAM';
const STAGED = 'RECORD_MD_ANALYTICS_STAGED'; // set by the builders for electron-builder's run only

// The settings to write, or null when none are set. Throws on a partial or malformed set.
function analyticsSettings(env = process.env) {
  const set = NAMES.filter((name) => env[name]);
  if (!set.length) {
    if (env[TEAM]) throw new Error(`${TEAM} is set without ${NAMES.join(', ')}.`);
    return null;
  }
  if (set.length !== NAMES.length) throw new Error(`Set all of ${NAMES.join(', ')}, or none of them.`);
  const [key, url, salt] = NAMES.map((name) => env[name]);
  if (!KEY_PATTERN.test(key)) throw new Error('RECORD_MD_ANALYTICS_KEY is not an Amplitude project key.');
  if (!validServerUrl(url)) throw new Error('RECORD_MD_ANALYTICS_URL must be an https address without a query.');
  if (!validSalt(salt)) throw new Error(`RECORD_MD_ANALYTICS_SALT must be ${SALT_MIN} to 256 characters.`);
  const ids = String(env[TEAM] || '').split(/[\s,]+/).filter(Boolean);
  if (ids.some((id) => !VIDEODB_USER.test(id)))
    throw new Error(`${TEAM} may hold only VideoDB user IDs (u-…), separated by commas or spaces.`);
  return {
    api_key: key,
    server_url: validServerUrl(url),
    salt,
    team: [...new Set(ids.map((id) => accountKey(id, salt)))],
  };
}

// For a release build: the settings in an owner-only temporary file, { env, line, remove }.
// env: what to add to electron-builder's environment. line: what the build says about it.
function stageAnalytics(release, env = process.env) {
  const none = (line) => ({ env: {}, line, remove() {} });
  if (release?.test) {
    const named = [...NAMES, TEAM].some((name) => env[name]);
    return none(`analytics: off (test build${named ? '; the analytics variables are ignored' : ''})`);
  }
  const settings = analyticsSettings(env);
  if (!settings) return none('analytics: absent (this build sends no usage data)');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-analytics-'));
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, FILE);
  fs.writeFileSync(file, JSON.stringify(settings), { mode: 0o600 });
  return {
    env: { [STAGED]: file },
    line: `analytics: present (${settings.team.length} team account${settings.team.length === 1 ? '' : 's'})`,
    remove: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

// afterPack: the staged settings beside the app, checked again, or nothing. resourcesDir: the
// packaged app's resources folder. True when written.
function placeAnalytics(resourcesDir, env = process.env) {
  const target = path.join(resourcesDir, FILE);
  fs.rmSync(target, { force: true });
  const staged = env[STAGED];
  if (!staged) return false;
  const text = fs.readFileSync(staged, 'utf8');
  if (!parseConfig(text)) throw new Error('The staged analytics settings are incomplete.');
  fs.writeFileSync(target, text, { mode: 0o644 });
  return true;
}

module.exports = { NAMES, TEAM, STAGED, analyticsSettings, stageAnalytics, placeAnalytics };
