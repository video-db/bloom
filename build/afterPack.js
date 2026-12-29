const fs = require('fs');
const path = require('path');
const { finishApp } = require('./mac-signing');
const { configuredSigner } = require('./verify-mac-signature');
const { Arch } = require('electron-builder');
const { applyFuses } = require('./fuses');
const { placeAnalytics } = require('./analytics-config');
const {
  prepareMacRecorder,
  hasArchitecture,
} = require('./prepare-mac-recorder');

/**
 * electron-builder afterPack hook.
 *
 * 0. Puts a release build's usage-data settings beside the app (build/analytics-config.js),
 *    before the Mac signature seals the app's resources
 * 1. Sets Record.md's Electron fuses (build/fuses.js) on every platform and reads them back
 * 2. Adds the microphone usage description to VideoDBCapture.app Info.plist
 * 3. Signs all nested code and the outer app, binding Record.md's Info.plist and identity.
 *    Signing only the recorder leaves the outer executable identified as Electron;
 *    macOS then attributes capture to an independent executable-path permission.
 */
module.exports = async function afterPack(context) {
  const appOutDir = context.appOutDir;
  const platform = context.packager.platform.name;

  console.log('Platform:', platform);

  const appName = context.packager.appInfo.productFilename;
  const fuses = (target) =>
    applyFuses(target, platform).then((states) => console.log('Electron fuses:', JSON.stringify(states)));
  const resources =
    platform === 'mac'
      ? path.join(appOutDir, `${appName}.app`, 'Contents', 'Resources')
      : path.join(appOutDir, 'resources');
  if (placeAnalytics(resources)) console.log('Usage-data settings placed beside the app.');

  // Linux: the update helper must stay executable; dpkg makes it root's when installed.
  if (platform === 'linux') {
    const helper = path.join(appOutDir, 'resources', 'install-update');
    if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
    await fuses(path.join(appOutDir, context.packager.executableName));
    return;
  }
  // Windows: electron-builder edits the executable's resources after this hook, so build/windows.cjs
  // reads the fuses back again from the finished executable.
  if (platform === 'windows') {
    await fuses(path.join(appOutDir, `${appName}.exe`));
    return;
  }
  if (platform !== 'mac') return;

  const resourcesPath = path.join(
    appOutDir,
    `${appName}.app`,
    'Contents',
    'Resources',
  );
  const unpackedPath = path.join(resourcesPath, 'app.asar.unpacked');

  const videodbAppBundle = path.join(
    unpackedPath,
    'node_modules',
    'videodb-capture',
    'bin',
    'VideoDBCapture.app',
  );
  const arch = Arch[context.arch];
  await prepareMacRecorder(videodbAppBundle, arch);
  if (
    !hasArchitecture(
      path.join(appOutDir, `${appName}.app`, 'Contents', 'MacOS', appName),
      arch,
    )
  )
    throw new Error(`Packaged Electron executable does not support ${arch}`);
  const macosDir = path.join(videodbAppBundle, 'Contents', 'MacOS');
  const infoPlistPath = path.join(videodbAppBundle, 'Contents', 'Info.plist');

  const capturePath = path.join(macosDir, 'capture');
  const librecorderPath = path.join(macosDir, 'librecorder.dylib');

  if (!fs.existsSync(capturePath)) {
    throw new Error('Capture binary missing from packaged Record.md app.');
  }

  // --- Set permissions ---
  fs.chmodSync(capturePath, 0o755);
  console.log('Set capture binary permissions to 755');

  if (fs.existsSync(librecorderPath)) {
    fs.chmodSync(librecorderPath, 0o644);
    console.log('Set librecorder.dylib permissions to 644');
  }

  // --- Patch Info.plist with the microphone usage description ---
  if (fs.existsSync(infoPlistPath)) {
    try {
      let plistContent = fs.readFileSync(infoPlistPath, 'utf8');

      if (!plistContent.includes('NSMicrophoneUsageDescription')) {
        plistContent = plistContent.replace(
          '</dict>',
          '    <key>NSMicrophoneUsageDescription</key>\n' +
            '    <string>Record.md needs microphone access to record your voice.</string>\n' +
            '</dict>',
        );
        fs.writeFileSync(infoPlistPath, plistContent);
        console.log(
          'Patched VideoDBCapture Info.plist with the microphone usage description',
        );
      }
    } catch (err) {
      throw new Error('Failed to patch capture permissions.', { cause: err });
    }
  } else {
    throw new Error('Capture Info.plist missing from packaged Record.md app.');
  }

  const appPath = path.join(appOutDir, `${appName}.app`);
  // Writing the fuses changes Electron's framework binary.
  await fuses(appPath);
  const env = process.env;
  // dist always passes the approved fingerprint for a release. Local packs default to ad hoc.
  const signer = env.RECORD_MD_TEST_BUILD === '1' || env.RECORD_MD_SIGNING_SHA1 !== undefined
    ? configuredSigner(env) : null;
  await finishApp(appPath, { signer, profile: env.RECORD_MD_NOTARY_PROFILE });
  console.log('Verified complete Record.md bundle signature.');
};
