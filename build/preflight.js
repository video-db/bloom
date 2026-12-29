const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { signingIdentity } = require('./signing-identity');

const ROOT = path.resolve(__dirname, '..');
const HOST = 'https://artifacts.videodb.io/record.md';

function releaseIdentity(version) {
  return require('./release-identity.json')[version.split('.').slice(0, 2).join('.')];
}

function expectedSigner(version, selection) {
  const allowed = releaseIdentity(version)?.signingSha1;
  const hash = selection?.toUpperCase() ?? allowed?.[0];
  if (!/^[A-F0-9]{40}$/.test(hash) || !allowed?.includes(hash))
    throw new Error('No approved release certificate for this version and selection.');
  return hash;
}

// Test versions may be arbitrary. Approve the signer against the checkout's release line.
function macSigner(version, env) {
  const selection = env.RECORD_MD_SIGNING_SHA1;
  const profile = env.RECORD_MD_NOTARY_PROFILE;
  if (env.RECORD_MD_TEST_BUILD === '1') {
    if (selection === undefined && profile === undefined) return null;
    if (!selection || !profile?.trim())
      throw new Error('Set both RECORD_MD_SIGNING_SHA1 and RECORD_MD_NOTARY_PROFILE for a Developer ID test build.');
  }
  return expectedSigner(version, selection);
}

function checkSource(root, version, git = (...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json')));
  if (version !== pkg.version || !/^\d+\.\d+\.\d+$/.test(version))
    throw new Error('Release version must match package.json.');
  const branch = 'release/' + version;
  const remote = 'refs/remotes/origin/' + branch;
  // An explicit refspec fails if the branch was deleted, even with a stale tracking ref.
  git('fetch', '-q', 'origin', '+refs/heads/' + branch + ':' + remote);
  if (git('status', '--porcelain', '--untracked-files=all'))
    throw new Error('Release requires a clean checkout.');
  const sha = git('rev-parse', 'HEAD');
  if (!/^[a-f0-9]{40}$/.test(sha) || sha !== git('rev-parse', remote))
    throw new Error('HEAD must match fetched origin/' + branch + '.');
  return { branch, sha };
}

function checkAttemptSource(root, attempt, git) {
  const { branch, sha } = checkSource(root, attempt.version, git);
  if (attempt.branch !== branch || attempt.sha !== sha)
    throw new Error('Attempt does not match the fetched release branch and commit.');
}

function checkInputs(root) {
  const read = name => fs.readFileSync(path.join(root, name));
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  const { version } = pkg;
  if (!/^\d+\.\d+\.\d+$/.test(version) || version !== lock.version || version !== lock.packages[''].version)
    throw new Error('Package and lock versions must agree.');
  const sdk = pkg.dependencies['videodb-capture'];
  const pin = lock.packages['node_modules/videodb-capture'];
  if (!/^file:vendor\/[^/]+\.tgz$/.test(sdk) || sdk !== pin.resolved ||
      sdk !== lock.packages[''].dependencies['videodb-capture'] ||
      pin.integrity !== 'sha512-' + crypto.createHash('sha512').update(read(sdk.slice(5))).digest('base64'))
    throw new Error('SDK tarball does not match the SHA-512 lock.');
  return version;
}

function checkKey(publicKey, privateFile, version) {
  const bundled = crypto.createPublicKey(publicKey);
  if (bundled.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 update key.');
  if (version !== undefined) {
    const spki = bundled.export({ type: 'spki', format: 'der' });
    const digest = crypto.createHash('sha256').update(spki).digest('hex');
    if (digest !== releaseIdentity(version)?.updateSpkiSha256)
      throw new Error('Bundled update key does not match the approved release line.');
  }
  if (privateFile === undefined) return;
  let key;
  try {
    key = crypto.createPrivateKey(fs.readFileSync(privateFile));
  } catch {
    throw new Error('Cannot read the private key from RECORD_MD_UPDATE_KEY.');
  }
  const exported = crypto.createPublicKey(key).export({ type: 'spki', format: 'pem' });
  if (exported !== publicKey)
    throw new Error('Update key does not match the bundled public key.');
  return key;
}

// Reserve even failed builds. Replacing dist/release must never free an attempt number.
function reserve(dist, { version, attempt, sha }, target) {
  const dir = path.join(dist, 'attempts', 'v' + version, String(attempt));
  const current = path.join(dist, 'release', 'attempt.json');
  if (fs.existsSync(current)) {
    const previous = JSON.parse(fs.readFileSync(current));
    if (previous.version === version && previous.attempt === attempt)
      throw new Error('Release attempt already exists.');
  }
  if (fs.existsSync(path.join(dir, 'attempt.json'))) throw new Error('Release attempt already exists.');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, target), sha + '\n', { flag: 'wx' });
  return dir;
}

function preflight(target, {
  root = ROOT, env = process.env, platform = process.platform, identity = signingIdentity,
  git, history = require('./mac-signing').checkNotary,
} = {}) {
  const publish = target === 'publish';
  const test = env.RECORD_MD_TEST_BUILD === '1';
  if (env.RECORD_MD_TEST_BUILD !== undefined && (!test || publish))
    throw new Error('Use RECORD_MD_TEST_BUILD=1 only for test builds. Publish refuses test mode.');
  if (!test) {
    const overrides = [
      'UPDATE_FEED', 'UPDATE_BASE', 'DOCK_TEST_DIR', 'ELECTRON_PATH', 'PLAYWRIGHT_MODULE',
      'STYLE_SNAPSHOT', 'UI_EVIDENCE', 'FRESH', 'FIXTURE', 'FIXTURE_BROWSER', 'SKIP_ONBOARDING', 'KEEP_OPEN',
    ].map(name => 'RECORD_MD_' + name);
    for (const name of Object.keys(env)) {
      if (name.startsWith('RECORD_MD_TEST_') || overrides.includes(name))
        throw new Error(name + ' is set for a release.');
    }
  }
  const version = checkInputs(root);
  const { PUBLIC_KEY } = require(path.join(root, 'src/main/update-key.js'));
  const source = test ? {} : checkSource(root, version, git);
  if ((publish || target === 'mac') && platform !== 'darwin')
    throw new Error('Mac release packaging requires macOS.');
  const privateFile = publish ? require('./update-key').updateKeyFile(env) : undefined;
  const key = checkKey(PUBLIC_KEY, privateFile, version);
  const attempt = Number(env.RECORD_MD_ATTEMPT);
  if (!test && (!Number.isSafeInteger(attempt) || attempt < 1 || String(attempt) !== env.RECORD_MD_ATTEMPT))
    throw new Error('Set RECORD_MD_ATTEMPT to a fresh positive integer.');
  const signer = publish || target === 'mac' ? macSigner(version, env) : null;
  if (target === 'mac' && signer) {
    if (!env.RECORD_MD_NOTARY_PROFILE?.trim()) throw new Error('Set RECORD_MD_NOTARY_PROFILE.');
    if (identity(signer)?.hash !== signer) throw new Error('Missing Developer ID signing identity.');
    history(env.RECORD_MD_NOTARY_PROFILE);
  }
  if (test) {
    console.warn('TEST BUILD — never publish this output.');
    return { version, test, signer };
  }
  const stamp = { version, ...source, attempt, test };
  const dir = reserve(path.join(root, 'dist'), stamp, target);
  return { ...stamp, signer, key, dir };
}

module.exports = { preflight, macSigner, checkAttemptSource, expectedSigner, checkKey, reserve, HOST };
