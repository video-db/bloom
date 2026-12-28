const { preflight } = require('./preflight');
const release = preflight('mac');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { stageBuild } = require('./source-stamp.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
if (!release.test && args.length) throw new Error('Release dist builds both Mac architectures without overrides.');
if (args.some(arg => !['--mac', 'dmg', '--arm64', '--x64'].includes(arg)))
  throw new Error('Test dist accepts only Mac DMG and architecture options.');
if (!release.test) process.env.RECORD_MD_SIGNING_SHA1 = release.signer;

// Usage data's settings from this Mac's environment, for a release build only.
const analytics = require('./analytics-config').stageAnalytics(release);
console.log(analytics.line);
const output = stageBuild(root, release, 'mac', folder => {
  try {
    execFileSync(process.execPath, [
      require.resolve('electron-builder/cli.js'), ...args,
      // A test build reads a test update feed (src/main/flags.js); a release build never carries this.
      ...(release.test ? ['--config.extraMetadata.recordMdTestBuild=true'] : []),
      '--config.directories.output=' + folder, '--publish', 'never',
    ], { cwd: root, stdio: 'inherit', env: { ...process.env, ...analytics.env } });
  } finally {
    analytics.remove();
  }
  const names = ['arm64', 'x64'].map(arch => `record.md-${release.version}-mac-${arch}.dmg`);
  return release.test ? names.filter(name => fs.existsSync(path.join(folder, name))) : names;
});
console.log(output);
