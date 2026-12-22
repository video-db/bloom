// What a Mac, Windows or Linux build was made from, written beside it in dist/ as <file>.build.json,
// so build/publish-update.js can refuse a test copy, or one built from other code, for a release.
// The fingerprint covers the files a build copies (src, build, vendor, package and lockfile) and
// travels with the installer even when the Linux build runs on a separate checkout.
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

function digest(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function writeStamp(file, { root, test, testKeyId, main, attempt }) {
  fs.writeFileSync(
    `${file}.build.json`,
    `${JSON.stringify({ source: fingerprint(root), test: !!test, testKeyId, main, attempt, sha256: digest(file) }, null, 2)}\n`,
  );
}

// The reason a file is not fit for a release, or null.
function unfit(file, root, release, copy = file) {
  let stamp;
  try {
    stamp = JSON.parse(fs.readFileSync(`${file}.build.json`, 'utf8'));
  } catch {
    return `${path.basename(file)} has no ${path.basename(file)}.build.json beside it: build it again with this checkout.`;
  }
  if (release?.test) {
    if (stamp.test !== true || !release.testKeyId || stamp.testKeyId !== release.testKeyId)
      return path.basename(file) + ' needs a test stamp for this test key.';
  } else if (stamp.test !== false) return path.basename(file) + ' is a test copy or lacks a release stamp.';
  if (stamp.source !== fingerprint(root))
    return `${path.basename(file)} was built from other code than this checkout.`;
  if (release && !release.test && (stamp.main !== release.main || stamp.attempt !== release.attempt))
    return path.basename(file) + ' belongs to another commit or attempt.';
  if (stamp.sha256 !== digest(copy)) return path.basename(file) + ' changed after building.';
  return null;
}

module.exports = { fingerprint, writeStamp, unfit, digest };
