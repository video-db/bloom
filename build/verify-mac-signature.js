const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { macSigner } = require('./preflight');
const { developerIdRequirement } = require('../src/main/updater');
const { bundleId, developerIdTeam } = require('../src/main/update-signers');

function configuredSigner(env = process.env) {
  return macSigner(require('../package.json').version, env);
}

function checked(run, tool, args, failure) {
  try {
    return run(tool, args, { stdio: 'pipe', timeout: 300000, killSignal: 'SIGKILL' });
  } catch {
    throw new Error(failure);
  }
}

function details(file, label, display) {
  try {
    const result = display('codesign', ['--display', '--verbose=4', file], { encoding: 'utf8', timeout: 60000 });
    if (!result.error && result.status === 0) return result.stderr;
  } catch { /* Do not expose the command. */ }
  throw new Error(label + ': cannot read signature.');
}

function checkRuntime(text, label) {
  if (!/^CodeDirectory .*flags=\S*\([^)]*\bruntime\b/m.test(text))
    throw new Error(label + ': missing hardened runtime.');
  if (!/^Timestamp=\S/m.test(text)) throw new Error(label + ': missing secure timestamp.');
}

function checkDeveloperId(file, label, text, { signer, run, dmg }) {
  if (/^Signature=adhoc$/m.test(text)) throw new Error(label + ': Ad hoc signature. A Developer ID build is required.');
  if (!/^[A-F0-9]{40}$/.test(signer)) throw new Error('Invalid release fingerprint.');
  for (const [requirement, reason] of [
    [`certificate leaf = H"${signer}"`, 'wrong signer fingerprint'],
    [developerIdRequirement(bundleId, developerIdTeam), 'does not meet the Developer ID requirement'],
  ]) {
    checked(run, 'codesign', ['--verify', '-R=' + requirement, file], label + ': ' + reason + '.');
  }
  checkRuntime(text, label);
  checked(run, 'xcrun', ['stapler', 'validate', file], label + ': missing or invalid stapled ticket.');
  const assessment = dmg ? ['open', '--context', 'context:primary-signature'] : ['exec'];
  checked(run, 'spctl', ['--assess', '--type', ...assessment, file], label + ': Gatekeeper refused it.');
}

function verifyDmg(file, { signer, run = execFileSync, display = spawnSync }) {
  checked(run, 'codesign', ['--verify', '--strict', file], 'DMG: expected a signed Developer ID disk image, not an ad hoc build.');
  checkDeveloperId(file, 'DMG', details(file, 'DMG', display), { signer, run, dmg: true });
}

// Only local packaging may pass null to check an ad hoc seal.
function verifyMacSignature(app, {
  signer = configuredSigner(), run = execFileSync, display = spawnSync, label = 'Mac app',
} = {}) {
  checked(run, 'codesign', ['--verify', '--deep', '--strict', app], label + ': invalid app seal.');
  const text = details(app, label, display);
  if (!text.split('\n').includes('Identifier=' + bundleId) ||
      !/^Info.plist entries=/m.test(text) || !/^Sealed Resources version=/m.test(text))
    throw new Error(label + ': signature must bind Record.md’s identifier, Info.plist and resources.');
  if (signer !== null) {
    checkDeveloperId(app, label, text, { signer, run });
    const recorder = path.join(app, 'Contents/Resources/app.asar.unpacked/node_modules/videodb-capture/bin/VideoDBCapture.app/Contents/MacOS');
    for (const name of ['capture', 'librecorder.dylib']) {
      const target = label + ' ' + name;
      checkRuntime(details(path.join(recorder, name), target, display), target);
    }
  }
  return text.match(/^CDHash=([a-f0-9]+)$/mi)?.[1];
}

function verifyDelivery(file, { version, arch, signer, run = execFileSync, display = spawnSync }) {
  const dmg = file.endsWith('.dmg');
  const label = dmg ? 'App in DMG' : 'App in ZIP';
  if (!signer) throw new Error('Mac updates require a Developer ID build.');
  if (dmg) verifyDmg(file, { signer, run, display });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-check-'));
  const app = path.join(dir, 'Record.md.app');
  let mounted = false;
  try {
    if (dmg) {
      checked(run, 'hdiutil', ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', dir, file], 'Cannot mount DMG.');
      mounted = true;
    } else {
      checked(run, 'ditto', ['-x', '-k', file, dir], 'Cannot extract ZIP.');
    }
    if (!fs.lstatSync(app, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Expected a packaged Record.md app.');
    const hash = verifyMacSignature(app, { signer, run, display, label });
    if (!hash) throw new Error('Missing Mac code directory hash.');
    const plist = path.join(app, 'Contents', 'Info.plist');
    const read = key => checked(run, 'plutil', ['-extract', key, 'raw', '-o', '-', plist], 'Cannot read app version.').toString().trim();
    const binary = path.join(app, 'Contents', 'MacOS', read('CFBundleExecutable'));
    const cpu = checked(run, 'lipo', ['-archs', binary], 'Cannot read Mac architecture.').toString().trim();
    if (read('CFBundleShortVersionString') !== version || cpu !== (arch === 'x64' ? 'x86_64' : arch))
      throw new Error('Wrong Mac version or architecture in ' + path.basename(file));
    return hash;
  } finally {
    if (mounted) checked(run, 'hdiutil', ['detach', dir], 'Cannot detach DMG.');
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { verifyMacSignature, verifyDelivery, verifyDmg, configuredSigner };
if (require.main === module) verifyMacSignature(process.argv[2]);
