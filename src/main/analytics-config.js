// Whether usage data is sent at all, and with what. Off unless every one of these holds: the app
// is packaged, it is not a test build (flags.js testBuild) nor an automated or CI run,
// RECORD_MD_ANALYTICS is not 0, and the release build wrote analytics.json beside the app (build/analytics-config.js) with the project key and
// the proxy's address. A test build never has that file, nor does a run from source. The values
// come from the release Mac's environment at build time and are never in the repository.
const fs = require('node:fs');
const path = require('node:path');

const FILE = 'analytics.json';
const KEY_PATTERN = /^[A-Za-z0-9]{20,64}$/; // an Amplitude project (ingestion) key

// An https address with no name, password, query or fragment, or null.
function validServerUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 300) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return null;
    return u.href;
  } catch {
    return null;
  }
}

// The file's contents checked field by field: { apiKey, serverUrl } or null.
function parseConfig(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const apiKey = typeof data.api_key === 'string' && KEY_PATTERN.test(data.api_key) ? data.api_key : null;
  const serverUrl = validServerUrl(data.server_url);
  if (!apiKey || !serverUrl) return null;
  return { apiKey, serverUrl };
}

// { on, why, apiKey, serverUrl }.
function resolveConfig({
  packaged = false,
  testBuild = false, // the test build's own mark in package.json (flags.js)
  automated = false,
  env = process.env,
  resourcesPath = process.resourcesPath,
  read = (file) => fs.readFileSync(file, 'utf8'),
} = {}) {
  const off = (why) => ({ on: false, why, apiKey: null, serverUrl: null });
  if (!packaged) return off('development');
  if (testBuild) return off('test build');
  if (automated) return off('automated run');
  if (env.CI) return off('continuous integration');
  if (env.RECORD_MD_ANALYTICS === '0') return off('turned off by RECORD_MD_ANALYTICS');
  if (!resourcesPath) return off('no build settings');
  let text;
  try {
    text = read(path.join(resourcesPath, FILE));
  } catch {
    return off('no analytics settings in this build');
  }
  const config = parseConfig(text);
  if (!config) return off('the build settings are incomplete');
  return { on: true, why: 'release', ...config };
}

module.exports = { FILE, KEY_PATTERN, parseConfig, resolveConfig, validServerUrl };
