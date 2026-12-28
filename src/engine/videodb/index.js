const path = require('node:path');
const { createVideoDBService } = require('./service');
const { createCredentialStore } = require('./credentials');
const { createOperationJournal } = require('./journal');
const { pinFolder } = require('./files');

// The folder for the account's sign-in, operations and recording cache. It keeps the name it had
// when Record.md could also use VideoDB's development servers, so installed copies keep their data.
const dataFolder = (dataDir) => path.join(dataDir, 'videodb-prod');

// Compose only in Electron main, after app readiness. Construction makes no network calls.
// VideoDB's SDK takes a tenth of a second or more to load, so it is loaded when it is first
// used (signing in, or the saved key's check), not before Record.md's first window.
function createVideoDBBoundary({
  dataDir,
  sdk,
  loadSdk = () => sdk || require('videodb-capture'),
  captureSdk,
  timeoutMs,
}) {
  const directory = dataFolder(dataDir);
  pinFolder(directory); // as it is at launch: a folder replaced later is never written in
  let main = null;
  const loaded = () => (main ||= loadSdk());
  const { CaptureClient } = captureSdk || require('videodb-capture/capture');
  return createVideoDBService({
    connect: (...args) => loaded().connect(...args),
    CaptureClient,
    // The editor's classes, read from the SDK when a version is made.
    editor: new Proxy({}, { get: (_target, name) => loaded()[name] }),
    credentials: createCredentialStore({
      file: path.join(directory, 'credentials.json'),
      legacyFile: path.join(directory, 'key.enc'),
    }),
    journal: createOperationJournal(path.join(directory, 'operations.json')),
    timeoutMs,
  });
}

module.exports = { createVideoDBBoundary, dataFolder };
