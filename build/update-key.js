// Create the feed key once outside the checkout. Keep a secure backup.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function updateKeyFile(env) {
  if (!env.RECORD_MD_UPDATE_KEY?.trim()) throw new Error('Set RECORD_MD_UPDATE_KEY to the private update key file.');
  return env.RECORD_MD_UPDATE_KEY;
}

function create(env = process.env) {
  const file = updateKeyFile(env);
  try {
    if (!fs.existsSync(file)) {
      const { privateKey } = crypto.generateKeyPairSync('ed25519');
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
    }
    const publicKey = crypto.createPublicKey(fs.readFileSync(file)).export({ type: 'spki', format: 'pem' });
    console.log('Public key for src/main/update-key.js:\n' + publicKey);
  } catch {
    throw new Error('Cannot create or read RECORD_MD_UPDATE_KEY.');
  }
}

if (require.main === module) create();
module.exports = { updateKeyFile, create };
