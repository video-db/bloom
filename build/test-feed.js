// Keep single-platform update rehearsals out of dist/release.
const path = require('node:path');
const { preflight } = require('./preflight');
const { prepare } = require('./publish-update');
const { init } = require('./test-identity');
const root = path.resolve(__dirname, '..');
const command = process.argv[2];
if (process.env.RECORD_MD_TEST_BUILD !== '1' || !['init', 'mac', 'linux', 'win32'].includes(command) || process.platform !== 'darwin')
  throw new Error('On Mac: RECORD_MD_TEST_BUILD=1 node build/test-feed.js init|mac|linux|win32');
const test = preflight('test-feed');
if (command === 'init') init(root);
else prepare({
  ...test, only: command === 'win32' ? 'win' : command,
  version: process.env.RECORD_MD_TEST_VERSION || test.version,
  host: process.env.RECORD_MD_UPDATE_BASE,
});
