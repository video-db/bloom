const path = require('node:path');
const { createVideoDBService } = require('./service');
const { createCredentialStore } = require('./credentials');
const { createOperationJournal } = require('./journal');

// The folder for the account's sign-in, operations and recording cache. It keeps the name it had
// when Record.md could also use VideoDB's development servers, so installed copies keep their data.
const dataFolder = (dataDir) => path.join(dataDir, 'videodb-prod');

// Compose only in Electron main, after app readiness. Construction makes no network calls.
function createVideoDBBoundary({
  dataDir,
  sdk,
  captureSdk,
  timeoutMs,
}) {
  const directory = dataFolder(dataDir);
  const main = sdk || require('videodb-capture');
  const { connect } = main;
  const { CaptureClient } = captureSdk || require('videodb-capture/capture');
  return createVideoDBService({
    connect,
    CaptureClient,
    editor: main,
    credentials: createCredentialStore({
      file: path.join(directory, 'credentials.json'),
      legacyFile: path.join(directory, 'key.enc'),
    }),
    journal: createOperationJournal(path.join(directory, 'operations.json')),
    timeoutMs,
  });
}

module.exports = { createVideoDBBoundary, dataFolder };
