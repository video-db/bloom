// Rehearsal keys are independent of the release key and stay outside packaged sources.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { PUBLIC_KEY } = require('../src/main/update-key');

const format = { type: 'spki', format: 'pem' };
const keyDir = root => path.join(root, 'dist-test', 'test-keys');

function init(root) {
  const dir = keyDir(root);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(path.join(dir, 'private.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }),
    { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(path.join(dir, 'public.pem'), publicKey.export(format), { flag: 'wx' });
}

function testPublicKey(root) {
  const key = crypto.createPublicKey(fs.readFileSync(path.join(keyDir(root), 'public.pem')));
  if (key.asymmetricKeyType !== 'ed25519' || key.equals(crypto.createPublicKey(PUBLIC_KEY)))
    throw new Error('Expected a separate Ed25519 test identity.');
  return key.export(format);
}

function keyId(pem) {
  return crypto.createHash('sha256').update(pem).digest('hex');
}

// Only change the temporary copy. Ordinary test builds without a rehearsal key cannot feed updates.
function configureClient(root, copy) {
  if (!fs.existsSync(path.join(keyDir(root), 'public.pem'))) return;
  const pem = testPublicKey(root);
  fs.writeFileSync(path.join(copy, 'src/main/update-key.js'), 'exports.PUBLIC_KEY = ' + JSON.stringify(pem) + ';\n');
  return keyId(pem);
}

function testIdentity(root) {
  const publicKey = testPublicKey(root);
  const key = crypto.createPrivateKey(fs.readFileSync(path.join(keyDir(root), 'private.pem')));
  if (crypto.createPublicKey(key).export(format) !== publicKey)
    throw new Error('Mismatched test key pair.');
  return { key, publicKey, testKeyId: keyId(publicKey) };
}

module.exports = { init, configureClient, testIdentity };
