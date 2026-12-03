// What a Windows or Linux build was made from, written beside it in dist/ as <file>.build.json,
// so build/publish-update.js can refuse a test copy, or one built from other code, for a release.
// The fingerprint covers the files a build copies (src, build, vendor, package and lockfile) and
// needs no git, since the Linux build runs on another machine.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

function fingerprint(root) {
  const hash = createHash('sha256');
  const add = (rel) => {
    const full = path.join(root, rel);
    if (fs.statSync(full).isDirectory()) {
      for (const name of fs.readdirSync(full).sort())
        if (!name.startsWith('.')) add(path.posix.join(rel, name));
      return;
    }
    hash.update(`${rel}\0`).update(fs.readFileSync(full)).update('\0');
  };
  for (const rel of ['package.json', 'package-lock.json', 'src', 'build', 'vendor']) add(rel);
  return hash.digest('hex');
}

function writeStamp(file, { root, test, servers }) {
  fs.writeFileSync(
    `${file}.build.json`,
    `${JSON.stringify({ source: fingerprint(root), test: !!test, servers: servers || 'production' }, null, 2)}\n`,
  );
}

// The reason a file is not fit for a release, or null.
function unfit(file, root) {
  let stamp;
  try {
    stamp = JSON.parse(fs.readFileSync(`${file}.build.json`, 'utf8'));
  } catch {
    return `${path.basename(file)} has no ${path.basename(file)}.build.json beside it: build it again with this checkout.`;
  }
  if (stamp.test) return `${path.basename(file)} is a test copy.`;
  if (stamp.servers !== 'production') return `${path.basename(file)} uses ${stamp.servers} servers.`;
  if (stamp.source !== fingerprint(root))
    return `${path.basename(file)} was built from other code than this checkout.`;
  return null;
}

module.exports = { fingerprint, writeStamp, unfit };
