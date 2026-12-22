// Keep single-platform update rehearsals out of dist/release.
const { preflight, checkKey, HOST } = require('./preflight');
const { prepare } = require('./publish-update');
const only = { linux: 'linux', win32: 'win' }[process.argv[2]];
if (process.env.RECORD_MD_TEST_BUILD !== '1' || !['linux', 'win'].includes(only) || process.platform !== 'darwin')
  throw new Error('On Mac: RECORD_MD_TEST_BUILD=1 node build/test-feed.js linux|win32');
const test = preflight('test-feed');
prepare({
  ...test, only,
  version: process.env.RECORD_MD_TEST_VERSION || test.version,
  host: process.env.RECORD_MD_UPDATE_BASE || HOST,
  key: checkKey(require('../src/main/update-key').PUBLIC_KEY, require('./update-key').KEY_FILE),
});
