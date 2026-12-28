// Electron fuses: switches compiled into the Electron binary that nothing at run time can turn
// back on. build/afterPack.js sets them in every packaged Record.md (on the Mac before signing,
// since writing them changes the binary) and reads them back; build/publish-update.js refuses
// a release whose packages do not report them.
const { FuseV1Options, FuseVersion, flipFuses, getCurrentFuseWire } = require('@electron/fuses');
const { FuseState } = require('@electron/fuses/dist/constants');

// The same set for release and test builds: no test route needs Node's inspector or RunAsNode.
// The walkthroughs drive the unpackaged Electron from node_modules, and checks of installed
// copies use Chromium's --remote-debugging-port, which these fuses leave alone.
function fuseSettings(platform) {
  if (!['mac', 'windows', 'linux'].includes(platform)) throw new Error('Unknown fuse platform ' + platform);
  return {
    // No other program can run its own script as Record.md, with its name and permissions.
    RunAsNode: false,
    // Off: encrypting Chromium's cookie store would make it depend on the Mac Keychain or the Linux
    // keyring, which Record.md avoids; no sign-in or session lives in its cookies.
    EnableCookieEncryption: false,
    EnableNodeOptionsEnvironmentVariable: false,
    EnableNodeCliInspectArguments: false,
    // electron-builder 24 writes the app.asar header hash only into the Mac Info.plist. Windows
    // reads it from an executable resource that this version does not write, so the check would
    // stop Record.md from starting there; Electron has no such check on Linux.
    EnableEmbeddedAsarIntegrityValidation: platform === 'mac',
    OnlyLoadAppFromAsar: true,
    // The interface is ES modules in a page opened from a file (src/main/windows.js loadFile);
    // without these privileges Chromium refuses module scripts from a file:// page.
    GrantFileProtocolExtraPrivileges: true,
  };
}

// The @electron/fuses configuration for flipFuses. Fuses not named keep Electron's default.
function fuseConfig(platform) {
  const config = { version: FuseVersion.V1 };
  for (const [name, on] of Object.entries(fuseSettings(platform))) config[FuseV1Options[name]] = on;
  return config;
}

// The named fuses as a binary reports them, or a reason it does not match.
function compareFuses(wire, platform) {
  if (String(wire?.version) !== FuseVersion.V1) return { reason: 'unknown Electron fuse version' };
  const states = {};
  for (const [name, on] of Object.entries(fuseSettings(platform))) {
    const state = wire[FuseV1Options[name]];
    states[name] = state === FuseState.ENABLE ? true : state === FuseState.DISABLE ? false : null;
    if (states[name] !== on) return { reason: `${name} is ${states[name] === null ? 'not set' : states[name] ? 'on' : 'off'}` };
  }
  return { states };
}

// Checks states recorded beside a Windows or Linux installer (see build/source-stamp.cjs).
function checkFuseStates(states, platform, label) {
  const expected = fuseSettings(platform);
  for (const [name, on] of Object.entries(expected))
    if (states?.[name] !== on) throw new Error(`${label} does not report Electron fuse ${name} ${on ? 'on' : 'off'}.`);
}

// target: the .app on the Mac, or the Windows or Linux executable.
async function readFuses(target, platform, { read = getCurrentFuseWire, label = target } = {}) {
  const { states, reason } = compareFuses(await read(target), platform);
  if (reason) throw new Error(`Electron fuses are not set in ${label}: ${reason}.`);
  return states;
}

async function applyFuses(target, platform, { flip = flipFuses, read = getCurrentFuseWire } = {}) {
  await flip(target, fuseConfig(platform));
  return readFuses(target, platform, { read });
}

module.exports = { fuseSettings, fuseConfig, readFuses, applyFuses, checkFuseStates };
