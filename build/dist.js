const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { preflight } = require('./preflight');
const { stageBuild } = require('./source-stamp.cjs');
const { stageAnalytics } = require('./analytics-config');
const { configureClient } = require('./test-identity');
const { finishDmg } = require('./mac-signing');

function packageMac(cwd, args, env) {
  try {
    execFileSync(process.execPath, [require.resolve('electron-builder/cli.js'), ...args],
      { cwd, stdio: 'inherit', env });
  } catch {
    throw new Error('Mac packaging failed.');
  }
}

// A rehearsal must never replace the public key in the checkout, even briefly.
function testProject(root, copy, release) {
  for (const name of ['package.json', 'package-lock.json', 'src', 'build', 'vendor', 'node_modules']) {
    fs.cpSync(fs.realpathSync(path.join(root, name)), path.join(copy, name), {
      recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE,
    });
  }
  release.testKeyId = configureClient(root, copy);
}

function build(release, args, {
  root = path.resolve(__dirname, '..'), env = process.env, pack = packageMac, finish = finishDmg,
} = {}) {
  if (!release.test && args.length) throw new Error('Release dist builds both Mac architectures without overrides.');
  if (args.some(arg => !['--mac', 'dmg', '--arm64', '--x64'].includes(arg)))
    throw new Error('Test dist accepts only Mac DMG and architecture options.');
  if (release.test && env.RECORD_MD_TEST_VERSION !== undefined) {
    if (!/^\d+\.\d+\.\d+$/.test(env.RECORD_MD_TEST_VERSION)) throw new Error('RECORD_MD_TEST_VERSION must be x.y.z');
    release = { ...release, version: env.RECORD_MD_TEST_VERSION };
  }
  return stageBuild(root, release, 'mac', folder => {
    const copy = release.test ? fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-mac-')) : null;
    try {
      if (copy) testProject(root, copy, release);
      const analytics = stageAnalytics(release, env);
      try {
        console.log(analytics.line);
        pack(copy || root, [
          ...args,
          ...(release.test ? ['--config.extraMetadata.recordMdTestBuild=true'] : []),
          ...(release.test ? ['--config.extraMetadata.version=' + release.version] : []),
          '--config.directories.output=' + folder, '--publish', 'never',
        ], { ...env, ...analytics.env, RECORD_MD_SIGNING_SHA1: release.signer ?? undefined });
      } finally {
        analytics.remove();
      }
    } finally {
      if (copy) fs.rmSync(copy, { recursive: true, force: true });
    }
    const requested = ['arm64', 'x64'].filter(arch => args.includes('--' + arch));
    const names = [];
    for (const arch of ['arm64', 'x64']) {
      const name = `record.md-${release.version}-mac-${arch}.dmg`;
      const file = path.join(folder, name);
      if (!fs.existsSync(file)) {
        if (release.test && !requested.includes(arch)) continue;
        throw new Error('Missing ' + name);
      }
      if (release.signer) finish(file, { signer: release.signer, profile: env.RECORD_MD_NOTARY_PROFILE });
      fs.rmSync(file + '.blockmap', { force: true });
      names.push(name);
    }
    if (!names.length) throw new Error('Missing Mac disk image.');
    return names;
  });
}

module.exports = { build };
if (require.main === module) {
  build(preflight('mac'), process.argv.slice(2));
  console.log('Mac build complete.');
}
