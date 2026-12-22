const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { expectedSigner } = require('./preflight');

function configuredSigner() {
  return expectedSigner(require('../package.json').version, process.env.RECORD_MD_SIGNING_SHA1);
}

// Only local packaging may pass null to check an ad hoc seal.
function verifyMacSignature(app, {
  expectedId = 'com.videodb.record-md', signer = configuredSigner(), run = execFileSync, display = spawnSync,
} = {}) {
  const args = ['--verify', '--deep', '--strict'];
  if (signer !== null) {
    if (!/^[A-F0-9]{40}$/.test(signer)) throw new Error('Invalid release fingerprint.');
    // Let codesign enforce the leaf certificate on the outer app, independent of its name.
    args.push('-R', `=certificate leaf = H"${signer}"`);
  }
  run('codesign', [...args, app]);
  // codesign writes display details to stderr.
  const result = display('codesign', ['--display', '--verbose=4', app], { encoding: 'utf8' });
  if (result.error) throw result.error;
  const details = result.stderr;
  if (signer !== null && /^Signature=adhoc$/m.test(details)) throw new Error('Ad hoc signature.');
  if (result.status !== 0 || !details.split('\n').includes('Identifier=' + expectedId) ||
      !/^Info.plist entries=/m.test(details) || !/^Sealed Resources version=/m.test(details))
    throw new Error('Packaged app signature must bind Record.md’s identifier, Info.plist and resources.');
  return details.match(/^CDHash=([a-f0-9]+)$/mi)?.[1];
}

function verifyDelivery(file, { version, arch, signer, run = execFileSync, display = spawnSync }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-check-'));
  const app = path.join(dir, 'Record.md.app');
  let mounted = false;
  try {
    if (file.endsWith('.dmg')) {
      run('hdiutil', ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', dir, file]);
      mounted = true;
    } else {
      run('ditto', ['-x', '-k', file, dir]);
    }
    if (!fs.lstatSync(app).isDirectory()) throw new Error('Expected a packaged Record.md app.');
    const hash = verifyMacSignature(app, { signer, run, display });
    if (!hash) throw new Error('Missing Mac code directory hash.');
    const plist = path.join(app, 'Contents', 'Info.plist');
    const read = key => run('plutil', ['-extract', key, 'raw', '-o', '-', plist]).toString().trim();
    const binary = path.join(app, 'Contents', 'MacOS', read('CFBundleExecutable'));
    const cpu = run('lipo', ['-archs', binary]).toString().trim();
    if (read('CFBundleShortVersionString') !== version || cpu !== (arch === 'x64' ? 'x86_64' : arch))
      throw new Error('Wrong Mac version or architecture in ' + path.basename(file));
    return hash;
  } finally {
    if (mounted) run('hdiutil', ['detach', dir]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { verifyMacSignature, verifyDelivery };
if (require.main === module) {
  const test = process.env.RECORD_MD_TEST_BUILD === '1';
  if (test) console.warn('TEST ONLY — checking the seal without a release identity.');
  verifyMacSignature(process.argv[2], test ? { signer: null } : {});
}
