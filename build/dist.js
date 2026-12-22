const { preflight } = require('./preflight');
const release = preflight('mac');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { writeStamp } = require('./source-stamp.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
if (!release.test && args.length) throw new Error('Release dist builds both Mac architectures without overrides.');
if (release.test) args.push('--config.directories.output=dist/test-mac');
else process.env.RECORD_MD_SIGNING_SHA1 = release.signer;
execFileSync(process.execPath, [require.resolve('electron-builder/cli.js'), ...args, '--publish', 'never'], {
  cwd: root, stdio: 'inherit',
});
if (!release.test) {
  for (const arch of ['arm64', 'x64']) {
    const dmg = path.join(root, 'dist', `record.md-${release.version}-mac-${arch}.dmg`);
    writeStamp(dmg, { root, ...release });
  }
}
